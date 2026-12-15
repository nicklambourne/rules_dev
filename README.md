# rules_dev

Run a persistent frontend dev server from a Bazel target. Edit a React component and the framework handles refresh immediately. Edit a schema and Bazel rebuilds the declared outputs while the server continues to serve the last successful generation.

This is an experimental Bzlmod module for pnpm projects on Linux and macOS. It includes adapters for Vite and Next.js, plus a process launcher for other tools. Bazel analyses the inputs. Node runs the server in a disposable, writable copy of those inputs. No workspace install or second list of application sources is required.

## Try it

Use Bazelisk on PATH as `bazel`, Node 24, pnpm 11.21, Bash and Python 3. The examples pin Bazel 9.3.3. Each example is a separate consumer workspace.

```sh
git clone https://github.com/nicklambourne/rules_dev.git
cd rules_dev/examples/vite
bazel run //:dev -- --port 5193
```

Click the counter. Edit the button label in `web/App.tsx`, then change `api/schema` to another short word. Both generated values should update together and the counter should keep its value. Write `fail` to simulate a generator that fails after its first write. Save a valid word to recover.

```sh
cd ../next
bazel run //:dev -- --port 3214
# Or explicitly select Webpack
bazel run //:dev -- --webpack --port 3216
```

## Add to a repository

Use the archive and integrity stanza on the [release page](https://github.com/nicklambourne/rules_dev/releases). For a local checkout add the following to your root module.

```starlark
bazel_dep(name = "rules_dev", version = "0.1.0")
local_path_override(module_name = "rules_dev", path = "../rules_dev")
```

For an existing JS or TS target, reference its configured source graph. The example below assumes a Vite workspace at the repository root. Files needed by the tool itself go in `data`. The install list includes the lockfile, root and member package manifests, workspace definition and any local patches needed by the frozen install.

```starlark
load("@rules_dev//vite:defs.bzl", "vite_dev")

vite_dev(
    name = "dev",
    app = "//web",
    data = ["vite.config.mjs"],
    install = ["package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml"],
)
```

For a shared release rule, return [DevInfo](dev/defs.bzl) alongside its existing providers. This gives the most accurate projection because the rule already knows which inputs it stages and where generated files belong. Attach the exported `generator_inputs` aspect to the rule's source attribute. In the implementation, using the already computed release inputs, return a provider like this one.

```starlark
load("@rules_dev//dev:defs.bzl", "DevInfo", "generator_inputs", "watched_inputs")

# srcs = attr.label_list(allow_files = True, aspects = [generator_inputs])
DevInfo(
    root = ctx.label.package,
    sources = depset(authored_files),
    outputs = {"": generated_tree} if generated_tree else {},
    watch = watched_inputs(ctx.attr.srcs),
    install = depset(workspace_files + [ctx.file.package_json]),
)
```

`root` is relative to the workspace. Each source is a Bazel File below that root. Each output maps a safe app-relative destination to a generated File or directory artifact. An empty destination mounts the contents of a directory at the app root. Install files keep their workspace paths. Watch inputs are execroot-relative paths. The rule must expose the provider without requiring its release outputs to be built.

```starlark
load("@rules_dev//next:defs.bzl", "next_dev")

next_dev(name = "dev", app = ":app")
```

Next runs the member's existing dev script and forwards arguments. If you cannot modify a release rule, pass its existing source expression to `dev_project` as in the [Next example](examples/next/BUILD.bazel). The same example uses `dev_server` with an explicit command for a process that reads generated data. For a member target without DevInfo, set `root` to its workspace-relative directory.

## Behaviour and limits

| Change | What happens |
| --- | --- |
| Declared source content | Copy only changed bytes into the writable tree. Vite receives invalidations and Next uses its own watcher. |
| Generator input | Run a coalesced Bazel build of the dev target's `dev_inputs` output group. Use the build event stream to locate the new manifest. |
| BUILD, loaded Starlark or file membership | Refresh the configured projection and watches. Vite may reload the page. |
| Failed generation | Retain the previous outputs and report the error. Saving an input retries. |
| Install inputs, tool configuration, flags or branch | Restart the command. |

The runtime queries build files for invalidation. The configured provider or aspect determines membership. Use repository defaults for configuration flags or set `RULES_DEV_BAZEL` to a wrapper that supplies the same configuration on refresh. Bazel outputs must be available locally. A host-specific Bash setup file can be supplied as `setup`. Use `TMPDIR` for scratch space and `PNPM_STORE_DIR` for the package store.

* **Boundaries.** Only projected app files and install inputs are staged. Next and the process launcher enforce membership at the app level. Arbitrary code still has the user's filesystem access. This is a development tool for trusted projects.
* **Vite.** Direct import checks default on for owned JS/TS modules. The plugin checks resolved first-party files and direct npm package names against declared dependencies. Use `strict = False` for graphs without usable ownership. HTML, virtual modules, tool configuration, computed imports and custom plugin resolution are outside the full guarantee. Run `bazel run //:dev -- --build --outDir dist` for a Vite production build with the same checks. That command writes to the caller's directory and is not a cacheable release action.
* **Generated data.** Python calls the OS directory exchange primitive on Linux or macOS. Use a local filesystem supporting it. Existing links point into the active generation. Separate reads can straddle a change, and adding or removing links and framework rendering are separate operations. Webpack with generated files and explicit `--webpack` wraps a JavaScript Next config in scratch and groups notifications for at least 80 ms.
* **Discovery.** The JS aspect follows common source, asset, data, tool and dependency attributes. Macros that produce both transpiled files and a source target may need the source target selected explicitly. For custom attributes, path mappings or more complex generators use DevInfo. Root-level empty directories, ignored directories, remote changes without local filesystem events and arbitrary external layouts may require a restart.
* **Startup.** Each invocation performs a fresh frozen installation if install inputs are provided. Use the pnpm version matching your lockfile. The shared store amortises downloads. The dev environment does not reproduce every release linker layout or toolchain.

## Verification

Install Chrome and run the following from the repository root. Tests edit disposable copies. The benchmark adds matching native servers with precomputed generated inputs. It measures source saves through DOM observation in a running browser, separately from launch and generation.

```sh
npm install --prefix tests
tests/run.sh
BENCHMARK=1 SAMPLES=20 tests/run.sh
```

See [validation notes](VALIDATION.md) for adoption details and test scope. Contributions should include a small consumer and a failing test. Licensed under [Apache 2.0](LICENSE).
