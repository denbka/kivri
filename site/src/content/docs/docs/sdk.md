---
title: React Native SDK
description: Install the native loader, confirm a working launch and choose when to download updates.
---

## First bundle from Console

Use Node 24, CocoaPods and the Android tools in a checkout with the matching Console, server, CLI and SDK. Use a disposable simulator and emulator. For one platform append `-- ios` or `-- android` to the last command.

```sh
npm ci --ignore-scripts
npm ci --ignore-scripts --prefix sdk
npm ci --ignore-scripts --prefix example
npm run demo:project
```

Open the printed Console URL and use the key from the indicated file. Create **Timer** with iOS and Android. In a second terminal go to **Release project**. The temporary CLI is signed in. Run **Plan**, then **Connect the SDK** from the overview. Keep the startup option selected.

In the demo terminal, type `build`. Use one running, clean iOS simulator and one Android emulator. With multiple targets, set `KIVRI_IOS_SIMULATOR` to a booted UDID and `ANDROID_SERIAL` to an emulator serial before starting the demo. The helper builds and opens the Release apps and forwards the local Android port. For manual builds, expand the instructions by platform instead.

Wait for **25:00** on each device and for both SDK checks in the overview. Type `update` in the demo terminal. It changes only the temporary copy of `src/session.json`. In **Release project**, run both commands from the overview and confirm each Staging target.

After publication, type `open` in the demo terminal. For manual builds, close and reopen the apps yourself. Look for green **15:00** and `v1`. If the download takes longer than two seconds, reopen again. Check both launch reports with `stats`.

