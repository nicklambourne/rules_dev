import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { execFileSync } from 'node:child_process'
import { readGenerated } from '../runtime/snapshot.mjs'

const cwd = process.cwd()
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rules-dev-snapshot-'))
try {
  process.chdir(tmp)
  for (const [dir, value] of [
    ['.rules-dev', 'old'],
    ['next', 'new'],
  ]) {
    fs.mkdirSync(dir)
    for (const file of ['a', 'b']) fs.writeFileSync(path.join(dir, file), value)
  }
  assert.deepEqual(readGenerated(['a', 'b'], 'utf8'), ['old', 'old'])
  let reads = 0
  // Force the actual exchange between the two readFileSync calls.
  const files = ['a', 'b']
  Object.defineProperty(files, 1, {
    get() {
      if (++reads === 1)
        execFileSync('python3', [path.join(cwd, 'runtime/exchange.py'), 'next', '.rules-dev'])
      return 'b'
    },
  })
  assert.deepEqual(readGenerated(files, 'utf8'), ['new', 'new'])
  assert.equal(reads, 2)
  assert.throws(() => readGenerated(['removed']), { code: 'ENOENT' })
  assert.throws(() => readGenerated(['../next/a']), /Invalid generated path/)
  console.log('Consistent generated reads across an exchange passed')
} finally {
  process.chdir(cwd)
  fs.rmSync(tmp, { recursive: true })
}
