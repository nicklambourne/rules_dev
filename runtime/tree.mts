import { checker } from './imports.mts'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

export type Graph = {
  version: number
  target: string
  adapter: string
  root: string
  location: string
  sources: string[]
  install: string[]
  watch: string[]
  outputs: Record<string, string>
  nodes: { label: string; paths: string[]; trees: string[]; npm: string[]; deps: string[] }[]
  command: string[]
  strict: boolean
  isolate: boolean
}

export function load(file: string) {
  const actual = fs.realpathSync(file)
  const graph: Graph = JSON.parse(fs.readFileSync(actual, 'utf8'))
  if (graph.version !== 1 || !actual.endsWith('/' + graph.location)) {
    throw Error('Unexpected development manifest: ' + actual)
  }
  return { graph, execroot: actual.slice(0, -graph.location.length) }
}

function check(file: string) {
  if (file.split('/').some((p) => ['', '.', '..', '.next', 'node_modules', '.rules-dev'].includes(p)))
    throw Error('Invalid projection path: ' + file)
  return file
}

function copy(src: string, dest: string) {
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  fs.copyFileSync(src, dest, fs.constants.COPYFILE_FICLONE)
}

export function projection(scratch: string, checkout: string, initial: Graph) {
  const workspace = path.join(scratch, 'workspace')
  const app = path.join(workspace, initial.root && check(initial.root))
  const active = path.join(app, '.rules-dev')
  const install = new Set(
    initial.install.map((p) => path.relative(app, path.join(workspace, check(p)))),
  )
  let current = initial
  let validate: ReturnType<typeof checker>
  let sources = new Set<string>()
  let generated = new Set<string>()
  fs.mkdirSync(app, { recursive: true })
  for (const p of initial.install) copy(path.join(checkout, p), path.join(workspace, p))

  function sync(p: string) {
    const src = path.join(checkout, initial.root, p)
    const wrapped =
      /^next[.]config[.](js|mjs|ts)$/.test(p) && fs.existsSync(path.join(app, '.rules-webpack.mjs'))
    const dest = path.join(app, wrapped ? 'original.' + p : p)
    const bytes = fs.readFileSync(src)
    if (fs.existsSync(dest) && fs.readFileSync(dest).equals(bytes)) return false
    validate?.(p, bytes)
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.writeFileSync(dest, bytes, { mode: fs.statSync(src).mode })
    return true
  }

  function publish({ graph, execroot }: ReturnType<typeof load>) {
    for (const key of ['root', 'adapter', 'command', 'install', 'strict', 'isolate'] as const) {
      if (JSON.stringify(graph[key]) !== JSON.stringify(initial[key]))
        throw Error(key + ' changed. Restart bazel run.')
    }
    const next = new Set(graph.sources.map(check))
    const files = new Map<string, string>()
    const roots = new Map<string, string>()
    function visit(src: string, p: string, root: string) {
      if (fs.statSync(src).isDirectory()) {
        for (const child of fs.readdirSync(src))
          visit(path.join(src, child), p ? p + '/' + child : child, root)
      } else {
        if (files.has(check(p)) || next.has(p) || install.has(p) || p === 'package.json')
          throw Error('Conflicting output: ' + p)
        files.set(p, src)
        roots.set(p, root)
      }
    }
    for (const [p, file] of Object.entries(graph.outputs)) visit(path.join(execroot, check(file)), p, p)
    // Expand only the children of the exact tree artifact. A prefix match
    // would incorrectly claim adjacent authored files and other outputs.
    const nodes = graph.nodes.map((node) =>
      node.trees.length
        ? {
            ...node,
            paths: [
              ...node.paths,
              ...[...files.keys()].filter((p) => node.trees.includes(roots.get(p)!)),
            ],
          }
        : node,
    )
    graph = { ...graph, nodes }
    const paths = new Set([...next, ...files.keys(), ...install])
    for (const p of paths) {
      if (p.startsWith('../')) continue
      for (let dir = path.dirname(p); dir !== '.'; dir = path.dirname(dir)) {
        if (paths.has(dir)) throw Error('File used as directory: ' + dir)
      }
    }
    const config = ['tsconfig.json', 'jsconfig.json'].find((f) => next.has(f))
    const checkImport = checker(app, graph, paths, config && path.join(checkout, graph.root, config))
    if (checkImport) {
      for (const file of next) checkImport(file, fs.readFileSync(path.join(checkout, graph.root, file)))
    }
    const changed: string[] = []
    const stage = fs.mkdtempSync(path.join(scratch, 'generation-'))
    try {
      for (const [p, src] of files) {
        const dest = path.join(stage, p)
        copy(src, dest)
        checkImport?.(p, fs.readFileSync(dest))
        if (!generated.has(p) || !fs.readFileSync(dest).equals(fs.readFileSync(path.join(active, p))))
          changed.push(p)
      }
      if (changed.length || files.size !== generated.size) {
        if (fs.existsSync(active)) {
          execFileSync('python3', [path.join(import.meta.dirname, 'exchange.py'), stage, active])
        } else fs.renameSync(stage, active)
      }
      for (const p of sources) if (!next.has(p) && !install.has(p)) fs.unlinkSync(path.join(app, p))
      for (const p of generated) if (!files.has(p)) fs.unlinkSync(path.join(app, p))
      for (const p of files.keys()) {
        if (generated.has(p)) continue
        const link = path.join(app, p)
        fs.mkdirSync(path.dirname(link), { recursive: true })
        fs.symlinkSync(path.relative(path.dirname(link), path.join(active, p)), link)
      }
      // Touch logical paths only after the entire generation is visible.
      const now = new Date()
      for (const p of changed) {
        fs.utimesSync(path.join(active, p), now, now)
        fs.lutimesSync(path.join(app, p), now, now)
      }
      generated = new Set(files.keys())
      validate = checkImport
      sources = next
      for (const p of sources) if (!install.has(p) && sync(p)) changed.push(p)
      current = graph
      return changed
    } finally {
      fs.rmSync(stage, { recursive: true, force: true })
    }
  }
  return {
    workspace,
    app,
    publish,
    sync,
    get graph() {
      return current
    },
  }
}
