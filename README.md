# rules_dev

[![Linux browser tests](https://github.com/nicklambourne/rules_dev/actions/workflows/conformance.yml/badge.svg)](https://github.com/nicklambourne/rules_dev/actions/workflows/conformance.yml)
[Releases](https://github.com/nicklambourne/rules_dev/releases) · [API and integration guide](docs/integration.md) · [Measurements](VALIDATION.md) · [Apache 2.0](LICENSE)

Run a persistent Vite, Next.js or custom development server from a Bazel target. Editing a component goes straight to the running server. Editing a schema asks Bazel to regenerate its outputs. A failing generator leaves the previous successful generation available.

Bazel determines the files in the application. The framework owns hot module replacement and decides when to preserve state. The dev server runs in a disposable, writable workspace, so framework caches and generated types stay out of the checkout.

## Current development branch

The Vite and Next.js examples use the local ruleset. The process example documents how to select it. The 0.2.0 archive below predates custom ownership, production checks and worker isolation. To try these features in an existing project, add a temporary Bzlmod override pointing at this checkout alongside your dependency declaration.

```starlark
local_path_override(module_name = "rules_dev", path = "/absolute/path/to/rules_dev")
```

## Try an example

Use Linux or macOS with Bash, Bazelisk available as `bazel`, Node 24, pnpm 11.21 and Python 3. The browser tests additionally need Chrome. The examples are independent Bazel workspaces. Stop each server with Ctrl-C.

```sh
git clone --branch codex/ownership-isolation https://github.com/nicklambourne/rules_dev.git
cd rules_dev/examples/vite
bazel run //:dev -- --port 5193
```

Open [localhost:5193](http://localhost:5193), click the counter and change the button label in `web/App.tsx`. Then replace the word in `api/schema`. The two generated values should agree and the counter should retain its value. Set the schema to `fail` to exercise recovery from a partial generator failure. Replace it with a valid word to recover.

| Example | What it demonstrates |
| --- | --- |
| [Vite and React](examples/vite) | `ts_project`, transitive library edits, generated TypeScript and direct dependency checks in dev and production |
| [Next.js](examples/next) | Turbopack, Webpack, a TypeScript config, inherited import aliases and strict JS ownership |
| [Custom process](examples/process) | A release rule exporting `DevInfo`, a generated HTML fragment and a Node HTTP server with no package install |

## Add to an existing workspace

For [release 0.2.0](https://github.com/nicklambourne/rules_dev/releases/tag/v0.2.0), use this complete Bzlmod declaration. Registry submission is on hold. To use the development branch, replace the archive override with the local override above.

```starlark
bazel_dep(name = "rules_dev", version = "0.2.0")
archive_override(
    module_name = "rules_dev",
    integrity = "sha256-3c3sg2WSAY49WN7/CQMWjyOTwdQdc4TbNZ7ay3e7ii4=",
    strip_prefix = "rules_dev-0.2.0",
    urls = ["https://github.com/nicklambourne/rules_dev/releases/download/v0.2.0/rules_dev-0.2.0.tar.gz"],
)
```

For a Vite application at the workspace root, point the rule at the existing JS or TS target. Include the configuration and dependency installation inputs that the tool needs.

```starlark
load("@rules_dev//vite:defs.bzl", "vite_dev")

vite_dev(
    name = "dev",
    app = "//web",
    data = ["vite.config.mjs"],
    install = ["package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml"],
)
```

For Next.js, use an existing JS target or a build rule that exposes its release inputs as `DevInfo`. The following example assumes the provider supplies the installation files.

```starlark
load("@rules_dev//next:defs.bzl", "next_dev")

next_dev(name = "dev", app = ":app")
```

Launch either target with `bazel run //:dev`. The [integration guide](docs/integration.md) explains workspace members, custom rules, generated paths, strict imports, configuration flags and failure recovery.

## How updates work

| Change | Work performed |
| --- | --- |
| Existing source file | Check the edit if strict mode is enabled, then mirror changed bytes. No Bazel build. |
| Generator input | Build the target's `dev_inputs` output group, prepare the new generation and exchange directories. |
| File membership, BUILD or loaded Starlark | Refresh the configured manifest and subscriptions. The browser may reload. |
| Lockfile, install configuration, startup flags or branch | Restart the dev command. |

Strict Vite checks are on by default. On the development branch, set `strict = True` for Next and process targets and include TypeScript in the installation. Bazel target edges take precedence. For a flat application, the [package checks](docs/integration.md#flat-applications) use existing declared package manifests. Within a single package, strict mode also follows [TypeScript project references](docs/integration.md#single-package-typescript-projects) when present.

Use [readGenerated](docs/integration.md#read-a-consistent-set-of-generated-files) in a Node server when several generated files must come from one generation.

## Optional session controls

* [Lock local imports](docs/integration.md#lock-local-imports) with `--rules-dev-lock-imports` on strict Next and process servers. This catches new dependencies even inside a single package. Use `--rules-dev-lock-imports=HEAD` to compare against the checked-in sources, including changes made before startup.
* [Restart on generated changes](docs/integration.md#generated-data-and-watching) with `--rules-dev-restart-on-generation` when a server must read one generation throughout its lifetime. Ordinary source edits still use the framework watcher. Workers can save session state in `RULES_DEV_STATE_DIR`.

## Check a Next.js app

From the [Next.js example](examples/next), run each command separately.

```sh
# Validate the declared sources and generated modules without starting Next
bazel run //:dev -- --rules-dev-check
# Exercise the project's production script with the same dependency checks
bazel run //:dev -- --rules-dev-build --webpack
# Restrict the installer and server to a disposable workspace and system tools
bazel run //:dev -- --rules-dev-isolate --port 3214
```

The [isolation guide](docs/integration.md#worker-isolation) covers prerequisites and limits. Linux uses Bubblewrap with user namespaces by default. In a dedicated Linux container with private procfs, use `--rules-dev-landlock` for filesystem restrictions without nested namespaces. macOS uses Seatbelt. An isolated launch checks the host policy before installation. The default runs with your normal filesystem permissions. Use trusted repositories and dependencies in either mode.

## Performance and verification

On the 0.2.0 release commit, the median delay from save to observed DOM over 20 Linux source edits was 31 ms for Vite, 31 ms for Turbopack and 157 ms for Webpack. The corresponding native medians were 31, 31 and 148.5 ms. Startup and generator latency are separate. See the [raw observations and test conditions](VALIDATION.md).

```sh
# From the repository root
npm install --prefix tests --no-package-lock
tests/run.sh
ISOLATE=1 tests/run.sh
BENCHMARK=1 SAMPLES=20 tests/run.sh
bazel build //:docs
```

Tests edit disposable copies. For contributions, add a small consumer or a regression test and run the affected examples. The [release checklist](docs/releasing.md) describes packaging, registry checks and versioning.
