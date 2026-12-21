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
xcrun clang -fobjc-arc -fblocks -Wno-incompatible-pointer-types -framework Foundation \
  -framework Security -I"$work" -Isdk/ios infra/qa/mobile/journal.m sdk/ios/NowPushAssembly.m \
  -o "$work/journal"
QA_ROOT="$work" "$work/journal"
