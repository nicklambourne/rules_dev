import path from 'node:path'
import type { Graph } from './tree.mts'

// TypeScript expands include/exclude against candidate paths. In particular,
// a just-generated file may not exist in the active workspace yet.
function directoryReader(ts, app: string, files: string[]) {
  const dirs = new Map<string, { files: string[]; directories: string[] }>()
  function get(dir: string) {
    if (!dirs.has(dir)) {
      dirs.set(dir, { files: [], directories: [] })
      if (dir !== app) get(path.dirname(dir)).directories.push(path.basename(dir))
    }
    return dirs.get(dir)!
  }
  for (const file of files) get(path.dirname(path.join(app, file))).files.push(path.basename(file))
  return (dir, extensions, exclude, include, depth) =>
    ts.matchFiles(
      dir,
      extensions,
      exclude,
      include,
      true,
      app,
      depth,
      (d) => dirs.get(path.resolve(d)) ?? { files: [], directories: [] },
      (p) => p,
    )
}

// Refine only one flat package. Never widen or replace ownership from Bazel.
export function projects(ts, graph: Graph, text: Map<string, string>, config: string) {
  const app = process.cwd()
  const base = graph.nodes[0]
  const refine = graph.flat && graph.nodes.length === 1
  const rel = (file: string) => path.relative(app, file)
  const installed = (file: string) => file.includes('/node_modules/')
  const diagnostic = (error) => {
    throw Error(ts.flattenDiagnosticMessageText(error.messageText, '\n'))
  }
  const host = {
    ...ts.sys,
    readDirectory: refine ? directoryReader(ts, app, base.paths) : () => [],
    fileExists: (f) => text.has(rel(f)) || (installed(f) && ts.sys.fileExists(f)),
    readFile: (f) => text.get(rel(f)) ?? (installed(f) ? ts.sys.readFile(f) : undefined),
    onUnRecoverableConfigFileDiagnostic: diagnostic,
  }
  const options = new Map()
  const label = (file: string) => graph.target + ' [' + file + ']'
  const projected = new Set(refine ? base.paths : [])
  const claimed = new Set<string>()
  function visit(file: string) {
    if (options.has(label(file))) return
    if (!text.has(file)) throw Error('Declare referenced project in Bazel: ' + file)
    const result = ts.getParsedCommandLineOfConfigFile(path.join(app, file), {}, host)
    for (const error of result.errors) if (error.code !== 18003) diagnostic(error)
    options.set(label(file), result.options)
    if (!refine || (file === config && !result.projectReferences?.length)) return
    const deps = (result.projectReferences ?? []).map((r) => rel(ts.resolveProjectReferencePath(r)))
    const paths = result.fileNames.map(rel).filter((p) => projected.has(p))
    for (const p of paths) {
      if (claimed.has(p)) throw Error('Ambiguous TypeScript project owner: ' + p)
      claimed.add(p)
    }
    graph.nodes.push({ ...base, label: label(file), paths, deps: deps.map(label) })
    for (const dep of deps) visit(dep)
  }
  visit(config)
  if (claimed.size) base.paths = base.paths.filter((p) => !claimed.has(p))
  return { defaults: options.get(label(config)), options }
}
