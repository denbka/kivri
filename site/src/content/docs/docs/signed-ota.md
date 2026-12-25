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

The standard native build also saves the [local Hermes base](/docs/cli/#hermes-patches) for the first update.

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
  --expected-label v2 --expected-hash "$TRUSTED_HASH" --interactive
```

For [production rollout](/docs/rollout/), include `--allow-deployments Production` when signing only if both environments share the runtime, trust domain and compatible app configuration. Otherwise sign a separate build.

## Targeting and flags

Limit offers by installation attributes or change a [flag](/docs/flags/) independently. All attributes must match, one value per attribute is enough. Never use client attributes for authorization.

Set `LABEL` to an active release.

```sh
kivri patch Wallet-iOS Staging "$LABEL" --audience '{"country":["FR","IT"]}'
```

## Match a crash report [#incident]

Use the same app profile and binary as the report. A map can contain all your source code. Archive the final map privately, outside the prepared directory, next to the trusted build record. For Hermes use the composed Metro and Hermes map for the **exact** bytecode. Record its hash when signing an ordinary bundle.

```sh
kivri deploy -p ios --input ./prepared --source-map "$PRIVATE_MAP" \
  --data-version 2 --reads-data 1..3 --rollout 5 --preview
```

This example writes storage format 2 and can read 1 through 3. Replace the numbers with formats you tested. Pass the same optional arguments to [both protected jobs](/docs/fingerprint/#reviewed-release). Only the map’s SHA-256 goes into the signed scope. The CLI accepts local v3 maps up to 128 MiB, including inline indexed sections. It does not retrieve remote sections.

In Recovery open **Match a crash report**. Compare the app, environment, platform, binary, runtime, label, sequence and full package hash with the [launch tags](/docs/sdk/#launch-context). Set `PACKAGE_HASH` to the reported hash. Use a viewer account. Select one frame command below.

```sh
kivri trace v2 -p ios --expected-hash "$PACKAGE_HASH" --source-map "$PRIVATE_MAP" --line 40 --column 7 --json
kivri trace v2 -p ios --expected-hash "$PACKAGE_HASH" --source-map "$PRIVATE_MAP" --offset 129828 --json
```

Use one-based line and column for JavaScript, or the zero-based Hermes bytecode offset for a frame in the exact bundle. A missing or mismatched map cannot identify a line. The CLI verifies the release signature against the local public keys and returns the basename and coordinates. `revision` is the current server revision. The device does not attest it.

Inspect **Release and flags** or append `--changes` to `bundle recovery`. The feed shows up to six recent events for this label, six applied settings events in the deployment and the last reported failure for this label in the selected window. This order reflects receipt times. It cannot establish cause. Check the actual change and approved fallback before disabling a flag.

## Check saved data before rollback [#saved-data]

Pause new offers first. A failed trial can revert on reopening. A device that already confirmed the faulty update needs a newer signed release. Confirm recovery only after the same installation reports the fix. Treat missing reports as unknown.

The CLI and server compare the target’s signed read interval with all later declared writes for this runtime in this deployment, including paused and intermediate releases. `--data-version N` alone declares that only N can be read. An incompatible write blocks rollback. Publish compatible corrective code instead. Missing declarations require a manual check against copies of recent data, followed by terminal confirmation or `--data-compatible` in a separately authorized operator job. Use a fresh authorization after changes.

This check assumes truthful declarations and complete local history. Also test embedded code, older native versions, other runtimes and shared storage. Keep trial writes reversible until `ready()`. Offline native recovery cannot consult the server.
