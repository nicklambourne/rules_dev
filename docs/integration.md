# Integrating an application

## Choose the input contract

* Use a `js_library` or `ts_project` target when the build already describes first-party modules and dependencies. The aspect follows common `srcs`, `assets`, `deps`, `data` and `tools` edges. Set `root` to the workspace-relative app directory. All projected sources must be below it.
* Use [DevInfo](../dev/defs.bzl) when your rule stages a release tree or maps outputs from other packages. Derive the provider from the same inputs as the release action. The runnable target requests the manifest and generated files without building the release artifact. See the [working Starlark example](../examples/process/site.bzl).
* For a macro with a shared source expression, use `dev_project`. Pass the same source list to the release rule and the projection. This supports filegroups and generated files below the app root.

```starlark
load("@rules_dev//dev:defs.bzl", "dev_project")
load("@rules_dev//next:defs.bzl", "next_dev")

# In a member package, reuse the release rule's APP_SRCS variable.
dev_project(
    name = "inputs",
    root = package_name(),
    srcs = APP_SRCS,
    install = [
        "package.json",
        "//:package.json",
        "//:pnpm-lock.yaml",
        "//:pnpm-workspace.yaml",
    ],
)
next_dev(name = "dev", app = ":inputs")
```

Export the root installation files to the member package. Include referenced patches, catalogs, package manifests and any required local packages. The launcher performs a frozen install in the projected workspace, using the pnpm on PATH. Choose a version compatible with your lockfile. Each launch gets fresh dependencies and framework output. Set `PNPM_STORE_DIR` to reuse the package store and `TMPDIR` to choose scratch storage. A workspace with no installation inputs skips pnpm installation.

## Rule reference

Load `dev_server`, `dev_project`, `DevInfo`, `generator_inputs` and `watched_inputs` from `@rules_dev//dev:defs.bzl`. The [Vite](../vite/defs.bzl) and [Next](../next/defs.bzl) macros select adapters for `dev_server`.

| Attribute | Meaning |
| --- | --- |
| `app` | Required configured target providing DevInfo or a supported graph |
| `root` | Workspace-relative application directory, empty by default. A provider supplies its own root. |
| `install` | Additional workspace files for the frozen install |
| `data` | Extra tool inputs below root, including generated configuration |
| `strict` | Check declared imports. Defaults to true for Vite and false otherwise. |
| `command` | Process or Next executable followed by fixed arguments, defaulting to `["pnpm", "run", "dev"]` |
| `setup` | Optional trusted Bash file sourced before Node starts |
| `adapter` | `process`, `next` or `vite`. The macros set this explicitly. |

Process and Next targets forward arguments after `--`. Vite uses the installed package's programmatic API and accepts `--host HOST`, `--port PORT` or `--build --outDir DIR`. The latter writes an ordinary Vite bundle relative to the caller's directory. It does not produce a cacheable Bazel action. Existing destination contents are retained.

## Custom release rules

| DevInfo field | Value |
| --- | --- |
| `root` | Workspace-relative app directory |
| `sources` | Depset of authored Bazel Files below root |
| `outputs` | Dictionary mapping safe app-relative destinations to generated Files or directory artifacts. An empty destination mounts a tree at root. |
| `watch` | Depset of execroot-relative source paths that feed generators |
| `install` | Depset of workspace source Files for dependency installation |

Attach `generator_inputs` to the rule attributes selecting generated outputs. Supply their targets to `watched_inputs`. For nonstandard generators, ensure every authoring input and tool needed for invalidation is represented. Declare generated modules and tree artifacts as outputs, never by scanning the convenience symlinks in the checkout. Avoid collisions with authored inputs, package manifests, `.rules-dev`, `node_modules` and framework output.

## Import boundaries

The graph records paths, direct library edges and direct npm labels for each module owner. In a graph with multiple targets, a library reachable only via another library remains a transitive dependency.

* Vite checks imports during resolution, including the Vite production build. Files with no owner, HTML, tool configuration, virtual IDs, custom resolvers and runtime-computed imports do not carry the same guarantee.
* Next and process targets can set `strict = True`. Include TypeScript in the projected installation. The launcher parses owned JS, JSX, TS and TSX modules before startup and before publishing edits. It checks import declarations, re-exports, literal dynamic imports and ordinary require calls. It rejects nonliteral calls. Node built-ins are allowed. Declare configuration modules with their owning library and include inherited configuration files in the graph. For aliases inherited from a base file in Next, use a TypeScript configuration. Next's Webpack integration can ignore inheritance in a JS configuration.
* TypeScript resolution uses the projected paths, including inherited aliases. Custom bundler aliases, loaders, framework-generated code, indirect require calls and arbitrary filesystem reads are outside these checks. A blocked edit logs the importing target and line. Save a valid edit to recover.
* A flat filegroup or DevInfo projection cannot supply direct import ownership. Keep strict mode off for those projections. Prefer the original source target when a macro also emits a compiled JS target that shadows TS sources.

## Generated data and watching

The launcher asks Bazel for build files to watch, then uses the configured manifest to decide membership. It watches parent directories so atomic editor saves continue to work. It debounces generator edits and skips superseded builds. A failed build keeps the active generation. Strict Next and process targets also revalidate projected JSON changes because compiler settings can affect import resolution.

Output updates require Python 3 and a local filesystem supporting directory exchange on Linux or macOS. Existing logical links point into the active generation. Separate reads can straddle an exchange. Adding and removing links and framework rendering happen separately. This is not a transactional guarantee across browser requests.

Explicit `--webpack` with generated inputs wraps the projected Next config in scratch. Generated-file changes keep an aggregation window of at least 80 ms. Recognised Watchpack implementations use the app's normal timing for source edits. Other implementations keep the conservative delay. The adapter also preserves stable generated module paths on Linux. JavaScript and TypeScript configurations are supported. Restart after changing the Next config.

## Diagnosis

1. Inspect the application inputs with `bazel build //:dev --output_groups=dev_inputs` and read the resulting development manifest. Check the root, owner, install inputs, generator watch paths and destinations.
2. For missing dependencies, check the selected pnpm version, workspace membership and local patch files. Correct stale lockfiles in the source repository. The launcher does not update them.
3. For inconsistent membership, put configuration shared by run, build and query in the repository's Bazel configuration. A one-off command-line override is not automatically inherited. Set `RULES_DEV_BAZEL` to a wrapper when needed. Keep generated outputs locally available.
4. Restart after changing installation inputs or flags, switching branches, or changing files outside watched directories. Remote dependency changes alone cannot trigger local filesystem events. Graph changes can reset framework state.
