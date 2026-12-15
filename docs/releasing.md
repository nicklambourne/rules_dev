# Release checklist

1. Update the module version, all example dependencies and installation examples. Run `tests/run.sh` from a checkout with Chrome and the test dependencies installed. For timing changes run `BENCHMARK=1 SAMPLES=20 tests/run.sh` and record the sample conditions.
2. Verify a clean commit and passing CI. Build the API reference with `bazel build //:docs`. Package that exact commit and the three binary Starlark API descriptions. The example uses a new directory supplied in `OUT`.

```sh
version=0.2.0
name=rules_dev-$version
git archive --prefix="$name/" --output="$OUT/$name.tar.gz" HEAD
tar -chzf "$OUT/$name.docs.tar.gz" -C bazel-bin dev.binaryproto next.binaryproto vite.binaryproto
openssl dgst -sha256 -binary "$OUT/$name.tar.gz" | openssl base64 -A
```

3. Attach both archives to a GitHub release of that commit. Include a complete `archive_override` with the release asset URL, strip prefix and SHA-256 integrity in the release notes. Verify that an anonymous download matches the packaged bytes.
4. Follow the [BCR contribution guide](https://github.com/bazelbuild/bazel-central-registry/blob/main/docs/README.md). Add the version, metadata, archive integrity, API documentation URL and presubmit entry. Run the registry validator and test a clean copy of the process consumer against the local registry with Bazel 8 and 9. Use workspace-wide registry flags so the nested build and query see the same module.
5. Submit the BCR pull request. Confirm a clean consumer can resolve the version from the public registry before removing the installation fallback. Published versions are immutable.
