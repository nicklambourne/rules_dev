import path from 'node:path'
import type { Graph } from './tree.mts'

// Only for entirely flat applications. Never fill a hole in a Bazel graph
// with a broader package-level permission.
export function packageOwners(
  target: string,
  manifests: Map<string, string>,
  paths: Iterable<string>,
): Graph['nodes'] {
  const byDir = new Map<string, Graph['nodes'][number]>()
  const names = new Map<string, string>()
  for (const [file, content] of manifests) {
    const pkg = JSON.parse(content)
    const label = target + ' [' + file + ']'
    if (pkg.name) {
      if (names.has(pkg.name)) throw Error('Duplicate projected package: ' + pkg.name)
      names.set(pkg.name, label)
    }
    const npm = Object.keys({
      ...pkg.dependencies,
      ...pkg.optionalDependencies,
      ...pkg.peerDependencies,
      ...pkg.devDependencies,
    })
    byDir.set(path.dirname(file), { label, paths: [], trees: [], npm, deps: [] })
  }
  if (!byDir.has('.'))
    throw Error('Flat strict targets require a declared package.json at the app root')
  for (const node of byDir.values()) {
    for (const name of node.npm) if (names.has(name)) node.deps.push(names.get(name)!)
  }
  for (const file of paths) {
    let dir = path.dirname(file)
    while (!byDir.has(dir)) dir = path.dirname(dir)
    byDir.get(dir)!.paths.push(file)
  }
  return [...byDir.values()]
}