After both apps confirm v1, type `second`. In [New bundle](/docs/rollout/#manual-rollout-in-console) submit v2 for each Staging target at 5%. Run `open` and `stats` after each change. Increase to 25%, 50%, 75% and 100% in the overview. Devices outside the rollout keep **15:00**. At 100% confirm **45:00** and `v2` on both devices. In Releases roll each app back to v1. Run `open` again and check for **15:00** under `v3`.

Type `quit` to remove the sandbox and its own Android port mapping. Remove the test apps separately.

After `ready()`, `client.getConfirmedLabel()` returns the confirmed OTA label. It returns `undefined` until confirmation and for the embedded bundle. A pending update leaves this label unchanged.

## Failed launch drill

Start a fresh local project with this command. Use the same setup, `build` and `update` steps as above.

```sh
npm run demo:project -- both --recovery
```

The disposable timer uses fresh test IDs selected for the first 5% of both releases. Submit v1 paused, choose **Start with a plan** in each Staging release, then type `open`. Check **15:00** and wait for both to reach 100% after one minute. Type `broken` instead of `second`. Submit both paused v2 bundles and start their plans. Type `open` to see the test screen without `ready()`, then `open` again to restore v1. Check `stats`, the [automatic stop](/docs/rollout/#start-paused-and-monitor-a-stage) at 5% and **Recovery**. Use `quit` for cleanup. The single-device threshold is for this drill only.

## After ready

A confirmed bundle stays installed across restarts. If a later error breaks a critical flow, use your error boundary to call `void client.reportRuntimeFailure()`. With `withNowPush`, obtain the callback inside the app once per component render and call it from the error handler.

```tsx
import { useReportRuntimeFailure } from '@kivri/react-native-sdk/react';

function Checkout() {
  const reportFailure = useReportRuntimeFailure();
  return (
    <CheckoutBoundary onError={reportFailure}>
      <PaymentScreen />
    </CheckoutBoundary>
  );
}
```

The method takes no arguments. It reports the confirmed OTA label without an exception message or stack. A result of `true` means the SDK saved the report for delivery. Offline reports can retry on a subsequent startup or sync. Before `ready()`, on the built-in version or after a repeat on this client it returns `false`. A process that dies before reporting leaves no such signal. Keep external crash monitoring and reserve this call for critical failures.

```sh
npm run demo:project -- both --after-ready
```

Run the [timer flow](#failed-launch-drill) on a fresh project using the command above. After `broken`, open v2 and verify **45:00**. A render error 15 seconds after confirmation triggers a report and the [automatic stop](/docs/rollout/#start-paused-and-monitor-a-stage) on each platform. Reopening keeps v2. Sign a rollback to v1 in each Staging environment, then type `open` to confirm **15:00 · v3**. Check **Recovery for v2**.

## React Native New Architecture

The `@kivri/react-native-sdk` SDK supports iOS and Android through the native module interop layer. Use a Release build. Debug builds skip OTA. [Existing CodePush clients](/docs/quick-start/) use a separate protocol.

## Sample app

Try a real signed update and rollback with the focus timer in `example/`. Use Node 24 and a React Native 0.87.1 toolchain. From the repository root, choose `ios`, `android` or `both`.

```sh
npm ci --ignore-scripts
npm ci --ignore-scripts --prefix sdk
npm ci --ignore-scripts --prefix example
npm run demo:example -- both
```

The command creates a temporary app, a strict local server and separate signing keys. Leave it running. In another terminal, open the **Release project** path it prints. Use a test simulator or emulator.

- **iOS** — run `(cd ios && pod install) && npm run ios:release`.
- **Android** — run the printed `adb reverse` command, then `npm run android:release`.

When you see **25:00**, type `ios` or `android` in the first terminal. Tap **Check for updates**. After verification, fully close and reopen the app. You should see a green **15:00** timer. Repeat for **45:00**, then for a signed rollback to **15:00**. Enter `stats` to check the launch reports. Remove the Android port mapping with `adb reverse --remove tcp:PORT` using the printed port. Enter `quit` to delete the temporary server data, keys and app sources.

The original checkout has an empty profile and runs offline. To use your own server, follow the steps below and skip `--sdk` if the SDK is installed.

## Connect a native project

[Create the deployment](/docs/signed-ota/#server-and-keys). Install the [CLI](/docs/cli/#install-and-log-in) and open the root of your React Native app. Set `IOS_STAGE_KEY` to the public deployment ID and `CONFIG_PUBLIC_PEM` to the path of the public configuration key. Replace the device URL.

For signed settings, [configure the server key](/docs/access/#pin-configuration-responses) first. If you only run the minimal local server, omit `--config-public-key "$CONFIG_PUBLIC_PEM"`. Settings then rely on HTTPS.

On the machine that ran `kivri keygen Wallet-iOS`, `init` finds the public release key. Otherwise add `--public-key "$RELEASE_PUBLIC_PEM"` with the public PEM path.

Use [CLI](/docs/cli/#install-and-log-in) and SDK 1.0.0 together. Rebuild the native app after installation.

When upgrading from 0.1.0, remove the old SDK dependency before installing `@kivri/react-native-sdk`. Update imports, including the `/react` entry point, then refresh native dependencies on iOS and rebuild each native app. Keep your existing deployment keys and signing keys.

```sh
npm install --ignore-scripts --save-exact @kivri/react-native-sdk@1.0.0
kivri init Wallet-iOS Staging -p ios -t 1.0.0 --runtime ios-42 \
  --server https://updates.example.org --deployment-key="$IOS_STAGE_KEY" \
  --config-public-key "$CONFIG_PUBLIC_PEM"
```

For iOS, use just the method printed by the CLI. With SwiftPM run `npx --no-install react-native spm update` in the app root. With CocoaPods run `(cd ios && pod install)`. React Native 0.89 can retain a Podfile when SwiftPM is active. The `.spm-injected.json` marker in the Xcode project takes precedence.

Use `--dry-run` to preview changes to `nowpush.config.json` and the Swift or Kotlin host. For Android repeat `init` with `-p android`, its own app, keys and runtime. Review custom loaders manually, run [doctor](/docs/doctor/) and rebuild. Native changes require a new runtime and binary.

### Installed app version [#installed-version]

The 1.0.0 native loader exposes `CFBundleShortVersionString` on iOS and `versionName` on Android. The SDK checks it against `appVersion` before requesting an installation ID. Use a numeric version such as `1.0.0`. A native `1.0` also matches that profile. A missing value or a suffix blocks the connection. Fix the profile or build and use a new runtime.

Each new journal records the exact native value. When replacing an app, a different or unrecorded value in the same runtime directory keeps the app on its embedded bundle. Pending and confirmed downloads stay on disk with their sequence floor. Leave that directory alone. Rebuild with a fresh runtime when moving from 0.3.0 or changing native code, even when the version name stays the same. The version check does not compare build numbers, dependencies or architectures. Existing 0.3.0 binaries retain their original loader. Custom stores without `binaryVersion` skip this check.

[Version from the built app](/docs/fingerprint/#built-version)

## Connect React 18+

Create one client per JS runtime. Implement `getInstallationId` with a persistent random ID. Supply your own `Screen` and set `healthy` only after the first usable screen has loaded its local data.

```tsx
import { useEffect, useState } from 'react';
import { NativeModules, Platform } from 'react-native';
import {
  createNativeClient,
  useOTA,
  useFeatureFlag,
  useRemoteConfig,
} from '@kivri/react-native-sdk/react';
import config from './nowpush.config.json';

const startup = createNativeClient(config, {
  platform: Platform.OS,
  debug: __DEV__,
  module: NativeModules.NowPush,
  installationId: getInstallationId,
}).catch(() => null);

function Home({ healthy }: { healthy: boolean }) {
  const [client, setClient] = useState<Awaited<typeof startup>>(null);
  useEffect(() => {
    void startup.then(setClient);
  }, []);
  const updates = useOTA(client, healthy);
  const enabled = useFeatureFlag(client, 'newHome', false);
  const title = useRemoteConfig(
    client,
    'welcome',
    'Welcome',
    (value) => typeof value === 'string' && value.length <= 80,
  );

  return <Screen title={title} enabled={enabled} retry={updates.sync} />;
}
```

### Device requests [#device-requests]

The server signs settings for five minutes. The SDK rejects expired replies and any expiry more than 330 seconds ahead of device time. If either clock warning appears, check UTC on the device and server, the network delay and [the monitoring rule](/docs/operations/#monitoring). Keep local defaults until the next verified response.

Use the final HTTPS device address. Keep the device origin separate from Console and sign-in pages. `resolve`, `events` and block requests use `credentials: 'omit'` and `redirect: 'error'`. The SDK rejects a reported redirect or a changed final URL before reading the body. Some [React Native transports](https://reactnative.dev/docs/network) can redirect earlier. Reject redirects at every proxy and never rely on a cookie or user access token for delivery.

If the host supplies `fetch` to `createClient` or `createNativeClient`, preserve cancellation, timeouts and the no-credentials and no-redirect policies. Do not inject authorization headers, tracking IDs or session cookies. Check your network instrumentation on both platforms.

## Launch recovery

By default `useOTA` calls `ready()` and then `sync()`. The next cold start tries the verified update. If the process exits before confirmation, the following start restores the last working or embedded bundle. A force quit counts too. The sequence floor stays in force.

## Delivery timing

For optional delivery on first open, add `--delivery push,startup,foreground` to `init` on a new runtime, rebuild and use the root below in every bundle. Choose any subset. The generated Android host requires Hermes and the New Architecture.

- `push` prepares a verified patch in the background. A hint may never arrive.
- `startup` checks the cache, then allows up to **two seconds** for the network, including any overlapping push download. Initialization and reload take additional time.
- `foreground` finishes late downloads and checks on activation and every three active minutes. A late patch waits for restart. Without this option, the startup request times out and stops.

```tsx
import { useEffect, useState } from 'react';
import { AppState, NativeModules, Platform } from 'react-native';
import { createNativeClient, useLaunch, useOTA } from '@kivri/react-native-sdk/react';
import config from './nowpush.config.json';

const startup = createNativeClient(config, {
  platform: Platform.OS,
  debug: __DEV__,
  module: NativeModules.NowPush,
  installationId: getInstallationId,
  onError: recordLocalError,
}).catch((error) => {
  recordLocalError(error);
  return null;
});

export function Root() {
  const [client, setClient] = useState<Awaited<typeof startup>>();
  const [healthy, setHealthy] = useState(false);
  useEffect(() => {
    void startup.then(setClient);
  }, []);

  const opened = useLaunch(client, AppState);
  useOTA(client, opened && healthy, AppState);
  if (!opened) return null;
  return <App onUsable={() => setHealthy(true)} />;
}

export async function onPushData(data: unknown) {
  const client = await startup;
  await client?.handlePush(data);
}
```

Keep navigation inside `App`. Supply a local `recordLocalError` handler. Call `onUsable` only when the screen works. With `delivery`, `useOTA` confirms health without an unconditional download. `--delivery none` disables automatic fetches but keeps the loader. Omitting the option preserves existing settings.

After an automatic download finishes in the same JavaScript client, `useOTA` reports `staged`. Read `result.label`, `result.bytes` and `result.saved` to show the release, transferred bytes and bytes saved. The running screen stays open. Outside React, `const stop = client.onStaged(listener)` subscribes to verified automatic downloads and immediately replays the last one, if present. Call `stop()` to unsubscribe. This event confirms local preparation only. Manual `sync()` returns its own result.

### Connect a silent push

Await `onPushData(message.data)` in your [push handler](/docs/notifications/#silent-update-hints). Send only `{"type":"nowpush.update"}`. Never start a trial or call `ready()` in the background. Test offline launch, slow downloads and interrupted startup on both platforms.

### Delivery outcomes

The SDK tracks automatic attempts when `startup` is enabled. A missed push costs no extra wait. The SDK joins an existing transfer and can use a binary patch or blocks. After two seconds the app can open while a slow transfer finishes. A verified patch that arrives late waits for the next visible cold start.

A delivery failure requires a known offer and two distinct visible starts that failed to stage it. Repeated hints, active polling, two seconds passing or a silent device alone cannot trigger a failure. A different offer starts over. A failed trial is separate and still restores the last working version.

After the screen is usable, `delivery` retries up to six pending reports in order for this installation and profile. Reports are best effort. A process killed before saving, a full disk or a device that stays offline can leave gaps. No exception text is sent. See [Recovery](/docs/admin/#recovery-after-a-failure).

## Signed settings without React

Use a [pinned configuration key](/docs/access/#pin-configuration-responses) and a stable random installation ID. This Node example needs no native storage. [Refresh settings](/docs/settings-review/#refresh-on-active-devices) separately from code updates.

```js
import { verify } from 'node:crypto';
import { createClient } from '@kivri/react-native-sdk';

const client = createClient({
  server: 'https://updates.example.org',
  deploymentKey,
  clientUniqueId: installationId,
  appVersion: '1.0.0',
  configPublicKey: pinnedPem,
  verifyConfig: async (key, message, signature) =>
    verify('sha256', Buffer.from(message), key, Buffer.from(signature, 'base64')),
});

await client.refresh({ tier: 'pro' });
const showPreview = client.flag('routePreview', false);
await client.flush();
```

## Hermes and cold starts

A new native build with the [matching CLI and SDK](/docs/cli/#hermes-patches) can receive a binary patch on its first OTA. The app uses the embedded or last confirmed bundle only when its SHA-256 matches. A [split host](/docs/modules/) uses plain Metro JavaScript.

## Block reuse

The SDK compares the patch with the missing blocks in the local cache. If the patch is unavailable, corrupt or incompatible, the same transfer falls back to verified blocks. A fallback does not count as a separate delivery attempt. Assets still use blocks. With no reusable data, the full contents may be needed.

For a fast startup update the new host sends the download report after reload. Only `ready` confirms a healthy launch. `bytes` counts patch and block payloads received, including an inline patch. `saved` is the assembled size minus those bytes, with a minimum of zero. These counters exclude protocol overhead.

In a local first-update test we changed the example timer from 25 to 26 minutes. On the iOS simulator the **6,035-byte patch** rebuilt a 1,468,892-byte Hermes bundle. On the Android emulator it took **4,866 bytes** for 1,175,260 bytes. The separate update check returned another 3,696 and 3,354 bytes respectively. Actual sizes depend on the app and build.

## Launch context [#launch-context]

Call `client.getReleaseContext()` after `launch()` permits rendering and again after the visible screen calls `ready()`. The call is optional, local and independent of monitoring providers. A reporter can store the result as JSON. With an existing Sentry integration, attach the tags to the current launch scope. Recreate that scope on reload to avoid mixing launches.

```ts
const context = await client.getReleaseContext();
Sentry.setTags(context.tags);
```

`unknown` means the active code was not established. `embedded` identifies the built-in bundle. `trial` is a first attempt, `starting` a previously accepted bundle before confirmation and `confirmed` a successful OTA startup on this client. A pending download never becomes the active label. Missing identifiers stay absent. Inspect your reporting provider’s other data and consent settings independently. JS cannot record a process that died before it ran. Keep native crash monitoring. [Match a frame locally](/docs/signed-ota/#incident).
