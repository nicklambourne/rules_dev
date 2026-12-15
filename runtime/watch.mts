import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { load } from './tree.mts'
import type { Graph, projection } from './tree.mts'

const log = (msg: string) => console.error('[rules_dev]', msg)
const run = promisify(execFile)

export async function supervise(
  initial: ReturnType<typeof load>,
  tree: ReturnType<typeof projection>,
  checkout: string,
  scratch: string,
  notify: (files: string[], graph?: Graph) => void,
) {
  let state = initial
  const { target, root } = state.graph
  const members = path.join(checkout, root)
  const watches = new Map<string, fs.FSWatcher>()
  const report = path.join(scratch, 'events.json')
  const controller = new AbortController()
  const bazel = (...args: string[]) =>
    run(process.env.RULES_DEV_BAZEL || 'bazel', args, {
      cwd: checkout,
      signal: controller.signal,
      maxBuffer: 32 * 1024 * 1024,
    })
  let revision = 0,
    running = false,
    dirty = false
  let timer: NodeJS.Timeout
  let sources = new Map<string, string>(),
    triggers = new Set<string>(),
    configs = new Set<string>()
  const installs = new Set(initial.graph.install.map((f) => path.join(checkout, f)))

  function schedule(structural = false) {
    dirty ||= structural
    revision++
    clearTimeout(timer)
    timer = setTimeout(refresh, 60)
  }

  async function refresh() {
    if (running || controller.signal.aborted) return
    running = true
    const rev = revision
    try {
      log('building ' + target)
      await bazel('build', '--output_groups=dev_inputs', '--build_event_json_file=' + report, target)
      if (revision !== rev || controller.signal.aborted) return
      const name = target.slice(2).replace(':', '/').replace(/^\//, '') + '.dev.json'
      const outputs = fs
        .readFileSync(report, 'utf8')
        .trim()
        .split('\n')
        .flatMap((line) => JSON.parse(line).namedSetOfFiles?.files ?? [])
      const manifest = outputs.find((f) => f.name === name)
      if (!manifest?.uri) throw Error('Missing Bazel output: ' + name)
      const update = load(fileURLToPath(manifest.uri))
      const structural = JSON.stringify(update.graph) !== JSON.stringify(state.graph)
      // A local module override can change a real path without changing its Bazel label.
      // Install replacement watches before the browser can observe the new outputs.
      if (structural || dirty) {
        await subscribe(update)
        if (revision !== rev || controller.signal.aborted) return
        dirty = false
      }
      const previous = tree.graph.nodes
      const changed = await tree.publish(update)
      state = update
      const ownershipChanged = JSON.stringify(previous) !== JSON.stringify(tree.graph.nodes)
      notify(changed, structural || ownershipChanged ? tree.graph : undefined)
      log('refreshed ' + target + ' (' + changed.length + ' files)')
    } catch (err) {
      if (!controller.signal.aborted) log('refresh failed: ' + err.message)
    } finally {
      running = false
      if (revision !== rev) void refresh()
    }
  }

  async function onChange(file: string, event: string) {
    if (installs.has(file)) return log('Dependency inputs changed. Restart bazel run.')
    const name = path.basename(file)
    if (configs.has(file) || /^(BUILD(\.bazel)?|MODULE.bazel|.*\.bzl)$/.test(name))
      return schedule(true)
    if (triggers.has(file)) return schedule()
    const rel = sources.get(file)
    if (rel) {
      // A JSON edit can change inherited compiler settings and path mappings.
      if (
        state.graph.strict &&
        (state.graph.adapter !== 'vite' || !state.graph.nodes.length) && rel.endsWith('.json')
      )
        return schedule()
      try {
        if (await tree.sync(rel)) notify([rel])
      } catch (e) {
        if (e.code === 'ENOENT') schedule(true)
        else log(e.message)
      }
    } else if (
      event === 'rename' &&
      file.startsWith(checkout + '/') &&
      !/^(\.|bazel-|node_modules$|.*(~|\.tmp|\.swp|\.lock)$)/.test(name)
    )
      schedule(true)
  }

  async function subscribe({ graph, execroot } = state) {
    const local = (p: string) =>
      p.startsWith('external/') ? path.join(execroot, p) : path.join(checkout, p)
    const canonical = (p: string) => {
      try {
        return fs.realpathSync.native(p)
      } catch {
        return p
      }
    }
    const nextSources = new Map(graph.sources.map((f) => [path.join(members, f), f]))
    const nextTriggers = new Set(graph.watch.map((f) => canonical(local(f))))
    const dirs = new Set([checkout, members])
    // A glob may match no files yet. Subscribe inside its package, stopping at nested packages.
    function packageDirs(dir: string) {
      dirs.add(dir)
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isDirectory() || /^(node_modules$|bazel-|\.)/.test(entry.name)) continue
        const sub = path.join(dir, entry.name)
        if (
          !fs.existsSync(path.join(sub, 'MODULE.bazel')) &&
          !fs.existsSync(path.join(sub, 'BUILD.bazel')) &&
          !fs.existsSync(path.join(sub, 'BUILD'))
        )
          packageDirs(sub)
      }
    }
    function add(file: string) {
      let d = path.dirname(file)
      while (!fs.existsSync(d)) d = path.dirname(d)
      dirs.add(d)
    }
    for (const file of [...nextSources.keys(), ...nextTriggers, ...installs]) add(file)
    // Query only for build-language invalidation. The configured manifest owns membership.
    const { stdout } = await bazel('query', '--consistent_labels', 'buildfiles(deps(' + target + '))')
    if (controller.signal.aborted) return
    sources = nextSources
    triggers = nextTriggers
    configs = new Set()
    for (const label of stdout.split('\n')) {
      const match = label.match(/^@@([^/]*)\/\/(.*?):(.*)$/)
      if (!match) continue
      const [, repo, pkg, name] = match
      const file = canonical(
        path.join(repo ? path.join(execroot, 'external', repo) : checkout, pkg, name),
      )
      if (repo && file.startsWith(path.resolve(execroot, '../..') + '/')) continue
      if (!repo && (pkg || !root) && /^BUILD(\.bazel)?$/.test(name)) packageDirs(path.dirname(file))
      configs.add(file)
      add(file)
    }
    for (const [dir, watcher] of watches) {
      if (!dirs.has(dir)) {
        watcher.close()
        watches.delete(dir)
      }
    }
    for (const dir of dirs) {
      if (watches.has(dir)) continue
      watches.set(
        dir,
        fs.watch(dir, (event, name) => (name ? onChange(path.join(dir, name), event) : schedule(true))),
      )
    }
  }
  await subscribe()
  return () => {
    clearTimeout(timer)
    controller.abort()
    for (const w of watches.values()) w.close()
  }
}
