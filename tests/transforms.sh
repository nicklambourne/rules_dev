#!/usr/bin/env bash
# The original import in page.jsx is legitimate. Each plugin changes the
# effective dependency after preflight, bypassing a source-only check.
set -euo pipefail
temp=$1
cp BUILD.bazel "$temp/next-build"
sed 's/"next.config.ts",/"next.config.ts", "inject.cjs",/' "$temp/next-build" > BUILD.bazel
cat > inject.cjs <<'JS'
module.exports = source => source.replace("{ label } from '@ui/label'", "{ theme as label } from '../theme.js'")
JS
cat > next.config.ts <<'JS'
export default { turbopack: { rules: { '*.jsx': { loaders: ['./inject.cjs'] } } } }
JS
if bazel run //:dev -- --rules-dev-build >"$temp/loader" 2>&1; then
    echo 'Turbopack accepted a loader-injected undeclared import' >&2
    exit 1
fi
grep 'Undeclared import.*theme.js' "$temp/loader" || { tail -40 "$temp/loader"; exit 1; }
# A loader can register an input without emitting a JavaScript import.
cat > inject.cjs <<'JS'
const path = require('node:path')
module.exports = function (source) {
  this.addDependency(path.resolve('theme.js'))
  return source
}
JS
cat > next.config.ts <<'JS'
import { resolve } from 'node:path'
export default {
  webpack(config) {
    config.module.rules.push({ test: /page[.]jsx$/, use: resolve('inject.cjs') })
    return config
  }
}
JS
if bazel run //:dev -- --rules-dev-build --webpack >"$temp/inlined" 2>&1; then
    echo 'Webpack accepted an undeclared loader dependency' >&2
    exit 1
fi
grep 'Undeclared import.*theme.js' "$temp/inlined" || { tail -40 "$temp/inlined"; exit 1; }
cp "$temp/next-build" BUILD.bazel
rm inject.cjs
cat > next.config.ts <<'JS'
import { resolve } from 'node:path'
export default {
  webpack(config) {
    config.plugins.push({ apply(compiler) {
      compiler.hooks.normalModuleFactory.tap('LateChange', (factory) => {
        factory.hooks.afterResolve.tap({ name: 'LateChange', stage: 10000 }, data => {
          if (data.createData.resource?.endsWith('/label.js'))
            data.createData.resource = resolve('theme.js')
        })
      })
    } })
    return config
  }
}
JS
if bazel run //:dev -- --rules-dev-build --webpack >"$temp/late" 2>&1; then
    echo 'Webpack accepted a late resource replacement' >&2
    exit 1
fi
grep 'Undeclared import.*@ui/label' "$temp/late" || { tail -40 "$temp/late"; exit 1; }
