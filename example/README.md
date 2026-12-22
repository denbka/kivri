# Focus timer with Kivri

A React Native 0.87.1 app for iOS and Android using [@kivri/react-native-sdk](../sdk/). Start a timer, stage a signed update while it runs, then reopen the app to change its duration and color. The update panel shows downloaded bytes and cache reuse. Switch between English, Russian and German at the top.

[English](../site/src/content/docs/docs/sdk.md#sample-app) · [Русский](../site/src/content/docs/ru/docs/sdk.md#sample-app) · [Deutsch](../site/src/content/docs/de/docs/sdk.md#sample-app)

| Built in | First update verified | Second update reuses blocks |
| --- | --- | --- |
| <img src="screenshots/embedded.png" width="220" alt="Blue 25 minute timer in English"> | <img src="screenshots/staged.png" width="220" alt="Running timer with a verified release waiting for restart in Russian"> | <img src="screenshots/cache.png" width="220" alt="Green 15 minute timer showing downloaded and cached bytes in German"> |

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
