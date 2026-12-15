// Run in Turbopack's loader process. getResolve uses the active compilation's
// aliases and conditions, which TypeScript alone cannot determine.
const { isBuiltin } = require('node:module')
const ts = require('typescript')
const { requests } = require('./.rules-requests.mjs')
const { resolution } = require('./.rules-resolution.mjs')
const check = resolution(process.env.RULES_DEV_OWNERS)

module.exports = function (source, map) {
  const done = this.async()
  const resolve = this.getResolve({})
  const pending = []
  const file = ts.createSourceFile(this.resourcePath, source, ts.ScriptTarget.Latest, true)
  requests(ts, file, (node, types) => {
    if (types || !node || !ts.isStringLiteralLike(node) || isBuiltin(node.text)) return
    pending.push(
      resolve(this.context, node.text).then((resolved) =>
        check(this.resourcePath, node.text, resolved),
      ),
    )
  })
  Promise.all(pending).then(() => done(null, source, map), done)
}
