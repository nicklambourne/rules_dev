#!/usr/bin/env bash
# Run in disposable copies so test edits never touch a developer's sources.
set -euo pipefail
cd "$(dirname "$0")/.."
node tests/packages.mjs
node tests/snapshot.mjs
driver="$PWD/tests/browser.mjs"
temp=$(mktemp -d "${TMPDIR:-/tmp}/rules-dev-tests.XXXXXX")
pid=
stop_server() {
    if [[ -n "$pid" ]]; then
        kill -TERM "$pid" 2>/dev/null || true
        wait "$pid" || true
        pid=
    fi
}
cleanup() {
    stop_server
    for workspace in "$temp/examples/"*; do
        if [[ -L "$workspace/bazel-bin" ]]; then
            (cd "$workspace" && bazel shutdown) || true
        fi
    done
    rm -rf "$temp"
}
trap cleanup EXIT
git ls-files -z | tar -cf - --null -T - | tar xf - -C "$temp"

serve() {
    local mode=$1 port=$2
    shift 2
    local log="$temp/$mode.log"
    if (echo > /dev/tcp/localhost/"$port") 2>/dev/null; then
        echo "Test port $port already in use" >&2
        exit 1
    fi
    local start=$SECONDS
    "$@" >"$log" 2>&1 &
    pid=$!
    until (echo > /dev/tcp/localhost/"$port") 2>/dev/null; do
        if ! kill -0 "$pid" 2>/dev/null || (( SECONDS-start > 300 )); then
            tail -60 "$log"
            exit 1
        fi
        sleep .2
    done
    echo "$mode listening after $((SECONDS-start)) seconds"
    RULES_DEV_TEST_ROOT="$PWD" node "$driver" "$mode" "http://localhost:$port" "$log" || {
        tail -60 "$log"
        exit 1
    }
    if grep -E 'unhandledRejection|uncaughtException' "$log"; then
        exit 1
    fi
    stop_server
}

cd "$temp/examples/process"
echo 'local_path_override(module_name = "rules_dev", path = "../..")' >> MODULE.bazel
bazel test //:contract_test --test_output=errors
bazel build //:release
bazel run //:dev -- --check > "$temp/rendered"
cmp bazel-bin/release.html "$temp/rendered"
node "$temp/tests/restart.mjs"
if [[ ${ISOLATE:-0} == 1 ]]; then
    echo private > "$temp/outside"
    cp "$temp/tests/isolation.mjs" server.mjs
    RULES_DEV_CANARY=private APP_EXAMPLE="local db" APP_MODE=test bazel run //:dev -- \
        --rules-dev-isolate --rules-dev-env=APP_EXAMPLE --rules-dev-env=APP_MODE "$temp/outside"
    for name in NODE_OPTIONS APP_MISSING_FIXTURE; do
        if bazel run //:dev -- --rules-dev-isolate "--rules-dev-env=$name" >"$temp/env-error" 2>&1; then
            echo "Accepted invalid environment request $name" >&2
            exit 1
        fi
        grep -E 'Expected an application variable name|Missing application variable' "$temp/env-error"
    done
    grep -qx private "$temp/outside"
fi

restrict=
if [[ ${ISOLATE:-0} == 1 ]]; then restrict=--rules-dev-isolate; fi
cd "$temp/examples/vite"
serve vite 5193 bazel run //:dev -- $restrict --port 5193
if [[ -n $restrict ]]; then bazel run //:dev -- "$restrict" --rules-dev-build; fi
bazel run //:dev -- --build --outDir "$temp/dist"
test -s "$temp/dist/index.html"
cp web/App.tsx "$temp/app"
echo "import '../core/base.js'" >> web/App.tsx
if bazel run //:dev -- --build --outDir "$temp/negative" >"$temp/negative.log" 2>&1; then
    echo 'An undeclared transitive import passed the production build' >&2
    exit 1
fi
grep 'Undeclared import' "$temp/negative.log"
cp "$temp/app" web/App.tsx
bash "$temp/tests/vite-transform.sh" "$temp"
serve vite-virtual 5206 bazel run //:dev -- $restrict --port 5206
cp "$temp/vite-config" vite.config.mjs

