import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { load, projection } from './tree.mts'
import { supervise } from './watch.mts'
import { vite } from './vite.mts'

function configureWebpack(args: string[]) {
  const script = JSON.parse(fs.readFileSync('package.json', 'utf8')).scripts?.dev || ''
  if (![...args, ...script.split(/\s+/)].includes('--webpack')) return
  if (fs.existsSync('next.config.ts'))
    throw Error('Generated Webpack inputs require a JavaScript Next config')
  const config = ['next.config.mjs', 'next.config.js'].find((f) => fs.existsSync(f))
  let original = 'const original = {}'
  if (config) {
    fs.renameSync(config, 'original.' + config)
    original = 'import original from "./original.' + config + '"'
  }
  fs.copyFileSync(path.join(import.meta.dirname, 'webpack.mjs'), '.rules-webpack.mjs')
  fs.writeFileSync(
    'next.config.mjs',
    original + '\nimport { wrap } from "./.rules-webpack.mjs"\nexport default wrap(original)\n',
  )
}

const [, , file, ...args] = process.argv
const checkout = process.env.BUILD_WORKSPACE_DIRECTORY
if (!checkout) throw Error('Launch with bazel run')
const initial = load(file)
const { graph } = initial
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'rules-dev-'))
let tree: ReturnType<typeof projection>
let adapter: Awaited<ReturnType<typeof vite>>
let stop: (() => void) | undefined
let child: ReturnType<typeof spawn> | undefined
// Older Vite versions can exit from their own signal handler.
function removeWorkspace() {
  process.chdir(checkout!)
  fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 3 })
}
process.once('exit', removeWorkspace)
let closing = false
async function close() {
  if (closing) return
  closing = true
  stop?.()
  await adapter?.close()
  if (child?.pid && child.exitCode === null && child.signalCode === null) {
    process.kill(-child.pid, 'SIGTERM')
    await once(child, 'exit')
  }
  removeWorkspace()
  process.off('exit', removeWorkspace)
}
for (const sig of ['SIGTERM', 'SIGINT'])
  process.once(sig, async () => {
    await close()
    process.exit(0)
  })
try {
  tree = projection(scratch, checkout, graph)
  if (graph.install.length) {
    const store = process.env.PNPM_STORE_DIR
    execFileSync('pnpm', ['install', '--frozen-lockfile', ...(store ? ['--store-dir', store] : [])], {
      cwd: tree.workspace,
      stdio: 'inherit',
    })
  }
  process.chdir(tree.app)
  tree.publish(initial)
  if (graph.adapter === 'next' && Object.keys(graph.outputs).length) configureWebpack(args)
  if (!(graph.adapter === 'vite' && args.includes('--build'))) {
    stop = await supervise(initial, tree, checkout, scratch, (files, graph) =>
      adapter?.notify(files, graph),
    )
  }
  console.error('[rules_dev] serving', graph.target, 'in', tree.app)
  if (graph.adapter === 'vite') {
    adapter = await vite(graph, tree.workspace, args)
    if (!adapter) await close()
  } else {
    const [command, ...defaults] = graph.command.length ? graph.command : ['pnpm', 'run', 'dev']
    child = spawn(command, [...defaults, ...args], { stdio: 'inherit', detached: true })
    const [code] = await once(child, 'exit')
    if (!closing) {
      process.exitCode = code ?? 1
      await close()
    }
  }
} catch (err) {
  await close()
  throw err
}
