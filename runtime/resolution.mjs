// Node and Webpack see the real resolution result, including aliases and
// indirect require() calls. Only first-party importers have Bazel edges.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { registerHooks } from 'node:module'

export function ownership(graph) {
  const owners = new Map()
  for (const node of graph.nodes)
    for (const p of node.paths) {
      if (owners.has(p)) throw Error('Ambiguous module owner: ' + p)
      owners.set(p, node)
    }
  return owners
}

export function resolution(manifest) {
  let owners, app, inode
  function relative(file) {
    const p = path.relative(app, file.split('?')[0])
    return p.startsWith('.rules-dev/') ? p.slice(11) : p
  }
  return (issuer, request, resolved) => {
    if (!issuer || !resolved || issuer.includes('/node_modules/') || issuer.includes('/.next/')) return
    const current = fs.statSync(manifest).ino
    if (current !== inode) {
      const graph = JSON.parse(fs.readFileSync(manifest, 'utf8'))
      owners = ownership(graph)
      app = graph.app
      inode = current
    }
    const from = owners.get(relative(issuer))
    if (!from) return
    const to = owners.get(relative(resolved))
    if (to && (to === from || from.deps.includes(to.label))) return
    if (
      !to &&
      resolved.includes('/node_modules/') &&
      from.npm.some((pkg) => request === pkg || request.startsWith(pkg + '/'))
    )
      return
    throw Error('Undeclared import from ' + from.label + ' to ' + request + ' in ' + relative(issuer))
  }
}

if (process.env.RULES_DEV_OWNERS && import.meta.filename.endsWith('/resolution.mjs')) {
  const check = resolution(process.env.RULES_DEV_OWNERS)
  registerHooks({
    resolve(request, context, next) {
      const result = next(request, context)
      if (context.parentURL?.startsWith('file:') && result.url.startsWith('file:'))
        check(fileURLToPath(context.parentURL), request, fileURLToPath(result.url))
      return result
    },
  })
}
