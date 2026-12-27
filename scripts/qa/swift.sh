#!/usr/bin/env bash
set -euo pipefail

# PR, 로컬 아카이브, 배포가 같은 소스를 검사하고 실행 파일을 공유하지 않도록 한다.
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
work="$(mktemp -d "${TMPDIR:-/tmp}/daylo-swift.XXXXXX")"
trap 'rm -rf "$work"' EXIT
swiftc -module-cache-path "$work/modules" \
  "$root/apps/mobile/targets/daylo-share/_shared/DayloCaptureStore.swift" \
  "$root/apps/mobile/tests/DayloCaptureStoreTest.swift" \
  -o "$work/capture-test"
"$work/capture-test"
