---
title: CLI reference
description: Connect to the management API and prepare a signed release.
---

## Install and log in

The [`@kivri/cli`](https://www.npmjs.com/package/@kivri/cli) package provides the `kivri` command. Use Node 24. For an offline installation, verify `artifacts/SHA256SUMS` in the extracted kit. For a local login pipe your key from a secret manager to `kivri login --server https://admin.example.org/api --key-stdin`. The CLI verifies the key and saves only the URL in `~/.kivri.json` (0600). Later commands prompt when needed. For automation, use both environment variables below.

Rotate any key previously saved in `~/.kivri.json`, then repeat `kivri login` to replace the old file. On upgrades from 0.1.0, stop the old local service first and repeat `kivri link`. Preserve signing keys.

For a machine without registry access, follow the [offline CLI instructions](/docs/production/#offline-operator) and skip the global install below.

```sh
npm install -g --ignore-scripts @kivri/cli@1.0.0
kivri --version --json
kivri --help
kivri push --help
kivri help all
kivri module --help
```

In CI set both `CODEPUSH_SERVER_URL` (private management URL) and `CODEPUSH_ACCESS_KEY` ([scoped key](/docs/access/)). Check the identity with `kivri whoami`. Never log key creation or rotation output.

## Connect a Console project

Use CLI, Console and server 1.0.0 together for `connect`. For an [existing server](/docs/server/), set `PUBLIC_BASE_URL` to the HTTPS device origin and configure [signed settings](/docs/access/#pin-configuration-responses). Create a project in Console. Use a clean React Native npm checkout with a single registration in `index.js` and a standard Swift or Kotlin host.

Copy the commands from **Project overview**. The terminal hides your key during login. Check the app names, binary versions, device URL and configuration key ID in the plan against your trusted server settings. The example uses a fresh project at revision 1. Use the actual ID and revision shown by Console. Before applying, verify both URLs, the key ID and the revision independently. The CLI requires all four values and checks them before writing files or registering keys.

```sh
npx --no-install kivri login --server "$MANAGEMENT_URL"
npx --no-install kivri connect "$PROJECT_ID" --register --revision 1 --server "$MANAGEMENT_URL" --device-server "$DEVICE_URL" --config-key-id "$CONFIG_KEY_ID" --delivery startup,foreground --dry-run
```

Run the same `connect` command without `--dry-run` to apply. The plan reads the API without creating keys or editing files. An admin can use `--register` for unsigned apps with no releases. The server registers the public keys together. Back up `~/.kivri/keys` privately. For an existing signer omit `--register` and supply `-k` or `--kms-key-id` at deploy time if needed.

The full CLI can install its bundled SDK. It links the visible Staging targets and generates a runtime per platform. Use `-p ios` or `-p android` for a single target. Rebuild once and [deploy from the app](#deploy-from-the-app). For custom loaders, Production and key rotation use [manual setup](/docs/sdk/#connect-a-native-project). The loopback demo alone uses `--allow-local-http`.

## Local Staging

Use Node 24 and a disposable copy of a standard React Native npm app with one registration in `index.js`, a Swift or Kotlin host and no existing OTA profile. Install the full CLI via [npm](#install-and-log-in). The CLI and SDK use MIT. The bundled server and Console retain FSL 1.1.

```sh
npm install --save-dev --save-exact --ignore-scripts @kivri/cli@1.0.0
npx --no-install kivri init --dry-run
npx --no-install kivri init
npx --no-install kivri init --check
```

Inspect the planned files first. The installer configures the SDK, native loader and local Staging profile. It starts separate loopback ports for Console and devices. Keep the keys and database in `~/.kivri/local/`. Never ship the test profile. For custom hosts or a custom readiness check, use the manual SDK setup.

When you start the local Console, the CLI checks `local.db` and its `-wal`, `-shm` and `-journal` files. Use regular files without links. On Unix, only the owner should have access (0600). If the check fails, keep the files together and restore a trusted local backup. Deleting a journal can lose data.

Each platform has two local keys for its Staging deployment. Uploads use `ios.ci` or `android.ci`. Bundle edits use `ios.operator` or `android.operator`. Before expiry (30 days by default), issue a replacement with the same role and scope in local Console. Store the token in the matching private file beside the displayed `admin.key` (0600), verify access and revoke the old key. For older setups create the operator key before editing. Never copy the administrator key into those files.

If a local CI key has already expired or was revoked, `kivri console` still lets the local administrator open Console on loopback. Replace the missing key for that platform and run `kivri init --check` again. Publishing stays blocked until the correct key is present.

If the port you chose becomes busy during installation, free it and run `init` again. The installer reuses the prepared Console files and keys.

`init --dry-run` reads the declared package manager, native targets and known OTA dependencies without running project scripts. In a workspace or with pnpm, Yarn or Bun, install the matching SDK in the app first. Automatic installation is limited to standalone npm apps. For a previous OTA client, keep existing binaries on the old service. Remove the old dependency, JS hook and native loader in a clean checkout before rebuilding. Review custom loaders manually. A single `1.0` in the stock template maps to `1.0.0` in the profile. Native version files stay unchanged.

When multiple native targets, flavors or substitutions make the version ambiguous, verify the [built application](/docs/fingerprint/#built-version). Pass the exact numeric value with `-t 1.0.0` to both the preview and `init`. Choose `-p ios` or `-p android` when configuring only one platform.

Already using CodePush? [Plan the transition](/docs/quick-start/#move-to-signed-ota) before removing the existing loader.

For iOS, use just the method printed by the CLI. With SwiftPM run `npx --no-install react-native spm update` in the app root. With CocoaPods run `(cd ios && pod install)`. React Native 0.89 can retain a Podfile when SwiftPM is active. The `.spm-injected.json` marker in the Xcode project takes precedence.

For the Android emulator use the printed `adb reverse` command. Rebuild in Release, open the app, change JS and run `kivri deploy -p ios` or `kivri deploy -p android`.

`kivri status` reads both profiles independently. `unseen` means no reports for the selected release and period. Check the Release build and the device URL. For `staged`, reopen the app. `confirmed` counts reported launches. It says nothing about silent devices. Use `kivri status v1 -p ios --days 1 --json` for one label. A nonzero exit can still include results from the other platform. `ok` describes the read, not release health.

When the [HTTP Date](https://www.rfc-editor.org/rfc/rfc9110.html#section-6.6.1) at the management endpoint differs from the local clock by more than 20 whole seconds after allowing for the entire request, `clockWarning` gives a direction and a lower bound. Check UTC on the server, proxy and device. A proxy may have supplied the date. This hint never changes approval or expiry.

`--stop` pauses the service. Run `init` to restart. `--undo` restores unchanged app files. It can remove an intact Kivri hook while keeping unrelated changes to Xcode resources. Save edits to managed files first. The database and keys stay on disk. Refresh dependencies with the original package manager, repeat the native dependency step and rebuild.

```sh
npx --no-install kivri init --stop
npx --no-install kivri init --undo
npm install --ignore-scripts
```

### Upgrade local Staging from 0.3.0 [#upgrade-local-staging]

Run the full 1.0.0 CLI from a separate tools directory. Keep the current app checkout and its installed SDK. From the app directory set `KIVRI` to the absolute path of the new `kivri` executable. Check the version and preview the change.

```sh
"$KIVRI" --version
"$KIVRI" console --upgrade --dry-run
"$KIVRI" console --stop
```

With Staging stopped, back up the entire private directory from the preview, including keys, and any separate Console directory. Keep the backup encrypted and offline. Then run the switch. It installs the new service next to the previous one, preserves ports and keys, starts the API and checks the signed device responses. It requires the same database schema. It does not update a remote installation.

If the preview shows `connected: false` (`--json`) after `init --undo`, run just `console --upgrade` in the block below. The service stops again after verification. `kivri console` opens it without reconnecting the app. To reconnect, run `kivri init --dry-run` and then `kivri init` in the original app directory with the matching SDK. Each platform gets a new runtime. Earlier releases remain in Staging. Rebuild and then use `init --check` and `status`.

```sh
"$KIVRI" console --upgrade
"$KIVRI" init --check
"$KIVRI" status
```

Use this CLI for subsequent commands. Keep `npx` pinned to that version before returning to it. To revert before any new writes, stop the service and restore the complete original copy and matching CLI. After new writes, preserve both copies and reconcile changes first. Upgrade the mobile SDK separately with a new native build and runtime.

## Deploy from the app

After [local Staging setup](#local-staging) or connecting your own server, build the native app once. Run these commands in the app root. For a local CLI install, use `npx --no-install kivri` in place of `kivri`. The [push command](#push-a-signed-update) also works for named projects.

Check your destination before submitting a release. The plan reads the profiles and linked defaults without running Metro, signing or contacting the server. A preview builds the package and sends signed metadata for review. Neither creates a release.

```sh
kivri deploy --plan
kivri deploy -p ios -c Staging -r 5 --preview
```

Submit after checking the preview. Replace `v1` with the returned label.

```sh
kivri deploy -p ios -c Staging -r 5 -m "Fix checkout"
kivri bundle list -p ios
kivri bundle show v1 -p ios
```

- `deploy` uses the binary version and deployment in the profile. With both platforms choose `-p` or confirm with `-i` in a terminal. Each command submits one release. `-c` checks the channel exactly. For `deploy` and `bundle`, `--app` also checks the app name. Neither option changes the profile.
- On `deploy`, `-m` supplies the message, `-d` disables the new release and `-f` marks it mandatory. On `push`, `-m` still means mandatory and `-d` supplies the description. `-r` accepts 1–100, defaulting to the linked share or 100%. Independent review still applies.
- `bundle list` shows up to ten signed releases for the selected platform and deployment across runtimes. Use `--limit` for up to 100, or `ls` for full history. Use `--json` in CI.
- `kivri console` starts or reuses the installed local Console. `--check` verifies it, `--stop` preserves data. Keep local profiles out of production.

### Manage a bundle

Replace `v1` and `1` with the label and revision from `bundle show`. Local Staging includes a Console link to that revision. Sign in to view it.

```sh
kivri bundle list -p ios --search checkout
kivri bundle update v1 -p ios -r 25 --expected-revision 1 --dry-run
kivri bundle disable v1 -p ios --expected-revision 1 --dry-run
```

`--dry-run` reads history and shows the difference. To submit, remove it and confirm in the terminal. Use `--yes` with `--expected-revision` in CI. The server checks permissions and review rules on submission.

`disable` stops new delivery and leaves installed copies in place. Use `enable` to resume. `update` accepts `-r`, `-m` or `--force-update true|false`. For automatic stages use `kivri rollout`.

After two compatible releases, use [`kivri bundle compare -p ios`](/docs/comparison/) to check launch failures and sample size before expanding delivery.

### Track recovery

Check a signed release from the [connected app](#deploy-from-the-app). Omit the label to use the latest approved signed release on the selected platform.

```sh
kivri bundle recovery v1 -p ios --changes
kivri bundle recovery v1 -p ios --days 7 --group staged --json
```

The first command lists affected installations. The second returns up to 20 histories in `recovery.rows`. Select `affected`, `waiting`, `staged` or `unknown`, use `--page 2` for the next page and `--days 1` to `--days 365` for the period. A patch ready to launch may also have an earlier failure. Only `ready()` confirms [recovery](/docs/admin/#recovery-after-a-failure).

For a [failure after ready](/docs/sdk/#after-ready) query the original label even after a rollback. Use `kivri bundle recovery v2 -p ios` and `kivri bundle recovery v2 -p android`. The JSON fields `runtime` and `runtimeRecovered` count affected installations and those that confirmed a compatible signed successor in the selected window.

## Push a signed update

After [native setup](/docs/sdk/#connect-a-native-project), open the trusted app checkout. For an existing app, link your release key once. Keep the PEM outside the repository and readable only by its owner (mode 600 on Unix). Omit `-p` if only one platform is enabled.

```sh
kivri link Wallet -p ios -k ~/.wallet-keys/codepush-private.pem
```

After each JavaScript change run one command.

```sh
kivri push Wallet 1.0.0
```

The CLI builds with the local Metro installation, signs the bundle and submits it to the deployment from `nowpush.config.json`. The server assigns a label such as `v1` and applies its approval policy. **1.0.0 is the installed app version.** Omit it to use the profile version. Use `-t '1.0.x'` in place of the positional version for a compatible range.

With no rollout configured, 100% of eligible installations can receive the approved release. Use `--rollout 5` to start at 5%.

Check with `kivri push Wallet --offline` locally or `kivri push Wallet --preview` against the server. Both imply `--dry-run` and leave the release list unchanged. A server preview sends metadata and a signed proof. The CLI looks for a link first, then an exact app name and finally a server project.

- An exact app name such as `Wallet-iOS` also works. During upload or server preview an operator can use a visible [server project](/docs/projects/). The CLI matches membership, platform, deployment and deployment key. If both platforms match, choose `-p ios` or `-p android`. Each command submits one release.
- For scoped CI, offline checks and ZIP exports use the app name or a local link. A link can remember `--rollout 5` and either `--entry-file main.ts` or `--input ./prepared`. Explicit flags apply to that run only. Rebuild any saved input directory before each release.
- `kivri link` lists targets. Repeat the full link command with `--force` to replace a link. `kivri unlink Wallet -p ios` removes the reference and leaves the files intact. Links are local to the workstation. Review them after changing the checkout, deployment or server.

In CI, follow the [reviewed release guide](/docs/fingerprint/#protected-ci) before running `scripts/publish.sh`. You need a trusted native baseline, a reviewed commit and package, and an isolated signing job.

## Hermes patches

Use the same release of the server, CLI and SDK. Run `init` with a new runtime and rebuild the native app once. The standard React Native Release task on Android and the standard Xcode bundling phase on iOS save the embedded Hermes bundle locally. Keep using `kivri deploy -p ios` or `kivri push Wallet`. Preview with `--dry-run --json`. When available, `patchBytes` lists candidate sizes in bytes.

The CLI compiles with the project's Hermes compiler when it finds the embedded base. `--input` preserves your files. No base is uploaded. Protect `~/.kivri/bundles` like your build outputs. In CI, share only this directory between trusted jobs for the same project. It holds the native base and up to three recent submissions per profile. Keep the ZIP and its JSON sidecar together for `upload`.

Without a matching base, delivery can use [verified blocks](/docs/sdk/#block-reuse). For a custom build, run `node node_modules/@kivri/react-native-sdk/scripts/capture.mjs ios . path/to/main.jsbundle` from the app directory after bundling. For Android use `android` and the final `index.android.bundle`. Set `KIVRI_DELTA=0` in build and release jobs to skip capture and patch generation.

## Signing keys

For a new app, `kivri keygen Wallet-iOS` creates a pair under `~/.kivri/keys/Wallet-iOS/`. Register the public key [on the server](/docs/signed-ota/#server-and-keys). On the same machine `init` can read it automatically. Plain `keygen` writes to `~/.kivri/keys/`. Use `--out DIR` for a custom location. Back up the private key securely.

Signing uses the first configured source in this order.

1. `-k FILE` or `--kms-key-id ARN` on this command.
2. `CODEPUSH_PRIVATE_KEY_PATH` or `CODEPUSH_KMS_KEY_ID`.
3. The path or [KMS ARN](/docs/doctor/#sign-with-aws-kms) saved by `link` in `~/.kivri/projects.json`.
4. The key created by `keygen <app>`.

A missing or mismatched key stops signing. Use one signer per source. Only an explicit link saves a reference. Environment values, PEM bytes and access tokens stay out of the links file. In an initialized checkout, release, module release and signed rollback can reuse the app signer. Keep module publishing and settings keys separate.

Metro runs project code with your account's permissions. For sensitive builds, isolate the signing job and supply a reviewed bundle with `--input`. Check the expected [native fingerprint](/docs/fingerprint/) and package hash in CI.

To replace v2 with the code from v1, set `SOURCE_HASH` to the verified SHA-256 of v1. Use the command from Console with a matching CLI. Confirm the target at the prompt. A changed latest label cancels the request. Use an operator account. In an automated operator job omit `--interactive` and retain both checks. [Verify saved data](/docs/signed-ota/#saved-data) before using `--data-compatible` for undeclared formats. [Use trace](/docs/signed-ota/#incident) to find the frame first.

```sh
kivri rollback Wallet-iOS Staging --target v1 -p ios --expected-label v2 --expected-hash "$SOURCE_HASH" --interactive
```

## release-react

For a separate signing job, set `KEY_FILE` to the path of the private PEM outside the app. An initialized checkout can supply the usual defaults.

```sh
kivri release-react Wallet-iOS Staging -p ios -t 1.0.0 \
  --runtime ios-42 -k "$KEY_FILE" --out update.zip
```

`--out` saves the ZIP and its `.zip.json` sidecar. Check both before upload and set `REVIEWED_HASH` to the approved `packageHash`.

```sh
kivri upload Wallet-iOS Staging update.zip --expected-hash "$REVIEWED_HASH"
```

- `release` is an alias. `-p` selects the platform, `-t` the binary version range and `--runtime` the native build. A matching profile supplies all three defaults.
- `--input` accepts a clean bundle directory.
- `--sequence` must increase per deployment and runtime. It defaults to epoch milliseconds. `--ttl-hours` defaults to 168, maximum 2160. Expiry blocks new installs.

[First release](/docs/signed-ota/) · [Preview](/docs/preview/) · [Rollout](/docs/rollout/) · [Modules](/docs/module-release/) · [Settings](/docs/settings-review/)
