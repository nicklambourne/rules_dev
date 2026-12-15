# Validation

The browser suite checks state retention, two generated modules, a deliberately partial generator failure, recovery and mixed DOM values. The Vite case edits direct and transitive libraries, rejects undeclared imports and runs both positive and negative production bundles. The process probe adds and removes a file matched by a glob. Browser timings include Playwright polling and React scheduling. Cold installs and compiler caches can dominate the first launch.

## 0.2.0 release

[Linux conformance](https://github.com/nicklambourne/rules_dev/actions/runs/49550907760) and the [paired benchmark](https://github.com/nicklambourne/rules_dev/actions/runs/49550907380) passed on the [release commit](https://github.com/nicklambourne/rules_dev/tree/v0.2.0). The [raw observations](tests/linux-0.2.0.jsonl) include 20 source saves for each case, including the first edit. The generated column includes three successful edits and recovery from an intentional failure.

| Median time to observed DOM | Native source | rules_dev source | rules_dev generation |
| --- | ---: | ---: | ---: |
| Vite | 31 ms | 31 ms | 390 ms |
| Next.js Turbopack | 31 ms | 31 ms | 321 ms |
| Next.js Webpack | 148.5 ms | 157 ms | 480.5 ms |

Webpack showed an 8.5 ms median gap in this run. The candidate run below had equal Webpack medians. These are individual paired runs and include framework scheduling. Use the benchmark on your own workload before predicting latency.

The [custom process example](examples/process) also ran as a clean consumer on macOS arm64 with Bazel 8.5.0 and 9.3.3. It resolved the release archive through the [staged registry entry](https://github.com/bazelbuild/bazel-central-registry/pull/12386). The contract test passed and the launcher returned byte-identical HTML to the release action on both versions.

## 0.2 release candidate

The [paired Linux run](https://github.com/nicklambourne/rules_dev/actions/runs/49549151082) exercised strict Next and Vite targets. The [raw measurements](tests/linux-0.2-sample.jsonl) include the first edit. All six cases used the same hosted Linux runner, with identical spacing between measured saves. Each source median covers 20 edits. Generation covers three successful edits plus recovery from a deliberate failure.

| Median time to observed DOM | Native source | rules_dev source | rules_dev generation |
| --- | ---: | ---: | ---: |
| Vite | 32 ms | 31.5 ms | 339.5 ms |
| Next.js Turbopack | 31 ms | 31 ms | 290.5 ms |
| Next.js Webpack | 115 ms | 115 ms | 365 ms |

Matching medians in this sample do not imply identical distributions. The first Webpack edit took 1,172 ms through rules_dev and 620 ms in the native case. The new watcher retains the longer delay for generated changes and avoids adding it to ordinary source edits on supported Webpack versions. Compare each row within a single run. The 0.1 sample below used a different host.

The Next tests reject transitive file access, undeclared packages, nonexistent imports and computed module names. Corrections must reach the page with the original counter value. The process probe also has a startup rejection test. The separate custom-rule example compares the bytes served from the generated projection with the release action output.

## Independent consumers tested with 0.1

These were disposable checkouts. No upstream changes were submitted.

* [Bazel React example at c511c5d](https://github.com/bazelbuild/examples/tree/c511c5d8659148c4d6ef715f24864c90cc25a6ab/frontend/react). Used Bazel 9.3.3, pnpm 8.15.9 and Vite 5.4.21. The checked-in lock still specified Vite 3.2.11. Refreshed it once with the React filter and kept the frozen install during development. Used the existing src_typings target instead of the emitted JS target in the runtime dependency list, pointed the HTML entry to the TSX source and projected the existing Vite and TypeScript configuration. Strict checks were off for this aggregate graph.
* [Aspect Next.js example at 546b4dd](https://github.com/aspect-build/rules_js/tree/546b4dd6b2454c23382d7d8265e4991a3ae9382f/examples/nextjs). Used Bazel 8.5.0, pnpm 10.20.0, Next 15.2.6 and the existing lib target, with the JS and PostCSS configuration. The standalone build generates a config that deliberately rejects development mode. Omitted that target and used the framework defaults.

Both needed explicit exports for workspace install files. Each rendered in Chromium on Linux, reflected an edit and preserved a sentinel on the original window. These checks establish source refresh for those versions and layouts. They do not establish strict ownership or generated-input behaviour in those upstream repositories.

## 0.1 Linux sample

One Linux x86-64 run with Node 24.18.1, pnpm 11.21.0, Bazel 9.3.3 and Playwright 1.63.0 driving Chromium in a companion container. The [raw observations](tests/linux-sample.jsonl) record elapsed milliseconds. The fixtures used Vite 8.4.2, Next.js 16.4.6 and React 19.3.1. Two independent workspaces consumed the module via local overrides.

| Median save to observed DOM | Native source | rules_dev source | rules_dev generation |
| --- | ---: | ---: | ---: |
| Vite | 31 ms | 30 ms | 228 ms |
| Next.js Turbopack | 31 ms | 31 ms | 157 ms |
| Next.js Webpack | 98 ms | 180 ms | 281.5 ms |

Each source column uses 20 atomic saves. The driver waited 250 ms before each measured save because native Vite missed a closely spaced replacement in an earlier run. Each generation column uses three successful schema changes and recovery from an intentional failure. Native runs used precomputed outputs. The Webpack projection with generated inputs groups notifications for 80 ms, including ordinary source updates. This is a measurable cost.

These measurements compare the same small components in one environment. One millisecond is below the useful resolution of this browser test. Launch, dependency installation, larger applications, filesystem load and other bundler versions can change the results. The browser suite checks the DOM and state rather than claiming a guarantee that every client always observes a complete generation.
