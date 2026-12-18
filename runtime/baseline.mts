import { execFileSync } from 'node:child_process'
import path from 'node:path'
import type { Graph } from './tree.mts'

// Read just the declared sources, on the supervisor side of the sandbox.
// Generated files have no Git blob and retain their Bazel-produced bytes.
export function baseline(
  checkout: string,
  ref: string,
  graph: Graph,
  entries: [string, string][],
): [string, string][] {
  const git = (args: string[], input?: string) =>
    execFileSync('git', args, { cwd: checkout, input, maxBuffer: 128 * 1024 * 1024 })
  const commit = git(['rev-parse', '--verify', '--end-of-options', ref + '^{commit}'])
    .toString()
    .trim()
  const sources = new Set(graph.sources)
  const files = entries.filter(([file]) => sources.has(file))
  const input = files.map(([file]) => {
    const name = path.join(graph.root, file)
    if (name.includes('\n')) throw Error('Invalid Git baseline path: ' + name)
    return commit + ':./' + name + '\n'
  })
  const output = git(['cat-file', '--batch'], input.join(''))
  const result = entries.filter(([file]) => !sources.has(file))
  let offset = 0
  for (const [file] of files) {
    const end = output.indexOf(10, offset)
    const header = output.toString('utf8', offset, end)
    offset = end + 1
    // A newly added source starts with no permission to import local files.
    if (header.endsWith(' missing')) continue
    const match = /^[0-9a-f]+ blob (\d+)$/.exec(header)
    if (!match) throw Error('Expected Git blob for ' + file)
    const size = Number(match[1])
    result.push([file, output.toString('utf8', offset, offset + size)])
    offset += size + 1
  }
  return result
}
