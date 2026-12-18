// Node and Webpack see the real resolution result, including aliases and
// indirect require() calls. Only first-party importers have Bazel edges.
import fs from 'node:fs'
import path from 'node:path'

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
  let owners, app, inode, locked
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
      locked = graph.locked
      app = graph.app
      inode = current
    }
    const file = relative(issuer)
    const from = owners.get(file)
    if (!from) return
    const target = relative(resolved)
    const to = owners.get(target)
    if (to && (to === from || from.deps.includes(to.label))) {
      // Webpack can process the same resource more than once (e.g. CSS).
      if (locked && /\.[cm]?[jt]sx?$/.test(file) && file !== target && !locked[file]?.includes(target))
        throw Error('Unlisted local resolution ' + file + ' -> ' + target)
      return
    }
    if (
      !to &&
      resolved.includes('/node_modules/') &&
      from.npm.some((pkg) => request === pkg || request.startsWith(pkg + '/'))
    )
      return
    throw Error('Undeclared import from ' + from.label + ' to ' + request + ' in ' + file)
  }
}
