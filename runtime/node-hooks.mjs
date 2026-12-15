import { fileURLToPath } from 'node:url'
import { registerHooks } from 'node:module'
import { resolution } from './resolution.mjs'

const check = resolution(process.env.RULES_DEV_OWNERS)
registerHooks({
  resolve(request, context, next) {
    const result = next(request, context)
    if (context.parentURL?.startsWith('file:') && result.url.startsWith('file:'))
      check(fileURLToPath(context.parentURL), request, fileURLToPath(result.url))
    return result
  },
})
