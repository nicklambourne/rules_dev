import { chromium } from 'playwright-core'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'

// Run against a clean, disposable checkout. Leave all sources as found.
const [kind, url, log] = process.argv.slice(2)
const vite = kind.startsWith('vite')
const root =
  process.env.RULES_DEV_TEST_ROOT ||
  path.resolve(import.meta.dirname, '../examples', vite ? 'vite' : 'next')
const component = vite ? 'web/App.tsx' : 'app/page.jsx'
const input = vite ? 'api/schema' : 'schema'
const saved = new Map()
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8')
function edit(p, text) {
  const dest = path.join(root, p)
  if (!saved.has(dest)) saved.set(dest, read(p))
  fs.writeFileSync(dest + '.tmp', text)
  fs.renameSync(dest + '.tmp', dest)
}
const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL ?? 'chrome',
  headless: true,
})
async function exercise() {
  const page = await browser.newPage()
  if (kind === 'vite-virtual') {
    let response = await page.request.get(url + '/App.tsx')
    if (response.ok()) {
      const bridge = (await response.text()).match(/"(\/@id\/[^"]*bridge[^"]*)"/)
      assert.ok(bridge, 'The virtual module was not imported')
      response = await page.request.get(url + bridge[1])
    }
    assert.equal(response.status(), 500)
    assert.match(await response.text(), /Undeclared import/)
    console.log('Vite dev virtual module rejection passed')
    return
  }
  const errors = []
  let negative = false
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (!negative && m.type() === 'error' && !m.text().includes('404'))
      console.error(m.text().slice(0, 250))
  })
  const response = await page.goto(url, { timeout: 120000 })
  assert.equal(response?.status(), 200, 'Initial page did not compile')
  const button = page.locator('button').first()
  const rendered = (text) =>
    page.waitForFunction((t) => document.querySelector('button')?.innerText.includes(t), text, {
      timeout: 120000,
    })
  await rendered('gen000|gen000')
  await button.click()
  await rendered('1|app000')
  await page.evaluate(() => {
    window.pairs = []
    new MutationObserver(() => {
      const text = document.querySelector('button')?.innerText || ''
      if (text.includes('|')) window.pairs.push(text.split('|').slice(-2))
    }).observe(document.body, { subtree: true, childList: true, characterData: true })
  })
  const offset = log ? fs.readFileSync(log, 'utf8').length : 0
  const samples = { source: [], generated: [] }
  async function measure(group, p, text, expected) {
    const start = performance.now()
    edit(p, text)
    await rendered(expected)
    samples[group].push(Math.round(performance.now() - start))
    assert.match(await button.innerText(), /^1\|/)
  }
  for (let i = 1; i <= Number(process.env.SAMPLES || 5); i++) {
    // Space editor saves outside the measured interval. Native Vite's watcher
    // can coalesce back-to-back renames even after React rendered the first.
    await delay(250)
    const token = 'app' + String(i).padStart(3, '0')
    await measure('source', component, read(component).replace(/app\d+/, token), token)
  }
  if (process.env.SOURCE_ONLY) {
    console.log(JSON.stringify({ kind, ms: samples.source }))
    return
  }
  if (vite) {
    edit('lib/shared.ts', read('lib/shared.ts').replace('lib000', 'lib100'))
    await rendered('lib100')
    edit('core/base.js', read('core/base.js').replace('core000', 'core100'))
    await rendered('core100')
    const denied = await page.request.get(url + '/lib/private.ts')
    assert.doesNotMatch(await denied.text(), /privateValue/)
  }
  if (log) assert.doesNotMatch(fs.readFileSync(log, 'utf8').slice(offset), /\[rules_dev\] refresh/)
  for (const token of ['gen001', 'gen002', 'gen003'])
    await measure('generated', input, token + '\n', token + '|' + token)
  if (log) {
    edit(input, 'fail\n')
    for (let i = 0; i < 1200 && !fs.readFileSync(log, 'utf8').includes('refresh failed'); i++)
      await delay(100)
    assert.match(fs.readFileSync(log, 'utf8'), /Invalid schema/)
    assert.match(await button.innerText(), /gen003\|gen003/)
  }
  await measure('generated', input, 'recovered\n', 'recovered|recovered')
  const pairs = await page.evaluate(() => window.pairs)
  assert.ok(pairs.length > 0)
  assert.deepEqual(
    pairs.filter(([a, b]) => a !== b),
    [],
  )
  assert.deepEqual(errors, [])
  console.log(
    JSON.stringify({ kind, ms: samples, mutations: pairs.length, state: await button.innerText() }),
  )
  if (!vite && log) {
    const source = read(component)
    for (const [statement, denied] of [
      ...(kind === 'next' ? [["import './layout'", 'app/layout.jsx']] : []),
      ["import '../theme.js'", '../theme.js'],
      ["export * from '@ui/theme'", '@ui/theme'],
      ["export { missing } from './absent'", './absent'],
      ["const blocked = import('typescript')", 'typescript'],
      ["const blocked = require('react-dom')", 'react-dom'],
      ['const blocked = import(variable)', '<computed>'],
    ]) {
      const start = fs.statSync(log).size
      edit(component, source.replace(/app\d+/, 'bad') + '\n' + statement + '\n')
      const reason = denied === 'app/layout.jsx'
        ? 'New local import ' + component + ' -> ' + denied
        : ' to ' + denied + ' in ' + component
      for (let i = 0; i < 150 && !fs.readFileSync(log).subarray(start).toString().includes(reason); i++)
        await delay(100)
      assert.ok(fs.readFileSync(log).subarray(start).toString().includes(reason), reason)
      assert.match(await button.innerText(), /^1\|app/)
    }
    edit(component, source.replace(/app\d+/, 'corrected'))
    await rendered('1|corrected')
    assert.deepEqual(errors, [])
    console.log('Next dependency checks and correction passed')
  }
  if (vite) {
    negative = true
    const src = read(component)
    for (const id of ['../core/base.js', '../lib/private', 'vite']) {
      edit(component, 'import "' + id + '"\n' + src)
      await page.waitForFunction(
        () =>
          document
            .querySelector('vite-error-overlay')
            ?.shadowRoot?.textContent.includes('Undeclared import'),
        null,
        { timeout: 15000 },
      )
      edit(component, src)
      await page.waitForFunction(() => !document.querySelector('vite-error-overlay'))
    }
    console.log('Direct dependency checks passed')
  }
}
try {
  await exercise()
} finally {
  for (const [dest, bytes] of saved) fs.writeFileSync(dest, bytes)
  await browser.close()
}
