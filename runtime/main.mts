import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, execFileSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import type { Validate } from './tree.mts'
import { once } from 'node:events'
import { load, projection } from './tree.mts'
import { baseline } from './baseline.mts'
import { supervise } from './watch.mts'
import { pathToFileURL } from 'node:url'

let wrappedConfig: string | undefined
function configureNext(args: string[], build: boolean) {
  const script =
    JSON.parse(fs.readFileSync('package.json', 'utf8')).scripts?.[build ? 'build' : 'dev'] || ''
  const webpack = [...args, ...script.split(/\s+/)].includes('--webpack')
  if (!webpack && !graph.strict) return
  const adapter = webpack ? 'webpack' : 'turbo'
  const config = ['next.config.mjs', 'next.config.js', 'next.config.ts'].find((f) => fs.existsSync(f))
  let original = 'const original = {}'
  if (config) {
    wrappedConfig = config
    fs.renameSync(config, 'original.' + config)
    original = 'import original from "./original.' + config + '"'
  }
  const copy = (file: string, dest: string) =>
    fs.copyFileSync(path.join(import.meta.dirname, file), dest, fs.constants.COPYFILE_EXCL)
  copy('resolution.mjs', '.rules-resolution.mjs')
  if (!webpack) {
    for (const file of ['requests.mjs', 'turbo.cjs']) copy(file, '.rules-' + file)
  }
  copy(adapter + '.mjs', '.rules-next.mjs')
  fs.writeFileSync(
    'next.config.mjs',
    original + '\nimport { wrap } from "./.rules-next.mjs"\nexport default wrap(original)\n',
    { flag: 'wx' },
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
// Node resolves modules through real paths. Match their issuer paths even
// when the temp root is a symlink (for example /var on macOS).
const scratch = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'rules-dev-'))
let tree: ReturnType<typeof projection>
const restart = flag('--rules-dev-restart-on-generation')
const refArg = args.find((arg) => arg.startsWith('--rules-dev-lock-imports='))
const ref = refArg?.slice('--rules-dev-lock-imports='.length)
if (refArg) flag(refArg)
const lockImports = flag('--rules-dev-lock-imports') || ref !== undefined
let imports: Record<string, string[]> | undefined
const landlock = flag('--rules-dev-landlock')
const isolated = flag('--rules-dev-isolate') || graph.isolate || landlock
const build = flag('--rules-dev-build')
const check = flag('--rules-dev-check')
const vite = graph.adapter === 'vite'
const onceOnly = check || build || (vite && args.includes('--build'))
const owners = path.join(scratch, 'owners.json')
const runtime = isolated ? scratch : import.meta.dirname

// Only the final dev worker may opt into named application variables.
// Their values never enter the Bazel manifest, argv or the projection.
const forwarded: string[] = []
function launch(command: string[], names: string[] = []) {
  return isolated
    ? [
        'python3', '-I', path.join(import.meta.dirname, 'isolate.py'),
        scratch, landlock ? 'landlock' : 'native', names.join(','), ...command,
      ]
    : command
}

