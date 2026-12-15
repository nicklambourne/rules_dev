# rules_dev

[![Linux browser tests](https://github.com/nicklambourne/rules_dev/actions/workflows/conformance.yml/badge.svg)](https://github.com/nicklambourne/rules_dev/actions/workflows/conformance.yml)
[Releases](https://github.com/nicklambourne/rules_dev/releases) · [API and integration guide](docs/integration.md) · [Measurements](VALIDATION.md) · [Apache 2.0](LICENSE)

Run a persistent Vite, Next.js or custom development server from a Bazel target. Editing a component goes straight to the running server. Editing a schema asks Bazel to regenerate its outputs. A failing generator leaves the previous successful generation available.

Bazel determines the files in the application. The framework owns hot module replacement and decides when to preserve state. The dev server runs in a disposable, writable workspace, so framework caches and generated types stay out of the checkout.

## Try an example

Use Linux or macOS with Bash, Bazelisk available as `bazel`, Node 24, pnpm 11.21 and Python 3. The browser tests additionally need Chrome. The examples are independent Bazel workspaces. Stop each server with Ctrl-C.

```sh
git clone https://github.com/nicklambourne/rules_dev.git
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

Track the [Bazel Central Registry submission for 0.2.0](https://github.com/bazelbuild/bazel-central-registry/pull/12386). If your registry does not yet resolve it, copy the complete, integrity-pinned declaration from the [0.2.0 release](https://github.com/nicklambourne/rules_dev/releases/tag/v0.2.0). Once available from the registry only the dependency declaration is needed.

```starlark
bazel_dep(name = "rules_dev", version = "0.2.0")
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

Strict Vite checks are on by default. Strict Next and process checks are opt-in and require TypeScript plus a graph with module owners. A flat release rule provides application membership only. This tool runs trusted code with the developer's filesystem permissions. It is not an operating-system sandbox.

## Performance and verification

On the 0.2.0 release commit, the median delay from save to observed DOM over 20 Linux source edits was 31 ms for Vite, 31 ms for Turbopack and 157 ms for Webpack. The corresponding native medians were 31, 31 and 148.5 ms. Startup and generator latency are separate. See the [raw observations and test conditions](VALIDATION.md).

```sh
# From the repository root
npm install --prefix tests --no-package-lock
tests/run.sh
BENCHMARK=1 SAMPLES=20 tests/run.sh
bazel build //:docs
```

Tests edit disposable copies. For contributions, add a small consumer or a regression test and run the affected examples. The [release checklist](docs/releasing.md) describes packaging, registry checks and versioning.