cd "$temp/examples/next"
# The disposable repository starts above the Bazel workspace. Generated
# outputs stay under Bazel control and do not need to be checked into Git.
git init -q "$temp"
git add app next.config.ts paths.json tsconfig.json label.js theme.js
git -c user.name=Fixture -c user.email=fixture@example.invalid -c commit.gpgSign=false commit -qm baseline
bazel run //:dev -- --rules-dev-lock-imports=HEAD --rules-dev-check
cp app/page.jsx "$temp/clean"
echo "import './layout'" >> app/page.jsx
if bazel run //:dev -- --rules-dev-lock-imports=HEAD --rules-dev-check >"$temp/git-error" 2>&1; then
    echo 'A same-target dependency added before startup passed the Git check' >&2
    exit 1
fi
grep 'New local import app/page.jsx -> app/layout.jsx' "$temp/git-error"
cp "$temp/clean" app/page.jsx
# Runtime issuer paths must still match the ownership graph under a symlink.
mkdir "$temp/scratch"
ln -s "$temp/scratch" "$temp/scratch-link"
TMPDIR="$temp/scratch-link" bazel run //:probe
bazel run //:probe -- --rules-dev-check
bazel run //:dev -- --rules-dev-build --webpack
cp app/page.jsx "$temp/page"
echo "import '../theme.js'" >> app/page.jsx
if bazel run //:dev -- --rules-dev-build --webpack >"$temp/blocked-build" 2>&1; then
    echo 'Production accepted an undeclared import' >&2
    exit 1
fi
grep 'Undeclared import' "$temp/blocked-build"
cp "$temp/page" app/page.jsx
# The source import is legal. A Webpack plugin redirects it after TS resolution.
cp next.config.ts "$temp/config"
cat > next.config.ts <<'EOF'
import { resolve } from 'node:path'
export default {
  webpack(config, { webpack }) {
    config.plugins.push(new webpack.NormalModuleReplacementPlugin(/label[.]js$/, resolve('theme.js')))
    return config
  }
}
EOF
if bazel run //:dev -- --rules-dev-build --webpack >"$temp/redirect" 2>&1; then
    echo 'Webpack accepted a redirect to an undeclared module' >&2
    exit 1
fi
grep 'Undeclared import.*@ui/label' "$temp/redirect"
echo "export default { turbopack: { resolveAlias: { '@ui/label': './theme.js' } } }" > next.config.ts
if bazel run //:dev -- --rules-dev-build >"$temp/turbo-redirect" 2>&1; then
    echo 'Turbopack accepted a redirect to an undeclared module' >&2
    exit 1
fi
grep 'Undeclared import.*@ui/label' "$temp/turbo-redirect"
bash "$temp/tests/transforms.sh" "$temp"
cp "$temp/config" next.config.ts
bazel run //:dev -- --rules-dev-build
cp probe.mjs "$temp/probe"
echo "import './theme.js'" >> probe.mjs
if bazel run //:probe >"$temp/blocked" 2>&1; then
    echo 'Process started despite an undeclared import' >&2
    exit 1
fi
grep 'Undeclared import' "$temp/blocked"
cp "$temp/probe" probe.mjs
# Installation under a filesystem policy must skip project lifecycle hooks.
if [[ -n $restrict ]]; then
    cp package.json "$temp/package"
    node -e 'const pkg = require("./package.json")
      pkg.scripts.postinstall = "exit 99"
      require("node:fs").writeFileSync("package.json", JSON.stringify(pkg))'
    bazel run //:dev -- "$restrict" --rules-dev-check
    cp "$temp/package" package.json
fi
serve next 3214 bazel run //:dev -- $restrict --rules-dev-lock-imports --port 3214
serve webpack 3216 bazel run //:dev -- $restrict --webpack --port 3216

if [[ ${BENCHMARK:-0} == 1 ]]; then
    export SOURCE_ONLY=1
    for framework in vite next; do
        cd "$temp/examples/$framework"
        bazel build //:dev --output_groups=dev_inputs
        pnpm install --frozen-lockfile
        if [[ "$framework" == vite ]]; then
            cp -L bazel-bin/api/{left,right}.ts api/
            serve vite-native 5194 node node_modules/vite/bin/vite.js --port 5194
        else
            cp -L bazel-bin/app/{left,right}.js app/
            serve next-native 3217 node node_modules/next/dist/bin/next dev --port 3217
            serve webpack-native 3218 node node_modules/next/dist/bin/next dev --webpack --port 3218
        fi
    done
fi

cd "$temp/examples/next"
bash "$temp/tests/flat.sh" "$temp"
