import { fileURLToPath } from 'node:url'
import { registerHooks } from 'node:module'
import { resolution } from './resolution.mjs'

const check = resolution(process.env.RULES_DEV_OWNERS)
registerHooks({
  resolve(request, context, next) {
    const result = next(request, context)
    const issuer = context.parentURL
    if (!issuer?.startsWith('file:') || !result.url.startsWith('file:')) return result
    // Avoid converting URLs and probing the manifest for framework and
    // installed code. Query strings and fragments can contain path text.
    if (
      !issuer.includes('?') &&
      !issuer.includes('#') &&
      (issuer.includes('/node_modules/') || issuer.includes('/.next/'))
    )
      return result
    check(fileURLToPath(issuer), request, fileURLToPath(result.url))
    return result
  },
})
