export function wrap(original) {
  return async (...args) => {
    const config = await (typeof original === 'function' ? original(...args) : original)
    const turbo = config.turbopack || {}
    const rules = turbo.rules || {}
    const pattern = '*.{js,jsx,ts,tsx,mjs,cjs,mts,cts}'
    const guard = {
      condition: { all: [{ not: 'foreign' }, { not: { path: '**/node_modules/**' } }] },
      loaders: ['./.rules-turbo.cjs'],
    }
    // Turbopack applies matching rules in order. Move this pattern to
    // the end even if the app already configured it before other globs.
    const ordered = { ...rules }
    delete ordered[pattern]
    ordered[pattern] = rules[pattern] ? [...[rules[pattern]].flat(), guard] : guard
    return { ...config, turbopack: { ...turbo, rules: ordered } }
  }
}
