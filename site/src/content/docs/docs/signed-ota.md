---
title: Signed OTA updates
description: Try a local release, then sign and deliver a JavaScript update to a React Native app.
---

## Run the local demo

Use Node 24 in a clean checkout. The demo creates temporary keys and a database. No phone or Docker required.

```sh
git clone https://github.com/madreir/kivri.git
cd kivri
npm ci --ignore-scripts
npm ci --ignore-scripts --prefix sdk
npm run demo
```

The SDK receives a flag immediately. The bundle arrives only after approval. A simulated restart confirms the launch. For the [local Console demo](/docs/modules/#try-a-selective-rollback) run `npm run demo:console`. For a real iOS or Android build, try the [sample app](/docs/sdk/#sample-app).

## Server and keys

[Start a server](/docs/server/) with `STRICT_DELIVERY=true`. [Connect the CLI](/docs/cli/) as an administrator. Create one app per platform and a deployment for each environment.

```sh
kivri keygen Wallet-iOS
kivri app add Wallet-iOS
kivri app signing Wallet-iOS --public-key ~/.kivri/keys/Wallet-iOS/codepush-public.pem
kivri deployment add Wallet-iOS Staging
kivri deployment add Wallet-iOS Production
```

[Connect the SDK](/docs/sdk/) with the Staging deployment key, the public PEM and runtime `ios-42`. Use a [separate key for configuration](/docs/access/#pin-configuration-responses). Ship a native Release build before sending updates.

With the current source build, the standard native build also saves the [local Hermes base](/docs/cli/#hermes-patches) for the first update.

## Release and rollback

From the app root, link the project once. The CLI uses the key created for `Wallet-iOS`. For an existing PEM, [include its path when linking](/docs/cli/#push-a-signed-update).

```sh
kivri link Wallet -p ios
```

After changing JavaScript, submit the update with a [scoped CI key](/docs/access/). Specify the installed binary version or omit it to use the profile. For a check without uploading the ZIP, add `--preview`.

```sh
kivri push Wallet 1.0.0
kivri ls Wallet-iOS Staging --json
```

With the default SDK, open the healthy app to download the update, then restart it. Check the label in [analytics](/docs/admin/). If the trial never confirms, the next start restores the previous working build.

Use an operator key to stop new offers. Set `LABEL` to the affected release. A signed rollback creates a new release with a higher sequence. With the same key the CLI retains the verified patch descriptors of the target release. When rotating keys with `--source-public-key`, the SDK uses blocks.

```sh
kivri patch Wallet-iOS Staging "$LABEL" --disabled
```

For example, after a faulty v2, use the saved hash of v1 as `TRUSTED_HASH`.

```sh
kivri rollback Wallet-iOS Staging --target v1 \
  --expected-hash "$TRUSTED_HASH"
```

For [production rollout](/docs/rollout/), include `--allow-deployments Production` when signing only if both environments share the runtime, trust domain and compatible app configuration. Otherwise sign a separate build.

## Targeting and flags

Limit offers by installation attributes or change a [flag](/docs/flags/) independently. All attributes must match, one value per attribute is enough. Never use client attributes for authorization.

Set `LABEL` to an active release.

```sh
kivri patch Wallet-iOS Staging "$LABEL" --audience '{"country":["FR","IT"]}'
```
