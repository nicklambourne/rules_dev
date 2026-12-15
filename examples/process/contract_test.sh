#!/usr/bin/env bash
set -euo pipefail
cd "$TEST_SRCDIR/$TEST_WORKSPACE"
grep -F '"header.html":' dev.dev.json
grep -F '"sources":["body.html","server.mjs"]' dev.dev.json
grep -F '"title.txt"' dev.dev.json
cat generated.html body.html | cmp - release.html
