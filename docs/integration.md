# Integrating an application

## Choose the input contract

* Use a `js_library` or `ts_project` target when the build already describes first-party modules and dependencies. The aspect follows common `app`, `srcs`, `assets`, `deps`, `data` and `tools` edges. Set `root` to the workspace-relative app directory. All projected sources must be below it.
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

Export the root installation files to the member package. Include referenced patches, catalogs, package manifests and any required local packages. The launcher performs a frozen install in the projected workspace, using the pnpm on PATH. Choose a version compatible with your lockfile. Each launch gets fresh dependencies and framework output.

Stopping a dev server gives its worker group up to five seconds to exit. The supervisor renames the private workspace with a `.cleanup` suffix and starts a detached `rm` to delete it. The terminal returns before disk space is reclaimed. Interrupting that cleanup can leave this directory behind. One-shot checks and builds finish removing their workspaces before returning.

Set `PNPM_STORE_DIR` to reuse the package store and `TMPDIR` to choose scratch storage. A workspace with no installation inputs skips pnpm installation.

## Rule reference

Load `dev_server`, `dev_project`, `DevInfo`, `generator_inputs` and `watched_inputs` from `@rules_dev//dev:defs.bzl`. The [Vite](../vite/defs.bzl) and [Next](../next/defs.bzl) macros select adapters for `dev_server`.

| Attribute | Meaning |
| --- | --- |
| `app` | Required configured target providing DevInfo or a supported graph |
| `root` | Workspace-relative application directory, empty by default. A provider supplies its own root. |
| `install` | Additional workspace files for the frozen install |
| `data` | Extra tool inputs below root, including generated configuration |
| `strict` | Check declared imports. Defaults to true for Vite and false otherwise. |
| `isolate` | Require OS filesystem restrictions for installation and the worker. Defaults to false. |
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

### Preserve ownership

The `dev_graph` aspect follows the configured application edges through a `DevInfo` wrapper. Ownership is joined to the release projection by Bazel File identity. A generated file can move to a new logical path. A tree owner covers exactly the files contributed by that artifact, even when a tree is mounted at the root. Other files under the same directory retain their original owners.

A wrapper that simply projects library inputs needs no new owner. A custom rule with its own modules can return `DevOwnershipInfo` alongside `DevInfo`. Populate it from the release rule's existing attributes. The following fragment assumes a rule that owns an entry file and a generated directory and has one direct application dependency.

```starlark
DevOwnershipInfo(
    files = depset([ctx.file.entry, tree]),
    deps = [ctx.attr.app.label],
    npm = [],
)
```

For a complete example see [the custom probe](../examples/next/probe.bzl). It attaches `dev_graph` to its application attribute and reuses `DevGraphInfo.files` and `DevGraphInfo.inputs` to avoid repeating the source list. Declare directly imported package names in `npm` using existing production dependency information. For JS and TS libraries the aspect derives those names from direct `node_modules/` dependencies.

## Import boundaries

The graph records paths, direct library edges and direct npm labels for each module owner. In a graph with multiple targets, a library reachable only via another library remains a transitive dependency.

* Vite checks imports early in development resolution and rechecks the graph as virtual modules load. Production builds also check the final module graph, following virtual modules back to first-party files. HTML, tool configuration, file reads inside plugins and runtime-computed imports can fall outside these checks.
* Next and process targets can set `strict = True`. Include TypeScript in the projected installation. A persistent checker parses owned JS, JSX, TS and TSX modules before startup and before publishing edits. It checks import declarations, re-exports, literal dynamic imports and ordinary require calls. It rejects nonliteral calls. Node built-ins are allowed. Declare configuration modules with their owning library and include inherited configuration files in the graph. For aliases inherited from a base file in Next, use a TypeScript configuration. Next's Webpack integration can ignore inheritance in a JS configuration.
* TypeScript resolution uses the proposed files, including inherited aliases and explicitly mapped assets such as stylesheets. A type-only import may use a declared `@types` package. That declaration grants no runtime access. Node 24 checks resolved files from owned importers through a preload hook, including indirect calls made with `createRequire`.
* Next Webpack checks first-party resources after resolution, checks local JS and TS files registered by loaders before Webpack snapshots them and verifies final connections before optimization. Each synchronous graph walk uses one ownership snapshot. The next walk picks up any changed permissions. Framework-injected packages use source-level npm checks. On Next 16.4.6, the Turbopack adapter runs a loader on first-party JS and TS files. It runs after matching user loader rules and asks the bundler's resolver about literal runtime imports, so a bundler alias redirecting a legal import to an undeclared library fails the build. If resolution fails for a bare specifier, an installed Node package can still satisfy a declared dependency externalized by Next. Type-only imports have no runtime edge.
* A failed source check prints the importer and line, leaving the previous version active. Bundler errors surface during compilation. Save a valid edit to recover. Transforms that inline file contents or hide the original issuer can still bypass checks. See the [Next transform tests](../tests/transforms.sh) and [Vite virtual module test](../tests/vite-transform.sh) for covered cases.

