import { createInterface } from 'node:readline'
import { createRequire, isBuiltin } from 'node:module'
import path from 'node:path'
import type { Graph } from './tree.mts'

import { requests } from './requests.mjs'
import { projects } from './projects.mts'
import { ownership } from './resolution.mjs'

// An optional per-session ceiling on first-party imports. Never learn new
// permissions from a subsequent edit, regeneration or graph refresh.
type Edges = Map<string, Set<string>>
type Imports = { runtime: Edges; types: Edges }
let locked: Imports | undefined

// Next and arbitrary processes don't share Vite's resolution hooks. Parse the
// actual candidate bytes before exposing them to either framework watcher.
function checker(
  graph: Graph,
  files: Set<string>,
  text: Map<string, string>,
  collect?: Imports,
) {
  const app = process.cwd()
  const config = ['tsconfig.json', 'jsconfig.json'].find((file) => text.has(file))
  const require = createRequire(path.join(app, 'package.json'))
  let ts
  try {
    ts = require('typescript')
  } catch {
    throw Error(
      'Strict Next, process and TypeScript project checks require typescript in the projected installation',
    )
  }
  const configs = config && projects(ts, graph, text, config)
  const owners = ownership(graph)
  // TypeScript skips non-code assets like CSS. Apply the same path mappings
  // only when they name a real file in the proposed projection.
  function asset(id: string, options) {
    const base = options.baseUrl ?? options.pathsBasePath ?? app
    const mappings = options.paths ?? {}
    const patterns = Object.keys(mappings).sort(
      (a, b) => b.split('*')[0].length - a.split('*')[0].length,
    )
    for (const pattern of patterns) {
      const [prefix, suffix] = pattern.split('*')
      if (suffix === undefined ? pattern !== id : !id.startsWith(prefix) || !id.endsWith(suffix))
        continue
      const middle = id.slice(prefix.length, id.length - (suffix?.length || 0))
      for (const mapping of mappings[pattern]) {
        const candidate = path.resolve(
          base,
          mapping.replace('*', () => middle),
        )
        if (files.has(path.relative(app, candidate))) return candidate
      }
    }
  }
  // Resolve against the proposed projection, including files not yet published.
  const host = {
    fileExists: (file: string) => files.has(path.relative(app, file)),
    readFile: () => undefined,
  }
  return (file: string, bytes: string) => {
    if (!/\.[cm]?[jt]sx?$/.test(file)) return
    const from = owners.get(file)
    if (!from) throw Error('Missing JS/TS owner: ' + file)
    const options = {
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      allowJs: true,
      ...(configs?.options.get(from.label) ?? configs?.defaults),
    }
    const source = ts.createSourceFile(file, bytes, ts.ScriptTarget.Latest, true)
    function deny(node, id: string) {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart(source))
      throw Error(
        'Undeclared import from ' + from!.label + ' to ' + id + ' in ' + file + ':' + (line + 1),
      )
    }
    function check(node, types = false) {
      if (!node || !ts.isStringLiteralLike(node)) return deny(node ?? source, '<computed>')
      const id = node.text
      if (isBuiltin(id)) return
      // Next creates these declarations after preflight. They have no runtime edge.
      if (
        graph.adapter === 'next' &&
        file === 'next-env.d.ts' &&
        /^\.\/\.next\/(dev\/)?types\/(routes|root-params)\.d\.ts$/.test(id)
      )
        return
      const importer = path.join(app, file)
      const resolved =
        ts.resolveModuleName(id, importer, options, host).resolvedModule?.resolvedFileName ??
        asset(id, options)
      const target = resolved
        ? path.relative(app, resolved)
        : path.relative(app, path.resolve(path.dirname(importer), id))
      const local = id.startsWith('.') || path.isAbsolute(id)
      if (local || resolved) {
        const to = owners.get(target)
        if (files.has(target) && to && (to === from || from!.deps.includes(to.label))) {
          if (locked) {
            if (locked.runtime.get(file)?.has(target) || (types && locked.types.get(file)?.has(target)))
              return
            throw Error('New local import ' + file + ' -> ' + target + '. Review the import baseline.')
          }
          if (collect) {
            const edges = types ? collect.types : collect.runtime
            if (!edges.has(file)) edges.set(file, new Set())
            edges.get(file)!.add(target)
          }
          return
        }
      } else if (from!.npm.some((pkg) => id === pkg || id.startsWith(pkg + '/'))) return
      else if (types && from!.npm.includes('@types/' + id.replace(/^@([^/]+)\//, '$1__'))) return
      deny(node, id)
    }
    requests(ts, source, check)
  }
}

// Keep the compiler warm across saves. Never load a project-supplied module
// into the process that watches the checkout and invokes Bazel.
let active: ReturnType<typeof checker>
for await (const line of createInterface({ input: process.stdin })) {
  try {
    const { graph, paths, entries, lockImports } = JSON.parse(line)
    const collect: Imports | undefined =
      lockImports && !locked ? { runtime: new Map(), types: new Map() } : undefined
    const candidate = graph ? checker(graph, new Set(paths), new Map(entries), collect) : active
    if (graph?.adapter !== 'vite') for (const [file, text] of entries) candidate(file, text)
    active = candidate
    if (collect) locked = collect
    const nodes = graph?.flat && graph.nodes.length > 1 ? graph.nodes : undefined
    const edges = collect && Object.fromEntries([...collect.runtime].map(([k, v]) => [k, [...v]]))
    process.stdout.write(JSON.stringify({ nodes, locked: edges }) + '\n')
  } catch (error) {
    process.stdout.write(JSON.stringify(error.message) + '\n')
  }
}
