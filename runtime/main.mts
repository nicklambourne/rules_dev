import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { load, projection } from './tree.mts'
import { supervise } from './watch.mts'
import { pathToFileURL } from 'node:url'

function configureWebpack(args: string[], build: boolean) {
  const script =
    JSON.parse(fs.readFileSync('package.json', 'utf8')).scripts?.[build ? 'build' : 'dev'] || ''
  if (![...args, ...script.split(/\s+/)].includes('--webpack')) return
  const config = ['next.config.mjs', 'next.config.js', 'next.config.ts'].find((f) => fs.existsSync(f))
  let original = 'const original = {}'
  if (config) {
    fs.renameSync(config, 'original.' + config)
    original = 'import original from "./original.' + config + '"'
  }
  fs.copyFileSync(path.join(import.meta.dirname, 'resolution.mjs'), '.rules-resolution.mjs')
  fs.copyFileSync(path.join(import.meta.dirname, 'webpack.mjs'), '.rules-webpack.mjs')
  fs.writeFileSync(
    'next.config.mjs',
    original + '\nimport { wrap } from "./.rules-webpack.mjs"\nexport default wrap(original)\n',
  )
}

const [, , file, ...args] = process.argv
function flag(name: string) {
  const index = args.indexOf(name)
  if (index < 0) return false
  args.splice(index, 1)
  return true
}
const checkout = process.env.BUILD_WORKSPACE_DIRECTORY
if (!checkout) throw Error('Launch with bazel run')
const initial = load(file)
const { graph } = initial
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'rules-dev-'))
let tree: ReturnType<typeof projection>
const isolated = flag('--rules-dev-isolate') || graph.isolate
const build = flag('--rules-dev-build')
const check = flag('--rules-dev-check')
const vite = graph.adapter === 'vite'
const onceOnly = check || build || (vite && args.includes('--build'))
const owners = path.join(scratch, 'owners.json')
const runtime = isolated ? scratch : import.meta.dirname

function launch(command: string[]) {
  return isolated
    ? ['python3', '-I', path.join(import.meta.dirname, 'isolate.py'), scratch, ...command]
    : command
}

function writeOwners() {
  if (!graph.strict || vite) return
  fs.writeFileSync(owners + '.tmp', JSON.stringify({ app: tree.app, nodes: tree.graph.nodes }), {
    flag: 'wx',
  })
  fs.renameSync(owners + '.tmp', owners)
}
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
  if (check && (build || !graph.strict || vite))
    throw Error('Use --rules-dev-check alone on a strict Next or process target. Use --build for Vite.')
  if (vite && onceOnly) {
    if (isolated && args.includes('--outDir'))
      throw Error('Isolated builds cannot export --outDir. Use --rules-dev-build to verify the bundle.')
    if (build && !args.includes('--outDir')) args.push('--outDir', path.join(scratch, 'dist'))
  }
  tree = projection(scratch, checkout, graph)
  if (isolated) {
    for (const name of ['node-hooks.mjs', 'resolution.mjs', 'vite.mts', 'vite-worker.mts'])
      fs.copyFileSync(path.join(import.meta.dirname, name), path.join(scratch, name))
  }
  if (graph.install.length) {
    const store = !isolated && process.env.PNPM_STORE_DIR
    const [cmd, ...options] = launch([
      'pnpm',
      'install',
      '--frozen-lockfile',
      ...(store ? ['--store-dir', store] : []),
    ])
    const installEnv = { ...process.env }
    delete installEnv.RULES_DEV_OWNERS
    execFileSync(cmd, options, { cwd: tree.workspace, stdio: 'inherit', env: installEnv })
  }
  process.chdir(tree.app)
  tree.publish(initial)
  if (check) {
    console.error('[rules_dev] import checks passed for ' + graph.target)
  } else {
    if (graph.adapter === 'next' && (graph.strict || Object.keys(graph.outputs).length))
      configureWebpack(args, build)
    if (!onceOnly) {
      stop = await supervise(initial, tree, checkout, scratch, (files, update) => {
        if (update) writeOwners()
        if (vite) child?.stdin?.write(JSON.stringify({ files, update }) + '\n')
      })
    }
    console.error(
      '[rules_dev] ' + (onceOnly ? 'building ' : 'serving ') + graph.target + ' in ' + tree.app,
    )
    writeOwners()
    const env = { ...process.env }
    if (graph.strict && !vite) {
      env.RULES_DEV_OWNERS = owners
      const preload = '--import=' + pathToFileURL(path.join(runtime, 'node-hooks.mjs')).href
      env.NODE_OPTIONS = !isolated && env.NODE_OPTIONS ? env.NODE_OPTIONS + ' ' + preload : preload
    } else {
      delete env.RULES_DEV_OWNERS
      if (isolated) delete env.NODE_OPTIONS
    }
    const command = build
      ? ['pnpm', 'run', 'build']
      : graph.command.length
        ? graph.command
        : ['pnpm', 'run', 'dev']
    const [cmd, ...options] = launch(
      vite ? ['node', path.join(runtime, 'vite-worker.mts')] : [...command, ...args],
    )
    child = spawn(cmd, options, {
      env,
      stdio: vite ? ['pipe', 'inherit', 'inherit'] : 'inherit',
      detached: true,
    })
    if (vite) {
      child.stdin!.write(
        JSON.stringify({
          graph: tree.graph,
          workspace: tree.workspace,
          args: build ? ['--build', ...args] : args,
        }) + '\n',
      )
    }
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