### Flat applications

When a filegroup or `DevInfo` has no ownership nodes, strict mode requires the app's `package.json` in the declared install or source inputs. Include nested manifests if they define additional boundaries. Only declared manifests at or below the app root participate. No extra development manifest is needed.

Each authored file and each generated child belongs to its nearest package. Direct dependencies, development dependencies, peer dependencies and optional dependencies allow package imports. An edge to a different projected package requires its name in those dependencies. Duplicate names fail validation. Changing an installation manifest requires a restart.

For example, if the app depends on `ui` and only `ui` depends on `tokens`, an import from the app directly into `tokens` fails, even by relative path. See the [flat application test](../tests/flat.sh). Package permissions never fill gaps in a Bazel ownership graph.

### Single-package TypeScript projects

If the flat projection has one package, strict mode follows existing project `references` from the root `tsconfig.json` or `jsconfig.json`. Declare each referenced configuration and its inherited inputs in the projection. Include TypeScript in the frozen install, including for Vite when using references. The checker applies TypeScript's file lists, include patterns and exclusions to declared paths, including generated modules. An app project referencing a UI project can import that project's files. It needs a direct reference to import a third project used by the UI.

Overlapping file ownership and missing referenced configurations fail validation. Unclaimed files remain with the original package. Projects share that package's npm permissions. Without project references, separate manifests or configured Bazel owners, a single file list provides no internal dependency policy. Do not infer those permissions from imports themselves.

### Lock local imports

For a strict Next or process server, pass `--rules-dev-lock-imports` to freeze the local files each JS or TS source can import at startup. The launcher records resolved destinations after the normal ownership checks. Rewriting an alias to reach a new file or adding a new importer with local dependencies requires restarting `bazel run`. Removing and restoring an existing import works. An explicit type-only import grants no runtime access.

To catch changes already present when you start development, use an existing local Git revision as the baseline. Run these commands separately.

```sh
bazel run //:dev -- --rules-dev-lock-imports=HEAD
bazel run //:dev -- --rules-dev-lock-imports=HEAD --rules-dev-check
```

For a pull request, replace `HEAD` with a reviewed base commit available in the local clone. The supervisor reads Git blobs for declared source modules and configuration files in one batch. The validator uses the current Bazel paths, ownership and generated outputs. Both revisions must validate against that projection. A new file starts with no local imports. If you intentionally change dependency structure or remove targets, review the new graph before choosing a new baseline. A Git revision is required for locking a one-shot check or build.

The lock lasts across Bazel refreshes and worker restarts. Existing mistakes in the chosen baseline are still possible. For lasting boundaries, declare Bazel dependencies, packages or TypeScript references. npm permissions still come from the owner. The check covers source imports and resolutions seen by the Node, Webpack and Turbopack hooks. A plugin can still synthesize code or read another projected file directly. Worker isolation limits access outside the projection.

## Production checks

* `bazel run //:dev -- --rules-dev-check` performs the same preflight as a strict Next or process server and exits. It builds the generated inputs, installs dependencies and parses owned modules. It does not run a bundler or observe runtime-only imports.
* `bazel run //:dev -- --rules-dev-build --webpack` validates the projection and runs `pnpm run build --webpack` once. For other Next or process scripts omit the Webpack flag. Use this in CI to check a real build. The build runs in scratch and its outputs are discarded. An independent production rule still needs its own validation step.
* Vite resolves imports during bundling. Use `bazel run //:dev -- --build --outDir dist` to retain a portable bundle. In isolation use `--rules-dev-build` to check a temporary bundle. Exporting an arbitrary host output directory is disabled there.

## Worker isolation

Set `isolate = True` on the existing target or pass `--rules-dev-isolate` for one launch. The supervisor keeps the checkout and Bazel access. The frozen install, TypeScript checker and server run with a new home, temporary storage and a minimal environment. The Vite worker receives change notifications through a pipe. The server stays alive across edits. Before installation, the launcher tests direct reads, writes, symlink traversal, a child process and protection of runtime files. A failed probe or missing platform support stops launch.

