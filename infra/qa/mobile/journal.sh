#!/bin/sh
# From the project root on macOS, as an unprivileged user.
set -eu
work=$(mktemp -d)
trap 'chmod -R u+w "$work" && rm -r "$work"' EXIT
mkdir "$work/React"
cat >"$work/React/RCTBridgeModule.h" <<'BRIDGE'
@protocol RCTBridgeModule
@end
typedef void(^RCTPromiseResolveBlock)(id);
typedef void(^RCTPromiseRejectBlock)(NSString*,NSString*,NSError*);
#define RCT_REMAP_METHOD(name,...) - (void)__VA_ARGS__
#define RCT_EXPORT_MODULE(name)
BRIDGE
cat >"$work/React/RCTReloadCommand.h" <<'RELOAD'
void RCTTriggerReloadCommandListeners(NSString *reason);
RELOAD
cat >"$work/Info.plist" <<'PLIST'
<plist version="1.0"><dict>
  <key>CFBundleShortVersionString</key><string>1.0.0</string>
</dict></plist>
PLIST
xcrun clang -fobjc-arc -fblocks -Wno-incompatible-pointer-types -framework Foundation \
  -Wl,-sectcreate,__TEXT,__info_plist,"$work/Info.plist" \
  -framework Security -I"$work" -Isdk/ios infra/qa/mobile/journal.m sdk/ios/NowPushAssembly.m \
  sdk/ios/NowPushPatch.m -lbz2 \
  -o "$work/journal"
QA_ROOT="$work" "$work/journal"
if [ -n "${PATCH_FIXTURES:-}" ]; then
  set --
  if [ -n "${PATCH_REFERENCE:-}" ]; then
    node infra/qa/mobile/patch-control.mjs "$work"
    xcrun clang++ -O2 -std=c++17 -c "$work/HotUpdaterPatch.cpp" -o "$work/reference.o"
    set -- -I"$work" -DPATCH_REFERENCE "$work/reference.o" -lc++
  fi
  xcrun clang -O2 -fobjc-arc -Wno-incompatible-pointer-types -framework Foundation \
    -Isdk/ios infra/qa/mobile/patch.m sdk/ios/NowPushAssembly.m sdk/ios/NowPushPatch.m \
    "$@" -lbz2 -o "$work/patch"
  "$work/patch" "$PATCH_FIXTURES" "$work"
fi
