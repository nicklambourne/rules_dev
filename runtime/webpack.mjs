// Imported from the disposable Next config. Only generated modules need
// stable logical names. Keep pnpm's ordinary package realpath resolution.
import path from 'node:path'

export function wrap(original) {
  return async (...args) => {
    const config = await (typeof original === 'function' ? original(...args) : original)
    const prefix = path.resolve('.rules-dev') + path.sep
    return {
      ...config,
      webpack(base, context) {
        const result = config.webpack ? config.webpack(base, context) : base
        const options = result.watchOptions || {}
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
