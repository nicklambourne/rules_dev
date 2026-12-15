import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import type { Graph } from './tree.mts'

import { ownership } from './resolution.mjs'

export async function vite(initial: Graph, workspace: string, args: string[]) {
  const app = process.cwd()
  const resolve = createRequire(path.join(app, 'package.json')).resolve
  const api = await import(pathToFileURL(resolve('vite')).href)
  const engine = api.createServer ? api : api.default
  let owners = initial.strict ? ownership(initial) : new Map()
  const logical = (p: string) => (p.startsWith('.rules-dev/') ? p.slice(11) : p)
  const owner = (id: string) => owners.get(logical(path.relative(app, id.split('?')[0])))
  // Some plugin hooks return a resolution before our resolveId hook runs.
  // Check the final graph too, following virtual modules to their file edges.
  function audit(id: string, imports: (id: string) => string[]) {
    const from = owner(id)
    if (!from) return
    const seen = new Set<string>()
    const pending = [...imports(id)]
    while (pending.length) {
      const file = pending.pop()!
      if (seen.has(file)) continue
      seen.add(file)
      const to = owner(file)
      if (to && to !== from && !from.deps.includes(to.label))
        throw Error('Undeclared import from ' + from.label + ' to ' + file)
      if (file.startsWith('\0')) pending.push(...imports(file))
    }
  }
  const plugin = {
    name: 'rules-dev',
    enforce: 'pre',
    config(config) {
      config.server ??= {}
      config.server.watch = null
      return { server: { fs: { allow: [workspace] } } }
    },
    transform: {
      order: 'post',
      handler(_source: string, id: string) {
        const graph = this.environment?.moduleGraph
        if (!owners.size || !graph || (!owner(id) && !id.startsWith('\0'))) return
        // Vite populates virtual dependencies lazily. Recheck their issuers
        // when the bridge itself is transformed, including on hot updates.
        const pending = new Set([id])
        for (const file of pending) {
          if (file.startsWith('\0')) {
            for (const parent of graph.getModuleById(file)?.importers ?? [])
              if (parent.id) pending.add(parent.id)
          } else {
            audit(file, (f) =>
              [...(graph.getModuleById(f)?.importedModules ?? [])].map((m) => m.id).filter(Boolean),
            )
          }
        }
      },
    },
    generateBundle() {
      if (!owners.size) return
      for (const id of this.getModuleIds()) {
        audit(id, (file) => {
          const info = this.getModuleInfo(file)
          return info ? [...info.importedIds, ...info.dynamicallyImportedIds] : []
        })
      }
    },
    resolveId: {
      // Dev has no completed bundle to audit. Intercept early hooks too.
      order: args.includes('--build') ? undefined : 'pre',
      async handler(id: string, importer?: string) {
        if (id.startsWith('\0') || ['/@react-refresh', '/@vite/client'].includes(id)) return
        const from = importer && !importer.endsWith('.html') && owner(importer)
        const bare = !id.startsWith('.') && !path.isAbsolute(id)
        if (bare && !from) return
        const hit = await this.resolve(id, importer, { skipSelf: true })
        // Keep generated imports at their logical location so relative imports
        // from generated code can find adjacent authored sources.
        if (hit?.id.startsWith(app + '/.rules-dev/'))
          hit.id = path.join(app, logical(path.relative(app, hit.id)))
        if (!from) return hit
        const to = hit && owner(hit.id)
        if (to && (to === from || from.deps.includes(to.label))) return hit
        if (!to && bare && from.npm.some((pkg) => id === pkg || id.startsWith(pkg + '/')))
          return hit
        this.error('Undeclared import from ' + from.label + ' to ' + id)
      },
    },
  }
  const config = { plugins: [plugin] }
  const option = (flag: string) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)
  if (args.includes('--build')) {
    const dest = option('--outDir')
    if (!dest) throw Error('--build requires --outDir')
    const outDir = path.resolve(
      process.env.BUILD_WORKING_DIRECTORY || process.env.BUILD_WORKSPACE_DIRECTORY || app,
      dest,
    )
    await engine.build({ ...config, build: { outDir, emptyOutDir: false } })
    return
  }
  const server = await engine.createServer({
    ...config,
    server: {
      port: Number(option('--port')) || undefined,
      host: option('--host'),
      strictPort: true,
    },
  })
  await server.listen()
  server.printUrls()
  return {
    close: () => server.close(),
    notify(changes: string[], graph?: Graph) {
      const modules = server.environments?.client.moduleGraph ?? server.moduleGraph
      if (graph) {
        if (graph.strict) owners = ownership(graph)
        modules.invalidateAll()
        server.ws.send({ type: 'full-reload' })
        return
      }
      const files = changes.map((f) => path.resolve(f))
      for (const file of files) modules.onFileChange(file)
      for (const file of files) server.watcher.emit('change', file)
    },
  }
}
