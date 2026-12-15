// Vite loads user plugins. Keep it out of the Bazel supervisor, even in
// portable mode. Only this pipe is needed for file and graph notifications.
import { createInterface } from 'node:readline'
import { vite } from './vite.mts'

const lines = createInterface({ input: process.stdin })[Symbol.asyncIterator]()
const { graph, workspace, args } = JSON.parse((await lines.next()).value)
const adapter = await vite(graph, workspace, args)
if (adapter) {
  for await (const line of lines) {
    const { files, update } = JSON.parse(line)
    adapter.notify(files, update)
  }
  await adapter.close()
} else process.stdin.destroy()
