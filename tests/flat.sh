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
