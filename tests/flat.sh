#!/usr/bin/env bash
# Run only in the disposable Next example created by run.sh.
set -euo pipefail
mkdir -p flat/ui flat/tokens
cat >> BUILD.bazel <<'BUILD'
filegroup(
    name = "flat",
    srcs = glob(["flat/**"]) + [":tokens", "tsconfig.json", "paths.json", "next-env.d.ts"],
)
next_dev(
    name = "flat_check",
    app = ":flat",
    install = _INSTALL,
    strict = True,
)
BUILD
echo '{"name":"site","dependencies":{"ui":"workspace:*","@types/geojson":"*"}}' > flat/package.json
echo '{"name":"ui","dependencies":{"tokens":"workspace:*"}}' > flat/ui/package.json
echo '{"name":"tokens"}' > flat/tokens/package.json
echo 'import "./.next/types/routes.d.ts"; import "./.next/dev/types/root-params.d.ts"' > next-env.d.ts
echo 'import "./ui/button"; import type { Point } from "geojson"; import "@ui/flat/ui/style.css"' > flat/index.ts
echo "function local() { const require = (x: string) => x; require(String(1)) }" >> flat/index.ts
printf 'const separator = "P\342\200\250Q\342\200\251R"\n' >> flat/index.ts
echo 'body { color: blue }' > flat/ui/style.css
echo 'import "../tokens/colors"' > flat/ui/button.ts
echo 'export const color = "blue"' > flat/tokens/colors.ts
bazel run //:flat_check -- --rules-dev-check
for id in './tokens/colors' 'react' 'geojson'; do
  echo "import '$id'" > flat/index.ts
  if bazel run //:flat_check -- --rules-dev-check > "$1/flat-error" 2>&1; then
      echo "Flat application accepted undeclared dependency $id" >&2
      exit 1
  fi
  grep -F "to $id in flat/index.ts" "$1/flat-error"
done

# Simulate Next externalizing an installed server package. Both allowed and
# disallowed imports must still pass through the actual loader's owner check.
pnpm install --frozen-lockfile --ignore-scripts
cp "$1/runtime/requests.mjs" .rules-requests.mjs
cp "$1/runtime/resolution.mjs" .rules-resolution.mjs
cp "$1/runtime/turbo.cjs" .rules-turbo.cjs
node --input-type=module - "$1/runtime/imports.mts" <<'JS'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
const app = process.cwd()
process.env.RULES_DEV_OWNERS = app + '/owners.json'
const nodes = [{ label: '//:site', paths: ['server.ts'], npm: ['react'], deps: [] }]
writeFileSync(process.env.RULES_DEV_OWNERS, JSON.stringify({ app, nodes }))
const { default: loader } = await import('./.rules-turbo.cjs')
const load = (id) => new Promise((resolve, reject) => loader.call({
  resourcePath: app + '/server.ts',
  context: app,
  async: () => (err, code) => err ? reject(err) : resolve(code),
  getResolve: () => async () => { throw Error('external') },
}, 'import "' + id + '"'))
assert.equal(await load('react'), 'import "react"')
await assert.rejects(load('react-dom'), /Undeclared import/)
await assert.rejects(load('./theme.js'), /external/)

// A graph refresh cannot promote a type-only dependency to a runtime import.
const paths = ['server.ts', 'types.ts']
const graph = { nodes: [{ ...nodes[0], paths }] }
const initial = { graph, paths, lockImports: true, entries: [['server.ts', 'import type { T } from "./types"']] }
const changed = { ...initial, entries: [['server.ts', 'import "./types"']] }
const input = [initial, changed, initial].map((x) => JSON.stringify(x) + '\n').join('')
const replies = execFileSync(process.execPath, [process.argv[2]], { input, encoding: 'utf8' })
  .trim().split('\n').map((line) => JSON.parse(line))
assert.deepEqual(replies[0].locked, {})
assert.match(replies[1], /New local import/)
assert.deepEqual(replies[2], {})
JS

# One npm package can contain several referenced TypeScript projects.
rm flat/package.json flat/ui/package.json flat/tokens/package.json
echo '{"compilerOptions":{"composite":true},"files":["index.ts"],"references":[{"path":"./ui"}]}' > flat/tsconfig.json
echo '{"compilerOptions":{"composite":true},"include":["*.ts"],"references":[{"path":"../tokens"}]}' > flat/ui/tsconfig.json
echo '{"compilerOptions":{"composite":true},"files":["colors.ts"]}' > flat/tokens/tsconfig.json
echo '{"files":[],"references":[{"path":"flat"}]}' > tsconfig.json
echo 'import "./ui/button"' > flat/index.ts
bazel run //:flat_check -- --rules-dev-check
echo 'import "./tokens/colors"' > flat/index.ts
if bazel run //:flat_check -- --rules-dev-check > "$1/flat-error" 2>&1; then
  echo "Project references allowed an undeclared transitive import" >&2
  exit 1
fi
grep -F '[flat/tsconfig.json] to ./tokens/colors' "$1/flat-error"
