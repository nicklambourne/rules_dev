# Validation

The browser suite checks state retention, two generated modules, a deliberately partial generator failure, recovery and mixed DOM values. The Vite case edits direct and transitive libraries, rejects undeclared imports and runs both positive and negative production bundles. The process probe adds and removes a file matched by a glob. Browser timings include Playwright polling and React scheduling. Cold installs and compiler caches can dominate the first launch.

## Independent consumers

These were disposable checkouts. No upstream changes were submitted.

* [Bazel React example at c511c5d](https://github.com/bazelbuild/examples/tree/c511c5d8659148c4d6ef715f24864c90cc25a6ab/frontend/react). Used Bazel 9.3.3, pnpm 8.15.9 and Vite 5.4.21. The checked-in lock still specified Vite 3.2.11. Refreshed it once with the React filter and kept the frozen install during development. Used the existing src_typings target instead of the emitted JS target in the runtime dependency list, pointed the HTML entry to the TSX source and projected the existing Vite and TypeScript configuration. Strict checks were off for this aggregate graph.
* [Aspect Next.js example at 546b4dd](https://github.com/aspect-build/rules_js/tree/546b4dd6b2454c23382d7d8265e4991a3ae9382f/examples/nextjs). Used Bazel 8.5.0, pnpm 10.20.0, Next 15.2.6 and the existing lib target, with the JS and PostCSS configuration. The standalone build generates a config that deliberately rejects development mode. Omitted that target and used the framework defaults.

Both needed explicit exports for workspace install files. Each rendered in Chromium on Linux, reflected an edit and preserved a sentinel on the original window. These checks establish source refresh for those versions and layouts. They do not establish strict ownership or generated-input behaviour in those upstream repositories.
