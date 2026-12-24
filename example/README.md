# Focus timer with Kivri

A React Native 0.87.1 app for iOS and Android using [@kivri/react-native-sdk](../sdk/). Start a timer, stage a signed update while it runs, then reopen the app to change its duration and color. The update panel shows downloaded bytes and cache reuse. Switch between English, Russian and German at the top.

[English](../site/src/content/docs/docs/sdk.md#sample-app) · [Русский](../site/src/content/docs/ru/docs/sdk.md#sample-app) · [Deutsch](../site/src/content/docs/de/docs/sdk.md#sample-app)

| Built in | First update verified | Second update reuses blocks |
| --- | --- | --- |
| <img src="screenshots/embedded.png" width="220" alt="Blue 25 minute timer in English"> | <img src="screenshots/staged.png" width="220" alt="Running timer with a verified release waiting for restart in Russian"> | <img src="screenshots/cache.png" width="220" alt="Green 15 minute timer showing downloaded and cached bytes in German"> |

## From an empty Console

With Node 24, CocoaPods and the Android tools in the next section, run these commands from the repository root. Use disposable simulator and emulator instances. For one platform append `-- ios` or `-- android` to the last command.

```sh
npm ci --ignore-scripts
npm ci --ignore-scripts --prefix sdk
npm ci --ignore-scripts --prefix example
npm run demo:project
```

1. Open the printed **Console** URL. Use the temporary key from the indicated file. Create **Timer** with iOS and Android. Keep this terminal open.
2. In another terminal change to **Release project**. Its temporary CLI wrapper reads the disposable key file for each command under an isolated home. From **Project overview** run the **Plan** command, then **Connect the SDK**. Keep the startup option selected.
3. In the first terminal, type `build`. Use one booted iOS simulator and one running Android emulator with no previous timer fixture installed. With multiple targets, export `KIVRI_IOS_SIMULATOR` (UDID) and `ANDROID_SERIAL` (e.g. `emulator-5554`) before starting the demo. The helper installs CocoaPods dependencies, builds and opens the Release apps and forwards the local Android port. Wait for blue **25:00** and both SDK checks in Console.
4. Type `update` in the first terminal to change the temporary session file. In **Release project**, run the two deploy commands from the overview. Confirm each Staging target separately.
5. After publication type `open` in the first terminal. Look for green **15:00**, **v1** and two confirmed launches in Console. A transfer that exceeds the startup budget needs another `open`.
6. To try the second bundle, type `second` after both v1 confirmations. In **New bundle** choose Staging, 5% and **Submit**. Run the command from **Release project** once per platform. Check that the CLI shows 5% and the right app before confirming.
7. Run `open` and `stats` after publication and after each change. In **Project overview → Expand rollout** check v2 reports, then increase to 25%, 50%, 75% and 100% separately for each platform. These are shares of eligible installations. Either device can stay on v1 until 100%. Expect **45:00** and **v2** on both at the end.
8. In each Staging environment choose **Roll back to v1**. Copy the command for the connected app, verify the target and source hash, then confirm in the terminal. Refresh Console. Run `open` and check for **15:00** and **v3**. The `stats` output should include `v3 ← v1` with a launch for each platform.
9. Type `stats` to check the totals or `quit` to delete the demo, its keys, sources, database and automatic port mapping. Remove the test apps separately.

**Manual alternative**. Instead of `build`, use the commands in **Build manually**. In the release project run `(cd ios && pod install) && npm run ios:release` for iOS. For Android run the printed `adb reverse` and `npm run android:release`. Fully close and reopen manual builds yourself. Remove manual mappings with `adb reverse --remove tcp:PORT` using the printed port.

For a separate management server see [connect the timer](CODEPUSH_SETUP.md). For a timer with preconfigured targets and rollback use the demo below.

## Failed launch drill

Follow [From an empty Console](#from-an-empty-console) with a fresh project. Start the sandbox with `npm run demo:project -- both --recovery`. Use the same connection and `build` steps. Keep the CLI and the demo in separate terminals.

1. Type `update`. Submit each **Staging** build with the suggested 5% and `--disabled`. A paused bundle stays unavailable until you start its plan.
2. Open **Start with a plan** for each v1. Confirm 5% → 100%. Type `open` in the demo terminal. Check the green **15:00** timer and wait for both stages to reach 100% after a minute.
3. Type `broken`. In **New bundle** keep **Prepare automatic rollout** selected. Check and run **Submit** for each platform. Start the two v2 plans at 5% with steps to 25% and 100%, an automatic limit of 25% and a 25% failure threshold.
4. Type `open` to see **Timer failed to open**. This temporary test screen deliberately skips `ready()`. A slow download may need another launch before the test screen appears. Reopen with `open`. Both loaders should return to **15:00 · v1**.
5. Check `stats` and **Releases**. Expect v2 stopped at 5%, one failed trial and a previous-version report for each app. The worker can stop as soon as the failure arrives. The device does not need a new release to leave an unconfirmed trial. For devices that already confirmed v2, send a fix or a signed rollback.
6. Type `quit` to remove the sandbox. Reopen the test apps offline, then remove them.

This drill selects fresh test installation IDs in the first 5% of both releases and uses a one-device sample in each Staging environment. Keep those settings local. [Русское руководство](../site/src/content/docs/ru/docs/sdk.md#failed-launch-drill).

## Failure after ready

Run `npm run demo:project -- both --after-ready` on clean devices. Follow [From an empty Console](#from-an-empty-console) through the Release build, then follow the [failed launch drill](#failed-launch-drill) through starting both v2 plans. The same `broken` command now changes only the temporary app to exercise an error boundary.

1. Type `open` and check **45:00 · v2** on both platforms. A slow transfer may need another open. The first screen calls `ready()`. After 15 seconds the timer throws a render error. The boundary shows **Timer stopped** and calls `client.reportRuntimeFailure()`. Update controls remain usable.
2. Check `stats` and **Releases**. Each platform should show one confirmed v2 launch, one failure after ready and zero failed trials. At 1/1 the next worker check stops new offers. Expansion waits a full minute after the first reporting installation in this drill. Production needs a representative sample.
3. Type `open` again. The device keeps v2. In each Staging environment choose **Roll back to v1**. Copy the command and review the platform, target and hash in the temporary Release project before confirming. This publishes a signed, mandatory v3 containing v1 code. Keep the two signing operations separate.
4. **Recovery for v2** should show 0 of 1 until the device receives and confirms a newer release. Type `open`, verify **15:00 · v3** and check for 1 of 1. Compare `npx --no-install kivri bundle recovery v2 -p ios` and `npx --no-install kivri bundle recovery v2 -p android`. Type `quit`, check both apps offline and remove the test builds.

This exercises a handled React failure. A killed process cannot send a report. See the [integration and its limits](../site/src/content/docs/docs/sdk.md#after-ready).

## Try a signed update

Use Node 24.3+ in the 24.x line and the [React Native build tools](https://reactnative.dev/docs/set-up-your-environment) for your platform. iOS requires Xcode and CocoaPods. Android requires JDK 17 with keytool, Android SDK and adb. Start a dedicated test simulator or emulator. Keep enough free space for a native build.

From the **repository root** install the locked dependencies and run one of `ios`, `android` or `both`.

```sh
npm ci --ignore-scripts
npm ci --ignore-scripts --prefix sdk
npm ci --ignore-scripts --prefix example
npm run demo:example -- ios
```

From inside `example/` the equivalent after installation is `npm run demo -- ios`. The process starts a strict loopback server and prepares a disposable app with the packed SDK and CLI. It needs no login, Docker or existing server. Keep it running.

In a **second terminal**, change to the path printed after **Release project**. Build that copy once.

- **iOS** — run `(cd ios && pod install) && npm run ios:release`. For a specific simulator append `-- --udid <UDID>` to the npm command.
- **Android** — run the printed `adb reverse` command, then `npm run android:release`. Use a single test emulator. The Android package uses a temporary test signing key. If an earlier run left the same test app installed, remove that copy first.

Start the blue **25:00** timer. In the first terminal enter your platform name once per release. Wait for the release label, tap **Check for updates** and wait for verification. Fully close and reopen the app between releases. The timer keeps running during download. The standard demo checks after launch and on request. With the optional delivery profile, the same panel shows the verified label, downloaded bytes and cache reuse after an automatic transfer in this JavaScript client. A cold start begins a new session.

| Input in the first terminal | Expected after reopening |
| --- | --- |
| `ios` or `android` | v1 · green timer, 15:00 |
| Same platform again | v2 · orange timer, 45:00 |
| Same platform a third time | v3 · signed rollback to the v1 bundle, 15:00 |

Enter `stats` to see downloads, cache hits and launch reports. **Sample 1** identifies the bundle contents. The rollback issues a new label and sequence, so the server reports **v3**. Each platform has independent releases. A lost connection leaves the timer usable. Restore the connection and tap **Try again**.

On Android remove the port mapping with `adb reverse --remove tcp:PORT` using the printed port. Enter `quit` to delete the temporary server, keys and project. Uninstall the test app (`dev.nowpush.timerfixture`) from the test device. A new demo uses a different runtime and needs a fresh build.

## Work on the app

The checkout uses `file:../sdk`. npm copies the package with `install-links=true` so Metro and native autolinking see one app-local SDK. Repeat the example install after changing SDK sources. The checked-in profile is empty. The standalone timer (`dev.nowpush.sample`) works offline, and Debug uses Metro with OTA disabled.

From `example/`, run `(cd ios && pod install)` for iOS, then `npm start`. In another terminal run `npm run ios` or `npm run android`. See [connect a test server](CODEPUSH_SETUP.md) for your own signed releases.

- [App.tsx](App.tsx) uses `useLaunch` and `useOTA`. A foreground layout of the timer confirms that the UI is usable. The SDK checks automatically and supports manual retries.
- [appConfig.ts](src/appConfig.ts) creates one client from the platform profile and a native per-install UUID. [Swift](ios/CodePushExample/AppDelegate.swift) and [Kotlin](android/app/src/main/java/com/codepushexample/MainApplication.kt) select the verified bundle or the built-in fallback.
- [Timer.tsx](src/Timer.tsx) reads [session.json](src/session.json). The [demo](../infra/qa/mobile/example.mjs) edits isolated copies of the preset for each platform. Your checkout stays untouched.

## Checks

From `example/` run the following commands. TypeScript first emits declarations for the local SDK copy. React Native loads its TypeScript sources directly.

```sh
npm ls --all
npm run tsc
npm run lint
npm test -- --runInBand --watchman=false
```

From the repository root, `npm run verify && npm run test:example` exercises real Metro bundles and a strict local server with simulated device storage. Native verification requires the Release steps above. See the [separate module demo](../infra/qa/mobile/README.md) for split delivery.

Project code uses the [MIT License](LICENSE). The [React Native template](../LICENSES/React-MIT.txt), Gradle wrapper and Android resources retain their original notices. The [Apache 2.0 text](../LICENSES/Apache-2.0.txt) is included in the repository.
