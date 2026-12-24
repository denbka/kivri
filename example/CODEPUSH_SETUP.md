# Connect the timer to your test server

For a disposable local server and automatic signing, use the [interactive demo](README.md#try-a-signed-update). The steps below are for a separate, isolated Staging environment. Work in a fresh copy of the repository. Keep private keys and management credentials outside the checkout.

## Start in Console

Use matching builds of the server, Console and CLI from this checkout, a signed configuration and the correct HTTPS `PUBLIC_BASE_URL`. Create **Timer** with iOS and Android in **Projects**. In the disposable `example/` folder run the commands shown in **Project overview**. The local CLI is also available through `npm run cp --` in place of `npx --no-install kivri`.

Confirm the device URL and configuration key ID in the plan. The admin setup registers only the first public keys for empty apps. Protect the private backup of `~/.kivri/keys`. Build both Release targets and change `src/session.json` as described below. Once the SDK checks appear, use the per-platform deploy commands. Confirm Staging in the terminal. The V1 label appears as `v1` after the app confirms its first usable screen. To run without an existing server use [the empty Console demo](README.md#from-an-empty-console).

## Create the target

Install the dependencies in the [sample README](README.md#try-a-signed-update). Follow [server and keys](../site/src/content/docs/docs/signed-ota.md#server-and-keys) to prepare a strict server, a signing key and a Staging deployment. Use `Timer-iOS` as the app name. Configure [signed settings](../site/src/content/docs/docs/access.md#pin-configuration-responses) with a different key. Use separate authorized CLI credentials for setup, release and review.

From `example/`, set `DEVICE_URL` to the public HTTPS device origin, `IOS_STAGE_KEY` to the Staging deployment key and `RELEASE_PUBLIC_PEM` and `CONFIG_PUBLIC_PEM` to absolute paths to the respective public keys. Choose a fresh runtime for the binary. The SDK is already installed.

```sh
npm run cp -- init Timer-iOS Staging -p ios -t 1.0.0 --runtime timer-ios-1 \
  --server "$DEVICE_URL" --deployment-key="$IOS_STAGE_KEY" \
  --public-key "$RELEASE_PUBLIC_PEM" --config-public-key "$CONFIG_PUBLIC_PEM"
npm run cp -- doctor Timer-iOS Staging -p ios
(cd ios && pod install)
npm run ios:release
```

For Android use its own `Timer-Android` app, release key, deployment key and runtime. Repeat `init` and `doctor` with `-p android`, then run `npm run android:release`. The sample uses a debug signing certificate for local tests only. Profile changes affect the embedded bundle and native loader. Inspect the changes and rebuild after configuring the target.

## Publish and roll back

Set `RELEASE_PRIVATE_PEM` to the absolute path of the matching private signing key. From `example/`, link once in this separate test environment. The link lives in the CLI user profile. The app receives only public parameters.

```sh
npm run cp -- link Timer -p ios -k "$RELEASE_PRIVATE_PEM"
```

Change [src/session.json](src/session.json) to `{ "edition": 1, "minutes": 15 }`. Preview the destination and hash. With scoped CI access, submit to the intended Staging deployment.

```sh
npm run cp -- push Timer 1.0.0 --preview
npm run cp -- push Timer 1.0.0
npm run cp -- ls Timer-iOS Staging --json
```

Complete any required [review](../site/src/content/docs/docs/rollout.md). Tap **Check for updates** and wait for verification. Close and reopen the app. Expect the green 15-minute timer. Publish a second edition with a different duration. To restore the first one, [sign a rollback](../site/src/content/docs/docs/signed-ota.md#release-and-rollback) with its exact label and hash. Expect a new release label and the original timer.

To return this copy to the embedded timer, run `npm run cp -- init --disabled -p ios` or the Android equivalent and rebuild. This leaves server history intact.
