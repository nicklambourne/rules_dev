import { packageOwners } from './packages.mts'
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
  flat?: boolean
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

export type Validate = (entries: [string, string][], graph?: Graph, paths?: string[]) => Promise<void>

export function projection(
  scratch: string,
  checkout: string,
  initial: Graph,
  validate?: Validate,
  pause?: () => Promise<(() => void) | undefined>,
) {
  const workspace = path.join(scratch, 'workspace')
  const app = path.join(workspace, initial.root && check(initial.root))
  const active = path.join(app, '.rules-dev')
  const install = new Set(
    initial.install.map((p) => path.relative(app, path.join(workspace, check(p)))),
  )
  let current = initial
  let sources = new Set<string>()
  let generated = new Set<string>()
  fs.mkdirSync(app, { recursive: true })
  for (const p of initial.install) copy(path.join(checkout, p), path.join(workspace, p))

  // Do not follow links left by a tool when writing a projected source.
  function checkParents(dest: string) {
    for (let d = path.dirname(dest); d !== workspace; d = path.dirname(d)) {
      if (fs.lstatSync(d, { throwIfNoEntry: false })?.isSymbolicLink())
        throw Error('Symlink in projection: ' + d)
    }
  }

  async function sync(p: string, checked?: Buffer) {
    const src = path.join(checkout, initial.root, p)
    const wrapped =
      /^next[.]config[.](js|mjs|ts)$/.test(p) && fs.existsSync(path.join(app, '.rules-next.mjs'))
    const dest = path.join(app, wrapped ? 'original.' + p : p)
    checkParents(dest)
    if (fs.lstatSync(dest, { throwIfNoEntry: false })?.isSymbolicLink())
      throw Error('Symlink in projection: ' + dest)
    const bytes = checked ?? fs.readFileSync(src)
    if (fs.existsSync(dest) && fs.readFileSync(dest).equals(bytes)) return false
    if (validate && initial.adapter !== 'vite' && !checked && /\.[cm]?[jt]sx?$/.test(p)) await validate([[p, bytes.toString()]])
    checkParents(dest)
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    const fd = fs.openSync(
      dest,
      fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC | fs.constants.O_NOFOLLOW,
      fs.statSync(src).mode,
    )
    try {
      fs.writeFileSync(fd, bytes)
    } finally {
      fs.closeSync(fd)
    }
    return true
  }

  async function publish({ graph, execroot }: ReturnType<typeof load>) {
    for (const key of ['root', 'adapter', 'command', 'install', 'strict', 'isolate'] as const) {
      if (JSON.stringify(graph[key]) !== JSON.stringify(initial[key]))
        throw Error(key + ' changed. Restart bazel run.')
    }
    const next = new Set(graph.sources.map(check))
    const files = new Map<string, string>()
    const children = new Map<string, string[]>()
    function visit(src: string, p: string, root: string) {
      if (fs.statSync(src).isDirectory()) {
        for (const child of fs.readdirSync(src))
          visit(path.join(src, child), p ? p + '/' + child : child, root)
      } else {
        if (files.has(check(p)) || next.has(p) || install.has(p) || p === 'package.json')
          throw Error('Conflicting output: ' + p)
        files.set(p, src)
        children.get(root)!.push(p)
      }
    }
    for (const [p, file] of Object.entries(graph.outputs)) {
      children.set(p, [])
      visit(path.join(execroot, check(file)), p, p)
    }
    // Expand only the children of the exact tree artifact. A prefix match
    // would incorrectly claim adjacent authored files and other outputs.
    const nodes = graph.nodes.map((node) =>
      node.trees.length
        ? {
            ...node,
            paths: [...node.paths, ...node.trees.flatMap((root) => children.get(root)!)],
          }
        : node,
    )
    const authored = new Map<string, Buffer>()
    if (graph.strict && !nodes.length) {
      if (initial.nodes.length) throw Error('Bazel ownership was removed. Restart bazel run.')
      const manifests = new Map<string, string>()
      for (const file of [...install, ...next]) {
        if (file.startsWith('../') || path.basename(file) !== 'package.json') continue
        // Installation inputs are frozen until restart. Use the same bytes
        // for package permissions and the manifest visible to the worker.
        const bytes = fs.readFileSync(
          path.join(install.has(file) ? app : path.join(checkout, graph.root), file),
        )
        authored.set(file, bytes)
        manifests.set(file, bytes.toString())
      }
      nodes.push(...packageOwners(graph.target, manifests, [...next, ...files.keys()]))
    }
    graph = { ...graph, nodes, flat: !graph.nodes.length }
    const paths = new Set([...next, ...files.keys(), ...install])
    for (const p of paths) {
      if (p.startsWith('../')) continue
      for (let dir = path.dirname(p); dir !== '.'; dir = path.dirname(dir)) {
        if (paths.has(dir)) throw Error('File used as directory: ' + dir)
      }
    }
    const entries: [string, string][] = []
    const vite = graph.adapter === 'vite'
    if (validate && (!vite || graph.flat)) {
      for (const file of next) {
        if (vite && !file.endsWith('.json')) continue
        if (!/\.([cm]?[jt]sx?|json)$/.test(file)) continue
        const bytes = authored.get(file) ?? fs.readFileSync(path.join(checkout, graph.root, file))
        authored.set(file, bytes)
        entries.push([file, bytes.toString()])
      }
    }
    const changed: string[] = []
    let resume: (() => void) | undefined
    const stage = fs.mkdtempSync(path.join(scratch, 'generation-'))
    try {
      for (const [p, src] of files) {
        const dest = path.join(stage, p)
        copy(src, dest)
        if (validate && ((!vite && /\.[cm]?[jt]sx?$/.test(p)) || (graph.flat && p.endsWith('.json'))))
          entries.push([p, fs.readFileSync(dest, 'utf8')])
        if (!generated.has(p) || !fs.readFileSync(dest).equals(fs.readFileSync(path.join(active, p))))
          changed.push(p)
      }
      if (validate && (!vite || (graph.nodes.length === 1 && entries.some(([p, text]) =>
        /^(ts|js)config\.json$/.test(p) && /"references"\s*:/.test(text)))))
        await validate(entries, graph, [...paths])
      if (changed.length || files.size !== generated.size) {
        // Stop readers only after a complete, validated generation is ready.
        // Failed builds and identical outputs leave the worker untouched.
        resume = await pause?.()
        if (fs.existsSync(active)) {
          execFileSync('python3', [path.join(import.meta.dirname, 'exchange.py'), stage, active])
        } else fs.renameSync(stage, active)
      }
      function remove(p: string) {
        const dest = path.join(app, p)
        checkParents(dest)
        fs.unlinkSync(dest)
      }
      for (const p of sources) if (!next.has(p) && !install.has(p)) remove(p)
      for (const p of generated) if (!files.has(p)) remove(p)
      for (const p of files.keys()) {
        if (generated.has(p)) continue
        const link = path.join(app, p)
        checkParents(link)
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
      sources = next
      for (const p of sources) if (!install.has(p) && (await sync(p, authored.get(p)))) changed.push(p)
      current = graph
      return changed
    } finally {
      resume?.()
      fs.rmSync(stage, { recursive: true, force: true })
    }
  }
  // Only one edit or full publication may be awaiting validation. Bazel
  // builds themselves run outside this queue, so edits stay responsive.
  let tail = Promise.resolve()
  function enqueue<T>(action: () => Promise<T>) {
    const next = tail.then(action)
    tail = next.then(
      () => {},
      () => {},
    )
    return next
  }
  return {
    workspace,
    app,
    publish: (update: ReturnType<typeof load>) => enqueue(() => publish(update)),
    sync: (p: string) => enqueue(() => sync(p)),
    get graph() {
      return current
    },
  }
}
