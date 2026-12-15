import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const file = path.join(process.env.BUILD_WORKSPACE_DIRECTORY, 'app', 'new.jsx')
async function waitFor(check) {
  for (let attempt = 0; attempt < 300; attempt++) {
    if (check()) return
    await delay(100)
  }
  assert.fail('Timed out waiting for a membership change')
}
assert.ok(fs.existsSync('app/page.jsx'))
assert.ok(fs.existsSync('app/left.js'))
assert.ok(!fs.existsSync('schema'))
fs.writeFileSync(file, 'hello', { flag: 'wx' })
try {
  await waitFor(() => fs.existsSync('app/new.jsx'))
  assert.equal(fs.readFileSync('app/new.jsx', 'utf8'), 'hello')
} finally {
  fs.unlinkSync(file)
}
await waitFor(() => !fs.existsSync('app/new.jsx'))
console.log('Process projection and glob updates passed')