function writeOwners() {
  if (!graph.strict || vite) return
  // The generated wrapper has no user imports. The moved configuration
  // retains the source target's direct dependencies at its runtime path.
  const nodes = wrappedConfig
    ? tree.graph.nodes.map((node) => ({
        ...node,
        paths: node.paths.map((p) => (p === wrappedConfig ? 'original.' + p : p)),
      }))
    : tree.graph.nodes
  const locked = wrappedConfig && imports
    ? { ...imports, ['original.' + wrappedConfig]: imports[wrappedConfig] ?? [] }
    : imports
  fs.writeFileSync(owners + '.tmp', JSON.stringify({ app: tree.app, nodes, locked }), {
    flag: 'wx',
  })
  fs.renameSync(owners + '.tmp', owners)
}
let validator: ReturnType<typeof spawn> | undefined
function startValidator(): Validate {
  const [cmd, ...options] = launch(['node', path.join(runtime, 'imports.mts')])
  const proc = spawn(cmd, options, { stdio: ['pipe', 'pipe', 'inherit'] })
  validator = proc
  const replies = createInterface({ input: proc.stdout })[Symbol.asyncIterator]()
  proc.stdin.on('error', () => proc.kill())
  const check: Validate = async (entries, graph, paths) => {
    // readline also splits on Unicode line and paragraph separators.
    const message = JSON.stringify({ entries, graph, paths, lockImports })
      .replaceAll('\u2028', '\\u2028')
      .replaceAll('\u2029', '\\u2029')
    proc.stdin.write(message + '\n')
    const reply = await replies.next()
    if (reply.done) throw Error('Import validator stopped. Restart bazel run.')
    const result = JSON.parse(reply.value)
    if (typeof result === 'string') throw Error(result)
    if (graph && result.nodes) graph.nodes = result.nodes
    if (result.locked) imports = result.locked
  }
  return async (entries, graph, paths) => {
    if (ref && graph && !imports)
      await check(baseline(checkout!, ref, graph, entries), structuredClone(graph), paths)
    await check(entries, graph, paths)
  }
}
let stop: (() => void) | undefined
let child: ReturnType<typeof spawn> | undefined
let paused: Promise<void> | undefined
async function pauseWorker() {
  if (!child?.pid || closing) return
  const gate = Promise.withResolvers<void>()
  paused = gate.promise
  console.error('[rules_dev] restarting worker for generated inputs')
  await stopWorker()
  return gate.resolve
}
async function stopWorker() {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return
  const pid = child.pid
  const exited = once(child, 'exit')
  process.kill(-pid, 'SIGTERM')
  // The command may be a package manager with a separate server process.
  // Retire its entire process group before changing the directory.
  const kill = () => {
    try {
      process.kill(-pid, 'SIGKILL')
    } catch (error) {
      if (error.code !== 'ESRCH') throw error
    }
  }
  const timeout = setTimeout(kill, 5000)
  try {
    await exited
    kill()
  } finally {
    clearTimeout(timeout)
  }
}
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
  validator?.kill()
  await stopWorker()
  if (child && !onceOnly) {
    // Retire the private directory before returning the terminal. Deleting a
    // large pnpm install can take tens of seconds on an external volume.
    process.chdir(checkout!)
    const retired = scratch + '.cleanup'
    fs.renameSync(scratch, retired)
    process.off('exit', removeWorkspace)
    const cleaner = spawn('rm', ['-rf', retired], {
      detached: true,
      stdio: 'ignore',
      env: { PATH: process.env.PATH },
    })
    try {
      await once(cleaner, 'spawn')
      cleaner.unref()
    } catch {
      fs.rmSync(retired, { recursive: true, force: true, maxRetries: 3 })
    }
  } else {
    removeWorkspace()
    process.off('exit', removeWorkspace)
  }
}
for (const sig of ['SIGTERM', 'SIGINT'])
  process.once(sig, async () => {
    await close()
    process.exit(0)
  })
