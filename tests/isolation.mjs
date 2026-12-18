// Injected into the plain process example in a disposable checkout.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const outside = process.argv.at(-1)
assert(path.isAbsolute(outside))
assert.equal(process.env.BUILD_WORKSPACE_DIRECTORY, undefined)
assert.equal(process.env.RULES_DEV_CANARY, undefined)
assert.equal(process.env.APP_EXAMPLE, 'local db')
assert.equal(process.env.APP_MODE, 'test')
assert(!process.argv.some((arg) => arg.includes('local db') || arg.includes('--rules-dev-env')))
assert.equal(fs.readFileSync('body.html', 'utf8').length > 0, true)
fs.writeFileSync(path.join(os.tmpdir(), 'worker.tmp'), 'ok')
for (const name of [outside, 'outside-link']) {
  if (name !== outside) fs.symlinkSync(outside, name)
  assert.throws(() => fs.readFileSync(name), /EACCES|EPERM|ENOENT/)
  assert.throws(() => fs.openSync(name, 'r+'), /EACCES|EPERM|ENOENT/)
}
// Worker state is writable. Supervisor-owned runtime files must be read-only.
assert.throws(
  () => fs.openSync(path.join(os.homedir(), '..', 'resolution.mjs'), 'r+'),
  /EACCES|EPERM|EROFS/,
)
const nested = `const fs = require('node:fs')
require('node:assert').throws(() => fs.readFileSync(process.argv[1]), /EACCES|EPERM|ENOENT/)`
execFileSync(process.execPath, ['-e', nested, outside])
console.log('Worker, symbolic link, environment and descendant checks passed')
