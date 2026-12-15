# Vite and React

From this directory, use Node 24, pnpm 11.21, Python 3 and Bazelisk. The [module](MODULE.bazel) resolves the rules from this checkout.

```sh
bazel run //:dev -- --port 5193
```

Open [localhost:5193](http://localhost:5193) and click the button. Edit [the component](web/App.tsx), its [direct library](lib/shared.ts) and the [transitive JS library](core/base.js). All three edits should update the text while keeping the count.

The [web target](web/BUILD.bazel) depends directly on the library and [generated API](api/BUILD.bazel). The library depends on the core target. Importing the core module directly from the web component violates the graph. To see the diagnostic, add `import '../core/base.js'` to the component, then remove it. Try an undeclared npm import as well.

Change [the schema](api/schema) to a new short word. Bazel should rebuild just the two API outputs. The word `fail` deliberately fails generation between writes. Return it to `gen000` to recover.

```sh
bazel run //:dev -- --build --outDir dist
```

The production bundle uses the same import checks. The output directory is relative to the caller. No workspace installation step is needed.
