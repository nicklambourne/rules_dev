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
  let inode, check
  function snapshot() {
    const current = fs.statSync(manifest, { bigint: true })
    if (current.ino !== inode?.ino || current.ctimeNs !== inode.ctimeNs) {
      check = checker(JSON.parse(fs.readFileSync(manifest, 'utf8')))
      inode = current
    }
    return check
  }
  function resolve(issuer, request, resolved) {
    if (!issuer || !resolved || issuer.includes('/node_modules/')) return
    snapshot()(issuer, request, resolved)
  }
  resolve.snapshot = snapshot
  return resolve
}

// A synchronous Webpack graph walk can share a single manifest read. Each
// new walk and each standalone resolution still observes policy changes.
function checker(graph) {
  const { app, locked } = graph
  const owners = ownership(graph)
  const names = new Map()
  function relative(file) {
    file = file.split('?')[0]
    if (names.has(file)) return names.get(file)
    const p = path.relative(app, file)
    const name = p.startsWith('.rules-dev/') ? p.slice(11) : p
    if (owners.has(name)) names.set(file, name)
    return name
  }
  return (issuer, request, resolved) => {
    if (issuer.includes('/.next/')) return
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
