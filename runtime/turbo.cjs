// Run in Turbopack's loader process. getResolve uses the active compilation's
// aliases and conditions, which TypeScript alone cannot determine.
const { createRequire, isBuiltin } = require('node:module')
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
    if (types) return
    if (!node || !ts.isStringLiteralLike(node))
      throw Error('Computed import after transformation in ' + this.resourcePath)
    if (isBuiltin(node.text)) return
    pending.push(
      resolve(this.context, node.text)
        // Next externalizes some server packages (e.g. pg) to Node.
        // Only accept a real installed package, with the same owner check.
        .catch((error) => {
          if (node.text.startsWith('.') || node.text.startsWith('/')) throw error
          const external = createRequire(this.resourcePath).resolve(node.text)
          if (!external.includes('/node_modules/')) throw error
          return external
        })
        .then((resolved) => check(this.resourcePath, node.text, resolved)),
    )
  })
  Promise.all(pending).then(() => done(null, source, map), done)
}
