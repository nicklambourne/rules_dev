// Imported from the disposable Next config. Only generated modules need
// stable logical names. Keep pnpm's ordinary package realpath resolution.
import fs from 'node:fs'
import path from 'node:path'
import { resolution } from './.rules-resolution.mjs'

export function wrap(original) {
  return async (...args) => {
    const config = await (typeof original === 'function' ? original(...args) : original)
    const prefix = path.resolve('.rules-dev') + path.sep
    return {
      ...config,
      webpack(base, context) {
        const result = config.webpack ? config.webpack(base, context) : base
        if (process.env.RULES_DEV_OWNERS) {
          const check = resolution(process.env.RULES_DEV_OWNERS)
          result.plugins.push({
            apply(compiler) {
              // A late plugin may change a resource after afterResolve.
              // Check the edges Webpack actually connected, before optimization.
              compiler.hooks.compilation.tap('RulesDevImports', (compilation) => {
                compilation.hooks.finishModules.tap('RulesDevImports', (modules) => {
                  for (const from of modules) {
                    if (!from.resource || from.resource.includes('/node_modules/')) continue
                    for (const edge of compilation.moduleGraph.getOutgoingConnections(from)) {
                      const file = edge.module?.resource
                      if (file && !file.includes('/node_modules/'))
                        check(from.resource, edge.dependency?.request ?? file, file)
                    }
                  }
                })
              })
              compiler.hooks.normalModuleFactory.tap('RulesDevImports', (factory) => {
                factory.hooks.afterResolve.tap('RulesDevImports', (data) => {
                  // Next inserts framework packages into compiled JSX. The
                  // source checker covers npm edges before the transform.
                  const resource = data.createData?.resource
                  if (resource && !resource.includes('/node_modules/'))
                    check(data.contextInfo.issuer, data.createData.rawRequest, resource)
                })
              })
            },
          })
        }
        // Each launch has a fresh workspace. Persisting a cache there buys
        // nothing and snapshots probe paths outside the sandbox on macOS.
        if (context.dev && process.env.RULES_DEV_ISOLATED && result.cache?.type === 'filesystem')
          result.cache = { type: 'memory' }
        const options = { ...result.watchOptions }
        // Watchpack scans parents of missing resolution candidates. In a
        // restricted worker only the projected workspace is watchable.
        if (
          context.dev &&
          process.env.RULES_DEV_ISOLATED &&
          (!options.ignored || options.ignored instanceof RegExp)
        ) {
          const root = path.resolve(process.env.HOME, '../workspace') + path.sep
          const outside = '^(?!' + RegExp.escape(root) + ')/'
          const ignore = options.ignored
          options.ignored = new RegExp(ignore ? outside + '|' + ignore.source : outside, ignore?.flags)
        }
        // Watchpack emits change before scheduling its aggregate timer. Each
        // compilation creates a new watcher. Keep the safe timeout for unknown
        // implementations and shorten only ordinary source batches.
        const normal = options.aggregateTimeout ?? 0
        result.plugins.push({
          apply(compiler) {
            compiler.hooks.invalid.tap('RulesDevInputs', (file) => {
              const watcher = compiler.watchFileSystem?.watcher
              if (!file || typeof watcher?.aggregateTimeout !== 'number') return
              const grouped = watcher.aggregateTimeout
              const generated = (f) => {
                try {
                  return f.startsWith(prefix) || fs.realpathSync(f).startsWith(prefix)
                } catch {
                  return true
                }
              }
              if (generated(file)) return
              watcher.aggregateTimeout = normal
              watcher.on('change', (other) => {
                if (generated(other)) watcher.aggregateTimeout = grouped
              })
            })
          },
        })
        result.watchOptions = {
          ...options,
          aggregateTimeout: Math.max(options.aggregateTimeout ?? 0, 80),
        }
        if (process.platform === 'linux') {
          result.plugins.push(
            new context.webpack.NormalModuleReplacementPlugin(/[\\/]\.rules-dev[\\/]/, (data) => {
              const file = data.createData?.resource
              if (file?.startsWith(prefix))
                data.createData.resource = path.resolve(file.slice(prefix.length))
            }),
          )
        }
        return result
      },
    }
  }
}
