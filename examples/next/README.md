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

The process probe uses the same libraries. It briefly creates and removes a new JSX file to check glob discovery. It refuses to overwrite an existing file. Run it in a disposable checkout. The repository test suite makes its own copies.
