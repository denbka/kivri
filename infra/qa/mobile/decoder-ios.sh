#!/usr/bin/env bash
# Use only with a fresh, disposable iOS simulator and a locally verified npm archive.
set -euo pipefail
: "${PATCH_REFERENCE:?path to @hot-updater/react-native-1.2.10.tgz}"
: "${PATCH_FIXTURES:?path to patch-bench.mjs output}"
: "${PATCH_SIMULATOR:?UUID of a disposable arm64 iOS simulator}"
[[ "$PATCH_SIMULATOR" =~ ^[0-9A-Fa-f-]{36}$ ]]
[[ "$PATCH_FIXTURES" = /* && -f "$PATCH_FIXTURES/ios/color.base" ]]
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
node infra/qa/mobile/patch-control.mjs "$work"
tool=(xcrun --sdk iphonesimulator)
flags=(-target arm64-apple-ios16.0-simulator -O2)
"${tool[@]}" clang++ "${flags[@]}" -std=c++17 -c "$work/HotUpdaterPatch.cpp" -o "$work/reference.o"
"${tool[@]}" clang "${flags[@]}" -fobjc-arc -Wno-incompatible-pointer-types -framework Foundation \
  -Isdk/ios infra/qa/mobile/patch.m sdk/ios/NowPushAssembly.m sdk/ios/NowPushPatch.m \
  -I"$work" -DPATCH_REFERENCE "$work/reference.o" -lc++ -lbz2 -o "$work/patch"
for series in 1 2 3; do
  mkdir "$work/$series"
  xcrun simctl spawn "$PATCH_SIMULATOR" "$work/patch" "$PATCH_FIXTURES" "$work/$series" \
    | awk -v run="$series" -F, '$1=="ios" {print run "," $0; count++} END {exit (count!=360)}'
done
