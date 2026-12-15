# A custom release rule and a plain Node process

The [release rule](site.bzl) combines an authored body with a generated heading. It exports the same inputs through `DevInfo`. The [dev target](BUILD.bazel) maps the generated file to `header.html` for a [small HTTP server](server.mjs). No package installation or framework is involved.

This example uses a plain `bazel_dep` to test registry resolution. Before the version reaches your registry, use the complete override from the [release](https://github.com/nicklambourne/rules_dev/releases/tag/v0.2.0) or add the following to the [example module](MODULE.bazel) when running from this checkout.

```starlark
local_path_override(module_name = "rules_dev", path = "../..")
```

```sh
bazel test //:contract_test
bazel run //:dev -- --check
bazel run //:dev -- 8080
```

Visit [localhost:8080](http://localhost:8080). Edit [the body](body.html), then refresh the browser. Change [the title](title.txt), wait for the update in the terminal and refresh again. The body is mirrored directly. The title triggers generation. This plain server demonstrates file projection and has no browser HMR client.