* On Linux, `--rules-dev-isolate` requires Python 3 and `bwrap` with unprivileged user namespaces. The worker has a private process namespace, a writable projection and private home and read-only system libraries, tools and certificate paths. Test the host policy before relying on isolation in a container.
* In a dedicated Linux container with its own PID namespace and private procfs, pass `--rules-dev-landlock` to select filesystem restrictions without Bubblewrap. This requires Python 3 on x86-64 or arm64, [Landlock ABI 3](https://docs.kernel.org/userspace-api/landlock.html) or newer and permission to use the Landlock system calls. It does not create namespaces. Node requires access to process information and this mode allows reads of `/proc`. Keep unrelated workloads and secrets out of the container. Never rely on it to hide process arguments, environment data or file metadata. There is no automatic fallback from Bubblewrap.
* macOS applies a Seatbelt profile through the system sandbox library. This interface is private. If the entry point is unavailable, the launcher tries `/usr/bin/sandbox-exec`. Rejected profiles stop the launch. The host must enforce Seatbelt. Metadata queries and the host process namespace remain available.
* To supply a local service setting, export it in your shell and pass its name to the dev server, for example `bazel run //:dev -- --rules-dev-isolate --rules-dev-env=APP_DATABASE_URL`. Repeat the flag for more names. Use uppercase application variable names. Missing values and reserved runtime names fail before installation. Values are inherited only by the selected dev command and its descendants, including application plugins. The installer and import validator do not receive the selected application variables in their worker environments. Never put values on the command line. Use development credentials only and heed the procfs limitations above.
* Isolated installs use `pnpm install --frozen-lockfile --ignore-scripts`. Dependencies that require lifecycle scripts to generate native binaries or other inputs must supply those artifacts separately. The selected application command, compiler and plugins still execute project code.
* All backends retain networking for dependency installation, browser traffic and application services. The worker receives `LANG`, `TERM` and `NEXT_TELEMETRY_DISABLED` when present, plus launcher-generated paths and import settings. It has no checkout environment, user pnpm store or developer home. Expect a cold install. Use a directly installed Node 24 and pnpm rather than a version manager that needs files under your home directory.
* This is a guard against accidental undeclared file access in trusted projects. Bazel, repository setup and the supervisor remain trusted on the host. The supervisor sends proposed source bytes to the checker over a pipe and never loads project TypeScript. The worker can write its projection. System runtime directories are visible. This mode does not contain hostile repositories or provide network isolation.

## Generated data and watching

The launcher asks Bazel for build files to watch, then uses the configured manifest to decide membership. It watches parent directories so atomic editor saves continue to work. It debounces generator edits and skips superseded builds. A failed build keeps the active generation. Strict Next and process targets also revalidate projected JSON changes because compiler settings can affect import resolution.

Output updates require Python 3 and a local filesystem supporting directory exchange on Linux or macOS. Existing logical links point into the active generation. Separate reads can straddle an exchange. Adding and removing links and framework rendering happen separately. This is not a transactional guarantee across browser requests.

For workers that use independent reads and cannot use the helper below, pass `--rules-dev-restart-on-generation`. Once changed generated outputs are staged and validated, the supervisor stops the worker process group, publishes the files and starts a new worker in the same projection. Failed generators, identical outputs and ordinary source saves leave the worker running. No second install is needed. Keep child processes in the worker process group. Expect a brief outage and possibly a browser reload on generation changes. Separate HTTP requests can still reach different generations.

In this mode the worker receives a private `RULES_DEV_STATE_DIR` that survives replacement. A cooperating server can checkpoint selected state there and restore it at startup. Save as changes happen if a package manager sits between the supervisor and the worker. The [process regression test](../tests/restart.mjs) shows a directly launched worker saving a counter on SIGTERM. The supervisor removes the directory when the session ends. It does not migrate the JavaScript heap, browser state or network connections. For uninterrupted React state use the default hot reload mode.

Strict Next targets and Webpack targets with generated inputs wrap the projected Next config in scratch. Use JavaScript or TypeScript that Node 24 can load with type stripping. Isolated Webpack runs use a memory cache to avoid disk snapshot probes outside the projection. On Webpack, generated-file changes keep an aggregation window of at least 80 ms. Recognised Watchpack implementations use the app's normal timing for source edits. Other implementations keep the conservative delay. The adapter also preserves stable generated module paths on Linux. Restart after changing the Next config.

### Read a consistent set of generated files

For a Node process that needs several generated values together, expose `@rules_dev//runtime:snapshot.mjs` as an owned module in your projection. The [example rule](../examples/next/probe.bzl) gives the helper the logical name `read-generated.mjs`. The [consumer](../examples/next/probe.mjs) runs from the app root.

```js
import { readGenerated } from './read-generated.mjs'

const [left, right] = readGenerated(['app/left.js', 'app/right.js'], 'utf8')
```

The helper takes app-relative paths to generated files. It returns buffers by default. It holds the active directory open, reads all requested files and confirms that the directory identity still matches. It retries the whole group when an exchange occurs and throws after 16 consecutive races. A missing file in a stable generation fails immediately. Treat generated files as immutable. This guarantee applies to one call. Ordinary independent reads, framework module loading and browser rendering remain separate operations.

## Diagnosis

1. Inspect the application inputs with `bazel build //:dev --output_groups=dev_inputs` and read the resulting development manifest. Check the root, owner, install inputs, generator watch paths and destinations.
2. For missing dependencies, check the selected pnpm version, workspace membership and local patch files. Correct stale lockfiles in the source repository. The launcher does not update them.
3. For inconsistent membership, put configuration shared by run, build and query in the repository's Bazel configuration. A one-off command-line override is not automatically inherited. Set `RULES_DEV_BAZEL` to a wrapper when needed. Keep generated outputs locally available.
4. Restart after changing installation inputs or flags, switching branches, or changing files outside watched directories. Remote dependency changes alone cannot trigger local filesystem events. Graph changes can reset framework state.
