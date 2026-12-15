export function wrap(original) {
  return async (...args) => {
    const config = await (typeof original === 'function' ? original(...args) : original)
    const turbo = config.turbopack || {}
    const rules = { ...turbo.rules }
    const pattern = '*.{js,jsx,ts,tsx,mjs,cjs,mts,cts}'
    const guard = {
      condition: { all: [{ not: 'foreign' }, { not: { path: '**/node_modules/**' } }] },
      loaders: ['./.rules-turbo.cjs'],
    }
    const existing = rules[pattern]
    rules[pattern] = existing ? [guard, ...[existing].flat()] : guard
    return { ...config, turbopack: { ...turbo, rules } }
  }
}
