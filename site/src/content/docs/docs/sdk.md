---
title: React Native SDK
description: Install the native loader, confirm a working launch and choose when to download updates.
---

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

Install [`@kivri/react-native-sdk`](https://www.npmjs.com/package/@kivri/react-native-sdk) from npm. To use the [GitHub archive](https://github.com/madreir/kivri/releases/tag/v0.1.3), verify `kivri-react-native-sdk-0.1.3.tgz` against `SHA256SUMS` and replace the package name and version in the install command with the path to the archive.

When upgrading from 0.1.0, remove the old SDK dependency before installing `@kivri/react-native-sdk`. Update imports, including the `/react` entry point, then reinstall pods on iOS and rebuild each native app. Keep your existing deployment keys and signing keys.

```sh
npm install --ignore-scripts @kivri/react-native-sdk@0.1.3
kivri init Wallet-iOS Staging -p ios -t 1.0.0 --runtime ios-42 \
  --server https://updates.example.org --deployment-key="$IOS_STAGE_KEY" \
  --config-public-key "$CONFIG_PUBLIC_PEM"
(cd ios && pod install)
```

Use `--dry-run` to preview changes to `nowpush.config.json` and the Swift or Kotlin host. For Android repeat `init` with `-p android`, its own app, keys and runtime. Review custom loaders manually, run [doctor](/docs/doctor/) and rebuild. Native changes require a new runtime and binary.

## Connect React 18+

Create one client per JS runtime. Implement `getInstallationId` with a persistent random ID. Supply your own `Screen` and set `healthy` only after the first usable screen has loaded its local data.

```tsx
import { useEffect, useState } from 'react'
import { NativeModules, Platform } from 'react-native'
import {
  createNativeClient, useOTA, useFeatureFlag, useRemoteConfig,
} from '@kivri/react-native-sdk/react'
import config from './nowpush.config.json'

const startup = createNativeClient(config, {
  platform: Platform.OS,
  debug: __DEV__,
  module: NativeModules.NowPush,
  installationId: getInstallationId,
}).catch(() => null)

function Home({ healthy }: { healthy: boolean }) {
  const [client, setClient] = useState<Awaited<typeof startup>>(null)
  useEffect(() => { void startup.then(setClient) }, [])
  const updates = useOTA(client, healthy)
  const enabled = useFeatureFlag(client, 'newHome', false)
  const title = useRemoteConfig(client, 'welcome', 'Welcome',
    value => typeof value === 'string' && value.length <= 80)

  return <Screen title={title} enabled={enabled} retry={updates.sync} />
}
```

## Launch recovery

By default `useOTA` calls `ready()` and then `sync()`. The next cold start tries the verified update. If the process exits before confirmation, the following start restores the last working or embedded bundle. A force quit counts too. The sequence floor stays in force.

## Delivery timing

For optional delivery on first open, add `--delivery push,startup,foreground` to `init` on a new runtime, rebuild and use the root below in every bundle. Choose any subset. The generated Android host requires Hermes and the New Architecture.

- `push` prepares a verified patch in the background. A hint may never arrive.
- `startup` checks the cache, then allows up to **two seconds** for the network, including any overlapping push download. Initialization and reload take additional time.
- `foreground` finishes late downloads and checks on activation and every three active minutes. A late patch waits for restart. Without this option, the startup request times out and stops.

```tsx
import { useEffect, useState } from 'react'
import { AppState, NativeModules, Platform } from 'react-native'
import { createNativeClient, useLaunch, useOTA } from '@kivri/react-native-sdk/react'
import config from './nowpush.config.json'

const startup = createNativeClient(config, {
  platform: Platform.OS,
  debug: __DEV__,
  module: NativeModules.NowPush,
  installationId: getInstallationId,
  onError: recordLocalError,
}).catch(error => {
  recordLocalError(error)
  return null
})

export function Root() {
  const [client, setClient] = useState<Awaited<typeof startup>>()
  const [healthy, setHealthy] = useState(false)
  useEffect(() => { void startup.then(setClient) }, [])

  const opened = useLaunch(client, AppState)
  useOTA(client, opened && healthy, AppState)
  if (!opened) return null
  return <App onUsable={() => setHealthy(true)} />
}

export async function onPushData(data: unknown) {
  const client = await startup
  await client?.handlePush(data)
}
```

Keep navigation inside `App`. Supply a local `recordLocalError` handler. Call `onUsable` only when the screen works. With `delivery`, `useOTA` confirms health without an unconditional download. `--delivery none` disables automatic fetches but keeps the loader. Omitting the option preserves existing settings.

After an automatic download finishes in the same JavaScript client, `useOTA` reports `staged`. Read `result.label`, `result.bytes` and `result.saved` to show the release, transferred bytes and bytes saved. The running screen stays open. Outside React, `const stop = client.onStaged(listener)` subscribes to verified automatic downloads and immediately replays the last one, if present. Call `stop()` to unsubscribe. This event confirms local preparation only. Manual `sync()` returns its own result.

### Connect a silent push

Await `onPushData(message.data)` in your [push handler](/docs/notifications/#silent-update-hints). Send only `{"type":"nowpush.update"}`. Never start a trial or call `ready()` in the background. Test offline launch, slow downloads and interrupted startup on both platforms.

### Delivery outcomes

The current source build tracks automatic attempts when `startup` is enabled. A missed push costs no extra wait. The SDK joins an existing transfer and can use a binary patch or blocks. After two seconds the app can open while a slow transfer finishes. A verified patch that arrives late waits for the next visible cold start.

A delivery failure requires a known offer and two distinct visible starts that failed to stage it. Repeated hints, active polling, two seconds passing or a silent device alone cannot trigger a failure. A different offer starts over. A failed trial is separate and still restores the last working version.

After the screen is usable, `delivery` retries up to six pending reports in order for this installation and profile. Reports are best effort. A process killed before saving, a full disk or a device that stays offline can leave gaps. No exception text is sent. See [Recovery](/docs/admin/#recovery-after-a-failure).

## Signed settings without React

Use a [pinned configuration key](/docs/access/#pin-configuration-responses) and a stable random installation ID. This Node example needs no native storage. [Refresh settings](/docs/settings-review/#refresh-on-active-devices) separately from code updates.

```js
import { verify } from 'node:crypto'
import { createClient } from '@kivri/react-native-sdk'

const client = createClient({
  server: 'https://updates.example.org',
  deploymentKey,
  clientUniqueId: installationId,
  appVersion: '1.0.0',
  configPublicKey: pinnedPem,
  verifyConfig: async (key, message, signature) =>
    verify('sha256', Buffer.from(message), key, Buffer.from(signature, 'base64')),
})

await client.refresh({ tier: 'pro' })
const showPreview = client.flag('routePreview', false)
await client.flush()
```

## Hermes and cold starts

A new native build with the [matching CLI and SDK from source](/docs/cli/#hermes-patches) can receive a binary patch on its first OTA. The app uses the embedded or last confirmed bundle only when its SHA-256 matches. A [split host](/docs/modules/) uses plain Metro JavaScript.

## Block reuse

The SDK compares the patch with the missing blocks in the local cache. If the patch is unavailable, corrupt or incompatible, the same transfer falls back to verified blocks. A fallback does not count as a separate delivery attempt. Assets still use blocks. With no reusable data, the full contents may be needed.

For a fast startup update the new host sends the download report after reload. Only `ready` confirms a healthy launch. `bytes` counts patch and block payloads received, including an inline patch. `saved` is the assembled size minus those bytes, with a minimum of zero. These counters exclude protocol overhead.

In a local first-update test we changed the example timer from 25 to 26 minutes. On the iOS simulator the **6,035-byte patch** rebuilt a 1,468,892-byte Hermes bundle. On the Android emulator it took **4,866 bytes** for 1,175,260 bytes. The separate update check returned another 3,696 and 3,354 bytes respectively. Actual sizes depend on the app and build.
