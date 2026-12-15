import assert from 'node:assert/strict'
import { packageOwners } from '../runtime/packages.mts'
import { ownership } from '../runtime/resolution.mjs'

const manifests = new Map([
  ['package.json', '{"name":"site","dependencies":{"ui":"workspace:*"}}'],
  [
    'ui/package.json',
    '{"name":"ui","peerDependencies":{"react":"*"},"dependencies":{"tokens":"workspace:*"}}',
  ],
  ['tokens/package.json', '{"name":"tokens"}'],
])
const owners = ownership({
  nodes: packageOwners('//:dev', manifests, [
    'index.ts',
    'ui/src/button.tsx',
    'tokens/generated/colors.ts',
  ]),
})
const app = owners.get('index.ts')
const ui = owners.get('ui/src/button.tsx')
const tokens = owners.get('tokens/generated/colors.ts')
assert.deepEqual(app.deps, [ui.label])
assert.deepEqual(ui.deps, [tokens.label])
assert.deepEqual(ui.npm.sort(), ['react', 'tokens'])
assert.equal(app.npm.includes('react'), false)
assert.throws(() => packageOwners('//:dev', new Map(), []), /package.json/)
manifests.set('duplicate/package.json', '{"name":"site"}')
assert.throws(() => packageOwners('//:dev', manifests, []), /Duplicate/)
console.log('Flat package boundaries passed')
