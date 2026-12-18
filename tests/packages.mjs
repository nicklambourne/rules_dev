import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { projection } from '../runtime/tree.mts'
import { packageOwners } from '../runtime/packages.mts'
import { ownership, resolution } from '../runtime/resolution.mjs'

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

// A build refresh must not grant dependencies from an edited install
// manifest until the next frozen install. Source manifests can change live.
const scratch = mkdtempSync(path.join(tmpdir(), 'rules-dev-packages-'))
try {
  // One synchronous compilation sees a stable graph. Later compilations
  // and standalone lookups must observe revoked permissions immediately.
  const manifest = path.join(scratch, 'owners.json')
  const issuer = path.join(scratch, 'index.ts')
  const target = path.join(scratch, 'ui/src/button.tsx')
  const graphFor = (deps) => JSON.stringify({ app: scratch, nodes: [{ ...app, deps }, ui] })
  writeFileSync(manifest, graphFor(app.deps))
  const check = resolution(manifest)
  const first = check.snapshot()
  first(issuer, 'ui', target)
  writeFileSync(manifest + '.tmp', graphFor([]))
  renameSync(manifest + '.tmp', manifest)
  first(issuer, 'ui', target)
  assert.throws(() => check.snapshot()(issuer, 'ui', target), /Undeclared import/)
  assert.throws(() => check(issuer, 'ui', target), /Undeclared import/)

  const checkout = path.join(scratch, 'checkout')
  mkdirSync(path.join(checkout, 'ui'), { recursive: true })
  const root = path.join(checkout, 'package.json')
  const nested = path.join(checkout, 'ui/package.json')
  writeFileSync(root, manifests.get('package.json'))
  writeFileSync(nested, manifests.get('ui/package.json'))
  const graph = {
    root: '',
    target: '//:flat',
    strict: true,
    nodes: [],
    outputs: {},
    install: ['package.json'],
    sources: ['ui/package.json'],
  }
  const tree = projection(scratch, checkout, graph)
  const update = { graph, execroot: checkout }
  await tree.publish(update)
  writeFileSync(root, '{"dependencies":{"secret":"*"}}')
  writeFileSync(nested, '{"name":"ui","dependencies":{"react":"*"}}')
  await tree.publish(update)
  assert.deepEqual(
    tree.graph.nodes.map((n) => n.npm),
    [['ui'], ['react']],
  )
} finally {
  rmSync(scratch, { recursive: true, force: true })
}
console.log('Flat package boundaries passed')
