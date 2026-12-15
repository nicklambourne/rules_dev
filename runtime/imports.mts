import fs from 'node:fs'
import { createRequire, isBuiltin } from 'node:module'
import path from 'node:path'
import type { Graph } from './tree.mts'

export function ownership(graph: Graph) {
  const owners = new Map<string, Graph['nodes'][number]>()
  for (const node of graph.nodes)
    for (const p of node.paths) {
      if (owners.has(p)) throw Error('Ambiguous module owner: ' + p)
      owners.set(p, node)
    }
  return owners
}

// Next and arbitrary processes don't share Vite's resolution hooks. Parse the
// actual candidate bytes before exposing them to either framework watcher.
export function checker(app: string, graph: Graph, files: Set<string>, config?: string) {
  if (!graph.strict || graph.adapter === 'vite') return
  const owners = ownership(graph)
  const require = createRequire(path.join(app, 'package.json'))
  let ts
  try {
    ts = require('typescript')
  } catch {
    throw Error('Strict Next and process targets require typescript in the projected installation')
  }
  const options = { moduleResolution: ts.ModuleResolutionKind.Bundler, allowJs: true }
  if (config) {
    // Resolve inherited settings as if the candidate tree were already live.
    // Read project config only from declared sources and package config from
    // the frozen install. No enumeration or type-checking of the project.
    const configs = new Set(graph.sources)
    const directory = path.dirname(config)
    const physical = (file: string) => {
      const rel = path.relative(app, file)
      if (configs.has(rel)) return path.join(directory, rel)
      return file.includes('/node_modules/') ? file : undefined
    }
    const diagnostic = (error) => {
      throw Error(ts.flattenDiagnosticMessageText(error.messageText, '\n'))
    }
    const result = ts.getParsedCommandLineOfConfigFile(
      path.join(app, path.basename(config)),
      {},
      {
        ...ts.sys,
        readDirectory: () => [],
        fileExists: (f) => Boolean(physical(f) && ts.sys.fileExists(physical(f))),
        readFile: (f) => physical(f) && ts.sys.readFile(physical(f)),
        onUnRecoverableConfigFileDiagnostic: diagnostic,
      },
    )
    for (const error of result.errors) if (error.code !== 18003) diagnostic(error)
    Object.assign(options, result.options)
  }
  // Resolve against the proposed projection, including files not yet published.
  const host = {
    fileExists: (file: string) => files.has(path.relative(app, file)),
    readFile: () => undefined,
  }
  return (file: string, bytes: Buffer) => {
    if (!/\.[cm]?[jt]sx?$/.test(file)) return
    const from = owners.get(file)
    if (!from) throw Error('Missing JS/TS owner: ' + file)
    const source = ts.createSourceFile(file, bytes.toString(), ts.ScriptTarget.Latest)
    function deny(node, id: string) {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart(source))
      throw Error(
        'Undeclared import from ' + from!.label + ' to ' + id + ' in ' + file + ':' + (line + 1),
      )
    }
    function check(node) {
      if (!node || !ts.isStringLiteralLike(node)) return deny(node ?? source, '<computed>')
      const id = node.text
      if (isBuiltin(id)) return
      const importer = path.join(app, file)
      const resolved = ts.resolveModuleName(id, importer, options, host).resolvedModule?.resolvedFileName
      const target = resolved
        ? path.relative(app, resolved)
        : path.relative(app, path.resolve(path.dirname(importer), id))
      const local = id.startsWith('.') || path.isAbsolute(id)
      if (local || resolved) {
        const to = owners.get(target)
        if (files.has(target) && to && (to === from || from!.deps.includes(to.label))) return
      } else if (from!.npm.some((pkg) => id === pkg || id.startsWith(pkg + '/'))) return
      deny(node, id)
    }
    function visit(node) {
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
        if (node.moduleSpecifier) check(node.moduleSpecifier)
      } else if (ts.isExternalModuleReference(node)) check(node.expression)
      else if (
        ts.isCallExpression(node) &&
        (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(node.expression) && node.expression.text === 'require'))
      )
        check(node.arguments[0])
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
}
