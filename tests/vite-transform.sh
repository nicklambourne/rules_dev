#!/usr/bin/env bash
set -euo pipefail
temp=$1
cp vite.config.mjs "$temp/vite-config"
cat > vite.config.mjs <<'JS'
import path from 'node:path'
import react from '@vitejs/plugin-react'
export default { root: 'web', plugins: [react(), {
  name: 'redirect',
  enforce: 'pre',
  resolveId: { order: 'pre', handler(id) {
    if (id === '../lib/shared') return '\0bridge'
  } },
  load(id) {
    if (id === '\0bridge')
      return 'export { base as shared } from ' + JSON.stringify(path.resolve('core/base.js'))
  },
}] }
JS
if bazel run //:dev -- --build --outDir "$temp/redirected" >"$temp/vite-redirect" 2>&1; then
  echo 'Vite accepted a transitive import via a virtual module' >&2
  exit 1
fi
grep 'Undeclared import' "$temp/vite-redirect" || { tail -40 "$temp/vite-redirect"; exit 1; }
cp "$temp/vite-config" vite.config.mjs
