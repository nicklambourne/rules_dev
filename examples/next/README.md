# Next.js with strict dependencies

Use Node 24, pnpm 11.21, Python 3 and Bazelisk. Run one command at a time from this directory.

```sh
bazel run //:dev -- --port 3214
bazel run //:dev -- --webpack --port 3216
```

Open [Turbopack](http://localhost:3214) or [Webpack](http://localhost:3216). Click the counter. Edit [the page](app/page.jsx) and then [the schema](schema). Both generated values should update together. A schema value of `fail` simulates a broken generator. Edit the page during the failure, then restore `gen000`.

The [configured graph](BUILD.bazel) gives the page direct access to the label module. The [TypeScript configuration](tsconfig.json) inherits the alias mapping in [paths.json](paths.json). The label module owns the edge to the theme library. Add `import '@ui/theme'` directly to the page to trigger a terminal diagnostic. The server retains the previous page. Remove the import and change the label to verify recovery.

```sh
bazel run //:probe
```

The [custom probe rule](probe.bzl) uses the application's configured dependency graph and adds an entry point and a generated directory. The probe imports a module from the relocated tree. It also verifies that Node refuses indirect access to a transitive module and an undeclared npm package. It briefly creates and removes a new JSX file to check glob discovery. It refuses to overwrite an existing file. Run it in a disposable checkout. The repository test suite makes its own copies.


The [probe](probe.mjs) reads both generated files with [readGenerated](../../docs/integration.md#read-a-consistent-set-of-generated-files). It retries the pair if Bazel publishes a new generation during those reads.

## Check bundler aliases

Temporarily add `turbopack: { resolveAlias: { '@ui/label': './theme.js' } }` to the exported config in [next.config.ts](next.config.ts). Run `bazel run //:dev -- --rules-dev-build`. The source import is allowed, but the loader rejects its resolved destination. Restore the config before continuing. The [test suite](../../tests/run.sh) also exercises a Webpack plugin redirect.

## Try the session controls

Run these separately.

```sh
bazel run //:dev -- --rules-dev-lock-imports --port 3214
bazel run //:dev -- --rules-dev-restart-on-generation --port 3214
```

With the import lock, append `import './layout'` to [the page](app/page.jsx). Both files belong to the same target. The terminal reports a new local import and the previous page stays live. In a Git checkout, stop the server and run `bazel run //:dev -- --rules-dev-lock-imports=HEAD --rules-dev-check` with that edit still present. It should fail even on a fresh launch. Undo the import and repeat the check before continuing.

With worker restarts enabled, edit the page and check the counter. Set [the schema](schema) to `fail` and verify the old values are still served. Change it to `gen001` and reload once the worker restarts. Both values should be `gen001`. Restore `gen000` when done.

## Production and isolation

```sh
bazel run //:dev -- --rules-dev-check
bazel run //:dev -- --rules-dev-build --webpack
bazel run //:dev -- --rules-dev-isolate --port 3214
```

The first command checks imports before startup. The second runs the production build and discards the temporary output. The third keeps the server running with restricted filesystem access. See [worker requirements](../../docs/integration.md#worker-isolation). The glob probe deliberately edits the checkout from its process, so run that probe in portable mode.