try {
  for (const arg of args.filter((v) => v.startsWith('--rules-dev-env='))) {
    flag(arg)
    const name = arg.slice('--rules-dev-env='.length)
    if (!isolated || onceOnly)
      throw Error('Use --rules-dev-env=NAME with an isolated development server')
    if (
      !/^[A-Z_][A-Z0-9_]*$/.test(name) ||
      /^(PATH$|HOME$|TMPDIR$|NODE_|RULES_DEV_|LD_|DYLD_|PYTHON|PNPM_|NPM_|BUILD_|BAZEL_)/.test(name)
    )
      throw Error('Expected an application variable name after --rules-dev-env=')
    if (process.env[name] === undefined) throw Error('Missing application variable: ' + name)
    forwarded.push(name)
  }
  if (restart && onceOnly)
    throw Error('Use --rules-dev-restart-on-generation with a persistent dev server')
  if (ref === '') throw Error('Expected a Git revision after --rules-dev-lock-imports=')
  if (lockImports && (!graph.strict || vite || (onceOnly && !ref)))
    throw Error(
      'Import locking requires strict Next or process mode and a Git revision for one-shot checks',
    )
  if (check && (build || !graph.strict || vite))
    throw Error('Use --rules-dev-check alone on a strict Next or process target. Use --build for Vite.')
  if (vite && onceOnly) {
    if (isolated && args.includes('--outDir'))
      throw Error('Isolated builds cannot export --outDir. Use --rules-dev-build to verify the bundle.')
    if (build && !args.includes('--outDir'))
      args.push('--outDir', path.join(scratch, 'workspace', 'dist'))
  }
  // State is scoped to one supervisor and survives worker replacement.
  const stateDir = path.join(scratch, 'home', 'state')
  if (restart) fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 })
  let validate: Validate | undefined
  tree = projection(
    scratch,
    checkout,
    graph,
    graph.strict ? (...args) => (validate ??= startValidator())(...args) : undefined,
    restart ? pauseWorker : undefined,
  )
  if (isolated) {
    // Keep the control file outside the readable scratch mount. Verify that
    // it exists and is accessible to the supervisor before probing denial.
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'rules-dev-control-'))
    try {
      const file = path.join(outside, 'control')
      fs.writeFileSync(file, 'private')
      fs.accessSync(file, fs.constants.R_OK | fs.constants.W_OK)
      const probe = path.join(scratch, 'preflight.mjs')
      fs.copyFileSync(path.join(import.meta.dirname, 'preflight.mjs'), probe)
      const [cmd, ...options] = launch(['node', probe, file])
      execFileSync(cmd, options, { cwd: tree.workspace, stdio: 'inherit' })
    } finally {
      fs.rmSync(outside, { recursive: true, force: true })
    }
    for (const name of [
      'node-hooks.mjs',
      'resolution.mjs',
      'requests.mjs',
      'imports.mts',
      'projects.mts',
      'vite.mts',
      'vite-worker.mts',
    ])
      fs.copyFileSync(path.join(import.meta.dirname, name), path.join(scratch, name))
  }
  if (graph.install.length) {
    const store = !isolated && process.env.PNPM_STORE_DIR
    const [cmd, ...options] = launch([
      'pnpm',
      'install',
      '--frozen-lockfile',
      ...(isolated ? ['--ignore-scripts'] : []),
      ...(store ? ['--store-dir', store] : []),
    ])
    const installEnv = { ...process.env }
    delete installEnv.RULES_DEV_OWNERS
    execFileSync(cmd, options, { cwd: tree.workspace, stdio: 'inherit', env: installEnv })
  }
  process.chdir(tree.app)
  await tree.publish(initial)
  if (check) {
    validator?.kill()
    console.error('[rules_dev] import checks passed for ' + graph.target)
  } else {
    if (graph.adapter === 'next' && (graph.strict || Object.keys(graph.outputs).length))
      configureNext(args, build)
    if (!onceOnly) {
      stop = await supervise(initial, tree, checkout, scratch, (files, update) => {
        if (update) writeOwners()
        if (vite && !paused) child?.stdin?.write(JSON.stringify({ files, update }) + '\n')
      })
    }
    console.error(
      '[rules_dev] ' + (onceOnly ? 'building ' : 'serving ') + graph.target + ' in ' + tree.app,
    )
    const env = { ...process.env }
    if (restart) env.RULES_DEV_STATE_DIR = stateDir
    else delete env.RULES_DEV_STATE_DIR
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
      forwarded,
    )
    while (!closing) {
      writeOwners()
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
      if (paused) {
        await paused
        paused = undefined
        continue
      }
      if (!closing) {
        process.exitCode = code ?? 1
        await close()
      }
      break
    }
  }
} catch (err) {
  await close()
  throw err
}
