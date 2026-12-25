# Kivri

The CLI is available under the [MIT License](LICENSE). The full distribution includes a separately licensed local server and console under FSL-1.1-ALv2. See `local/NOTICE.txt` and `local/LICENSE` inside the CLI archive.

Install the [full CLI](https://www.npmjs.com/package/@kivri/cli) with Node 24. In a disposable checkout of a standard React Native npm app, preview the [local Staging setup](https://madreir.github.io/kivri/docs/cli/#local-staging).

```sh
npm install -g --ignore-scripts @kivri/cli@1.0.0
kivri init --dry-run
```

Run `kivri init` and follow the printed Release build steps. Use `init --check` to verify local Staging, `init --stop` to pause or `init --undo` to restore unchanged app files. Refresh dependencies after undo. Keep local profiles out of production. State and keys stay in `~/.kivri/local/`.

Keep the local SQLite database and its journals together in `~/.kivri/local/`. The next start checks for regular files without links and owner-only permissions on Unix. Recover a trusted copy if the state is incomplete. Never discard a journal to force a restart.

If a requested port becomes busy during setup, free it and repeat `init`. The installer reuses the prepared admin files and keys.

Use `kivri --help` for a quick start, `kivri deploy --help` for release options and `kivri help all` for every command.

`init --dry-run` reads the declared package manager, native targets and known OTA dependencies without running project scripts. In a workspace or with pnpm, Yarn or Bun, install the matching SDK in the app first. Automatic installation is limited to standalone npm apps. For a previous OTA client, keep existing binaries on the old service. Remove the old dependency, JS hook and native loader in a clean checkout before rebuilding. Review custom loaders manually. A single `1.0` in the stock template maps to `1.0.0` in the profile. Native version files stay unchanged.

For iOS, use just the method printed by the CLI. With SwiftPM run `npx --no-install react-native spm update` in the app root. With CocoaPods run `(cd ios && pod install)`. React Native 0.89 can retain a Podfile when SwiftPM is active. The `.spm-injected.json` marker in the Xcode project takes precedence.

`kivri status` reads both profiles independently. `unseen` means no reports for the selected release and period. Check the Release build and the device URL. For `staged`, reopen the app. `confirmed` counts reported launches. It says nothing about silent devices. Use `kivri status v1 -p ios --days 1 --json` for one label. A nonzero exit can still include results from the other platform. `ok` describes the read, not release health.

For a connected 0.3.0 local Staging installation run the new CLI from a separate tools directory. Preview `kivri console --upgrade --dry-run`, stop with `kivri console --stop` and back up the entire private directory offline. `kivri console --upgrade` installs the new service alongside the old one and checks signed replies. The app and SDK remain unchanged. Upgrade the SDK with a separate native build and runtime.

If you already ran `init --undo`, the upgrade leaves the app disconnected and the service stopped. Open just the service with `kivri console`. Reconnect explicitly with `kivri init --dry-run` and `kivri init` for fresh runtimes. If a local CI key has expired, replace it in local Console with the same app, Staging scope and CI role. Save it in its private platform file, then run `kivri init --check`.

## Connect a Console project

Use CLI, Console and server 1.0.0 together for `connect`. Compare versions with `kivri whoami --json`. A missing server version also requires a manual check. Use `kivri project coverage Wallet --json` to inspect the latest revision per visible deployment, runtime, binary version range and module contract. Seven-day counts include matching installations outside the rollout. Missing reports do not establish failure. Overlapping ranges may count the same installation twice.

In the Console project overview copy the login, preview and connection commands. For a terminal login use `kivri login --server "$MANAGEMENT_URL"` and paste the key at the hidden prompt. In CI inject both environment variables for each command.

`kivri connect "$PROJECT_ID" --dry-run` reads the visible Staging targets and the app's native versions. Verify both URLs, the configuration key ID and the revision independently. Apply with `--server`, `--device-server`, `--config-key-id` and `--revision` from the reviewed Console command. For new, unsigned apps an administrator can use `--register` with the displayed revision. The CLI keeps the independent signing keys under `~/.kivri/keys`. Back them up privately. Rebuild once and use `deploy -p ios -c Staging` or `-p android`. Keep manual `init` for custom hosts, production, module policies and changes to existing profiles.

## Deploy from the app

After setup and a native rebuild, run `deploy`, `bundle` and `console` in the trusted app root. You can also [push a signed update](#push-a-signed-update) by project name.

```sh
kivri console
kivri deploy --plan
kivri deploy -p ios -c Staging -r 5 -m "Fix checkout" --preview
kivri deploy -p ios -c Staging -r 5 -m "Fix checkout"
kivri bundle list -p ios
kivri bundle show v1 -p ios
```

The plan reads targets and linked defaults without running Metro, signing or contacting the server. Preview checks signed metadata. Only the fourth command submits an update. Use the returned label in place of v1. A protected release still needs independent review.

One release targets one platform. Choose `-p` or use `-i` to confirm interactively. When specified, `-c` must match the deployment and `--app` must match the app in the selected profile. Both checks work on `bundle` too. On deploy, `-m` sets the message, `-f` marks the release mandatory and `-d` disables it. Push keeps its old flags. Use `--json` for CI and `kivri console --stop` to stop local Staging without losing data.

### Manage a bundle

Replace `v1` and `1` with the label and revision from `bundle show`. Local Staging includes a Console link to that revision. Sign in to view it.

```sh
kivri bundle list -p ios --search checkout
kivri bundle update v1 -p ios -r 25 --expected-revision 1 --dry-run
kivri bundle disable v1 -p ios --expected-revision 1 --dry-run
```

`--dry-run` reads history and shows the difference. To submit, remove it and confirm in the terminal. Use `--yes` with `--expected-revision` in CI. The server checks permissions and review rules on submission.

`disable` stops new delivery and leaves installed copies in place. Use `enable` to resume. `update` accepts `-r`, `-m` or `--force-update true|false`. For automatic stages use `kivri rollout`.

### Compare launches

```sh
kivri bundle compare -p ios
kivri bundle compare v42 v41 -p ios --days 14 --json
```

The first command compares the latest signed bundle with its previous approved match on this platform, runtime and binary range. Pending or rejected candidates require an explicit choice of another bundle. For two labels, put the candidate first. For one label, the baseline is automatic. Check the sample before expanding delivery. A complete report is available under `comparison` in JSON. Without a matching pair the CLI reports the reason.

### Track recovery

```sh
kivri bundle recovery v1 -p ios
kivri bundle recovery v1 -p ios --days 7 --group staged --json
```

Omit the label for the latest approved signed release. Choose `--group affected`, `waiting`, `staged` or `unknown`. Use `--page 2` for the next 20 installations. JSON includes the timeline in `recovery.rows`. For a reported failure after ready, query the affected label even after rollback. Only a higher compatible signed release confirmed by the same installation counts. JSON includes `runtime` and `runtimeRecovered` inside `recovery`. Use the matching server and SDK with automatic startup checks for delivery failures.

## Push a signed update

After `init` and a native build, [log in](#profiles-settings-and-audit) and run this once in your trusted app checkout. Use the existing release PEM outside the app. On Unix it must be readable only by its owner.

```sh
kivri link Wallet -p ios -k ~/.wallet-keys/codepush-private.pem
```

For each JS update, run this command.

```sh
kivri push Wallet 1.0.0
```

The version targets the installed binary. Omit it to use `appVersion` from `nowpush.config.json`. Metro builds the bundle and the CLI verifies the profile and signature before submitting it. The server assigns the release label and applies its review policy.

- Use `push Wallet --offline` to check locally, or `push Wallet --preview` for a server preview. Both imply `--dry-run`. The default rollout for direct pushes is 100%. Add `--input prepared`, `--rollout 5`, `-t 1.0.x` or `--out update.zip` as needed. Pass a range instead of a positional version.
- The exact initialized app name works without a link. An operator can also use a visible server project name for preview or upload. Use a link or the app name in scoped CI, offline or when exporting. Choose `-p ios` or `-p android` if both match.
- `link` lists local targets. `link Wallet --force` replaces the selected local defaults. `unlink Wallet` removes the reference and preserves the PEM. Links in `~/.kivri/projects.json` contain checkout and key paths or a KMS ARN. They contain no tokens or PEM bytes.
- For a new app, `keygen Wallet-iOS` creates a private directory under `~/.kivri/keys/Wallet-iOS/`. Register `codepush-public.pem` with `app signing`. On this machine `init` finds the named public key and signing uses the corresponding private key. Use separate keys per app. Plain `keygen` writes to `~/.kivri/keys/`. Use `--out DIR` to choose another location.
- Signing checks the explicit `-k` or `--kms-key-id` first, then `CODEPUSH_PRIVATE_KEY_PATH` or `CODEPUSH_KMS_KEY_ID`, then the linked signer and finally the named key. It checks the public pin before signing. Keep team keys separate for `module publish`.

## CI and release controls

If the project has several targets, flavors or a computed version, supply the verified numeric version to `init` with `-t 1.0.0`. In the protected native job, use the actual [.app version](https://developer.apple.com/documentation/bundleresources/information-property-list/cfbundleshortversionstring) or [APK version name](https://developer.android.com/tools/apkanalyzer). Set `APP` to the Release .app directory and `APK` to the Release APK.

```sh
KIVRI_IOS_VERSION="$(plutil -extract CFBundleShortVersionString raw -o - "$APP/Info.plist")" &&
  kivri baseline -p ios --project-dir ./mobile --built-version "$KIVRI_IOS_VERSION" --out "$KIVRI_IOS_BASELINE"

KIVRI_ANDROID_VERSION="$(apkanalyzer manifest version-name "$APK")" &&
  kivri baseline -p android --project-dir ./mobile --built-version "$KIVRI_ANDROID_VERSION" --out "$KIVRI_ANDROID_BASELINE"
```

`--built-version` accepts `1.0` as `1.0.0`. It must match `appVersion` and any unambiguous source declaration. This flag resolves only a version warning in `baseline`. It cannot override a PR check or a change to native inputs. Do not remove a flavor suffix to force a match. Keep the matching artifact alongside each protected baseline.

Create a **trusted baseline** after native integration and dependency installation in the verified binary build. Keep the references outside the app checkout. With the same CLI and dependency tree, inspect each PR without keys. Use the actual commit and a separate clean Release bundle directory. Keep source maps outside it.

```sh
kivri baseline -p ios --project-dir ./mobile --out "$KIVRI_BASELINE"
kivri check -p ios --project-dir ./mobile --baseline "$KIVRI_BASELINE" \
  --change fix --commit "$KIVRI_COMMIT" --input ./prepared --rollout 10 --json
```

Only `ota` exits zero. `rebuild` lists changed native input groups or a change that belongs in the store. `unknown` requires more evidence. Classify `fix`, `assets`, `feature` or `native` after reviewing the diff. The scanner cannot validate custom build inputs, channel eligibility or the provenance of the binary by itself.

Have an independent reviewer check the commit, package, audience and settings. Pin the returned `review` outside the candidate as `KIVRI_REVIEW`. The protected helper requires `KIVRI_BASELINE`, `KIVRI_CHANGE`, a full `KIVRI_COMMIT` (defaults to `GITHUB_SHA` or `CI_COMMIT_SHA`) and a signer. Run trusted CLI code in an isolated job against a read-only app checkout. Set `PROJECT=Wallet-iOS PROJECT_DIR=./mobile KIVRI_EXPORT=update.zip` and run `bash scripts/publish.sh --input ./prepared`. Pass the ZIP and original JSON to a separate uploader. Supply the returned `exportHash` independently to `kivri upload Wallet-iOS Staging update.zip --expected-export "$EXPORT_HASH"`. This checks both files and the first destination. Without `KIVRI_EXPORT` the helper also needs management credentials for direct submission.

The protected workflow applies to ordinary signed bundles. Use the reviewed lock and policy for module releases. Local Metro inherits only standard OS paths, locale and runtime variables. Use a prepared bundle for projects requiring additional variables. A scoped CI key can preview and submit artifacts. For promotion, rollback, rollout changes or settings, use a separate operator. An automatic plan with no explicit `autoLimit` stops expansion at its first step.

Set `CODEPUSH_SERVER_URL` to your HTTPS management URL and inject `CODEPUSH_ACCESS_KEY` from your secret manager. Use a scoped key in CI and keep the release signing job separate from uploads.

```sh
kivri doctor Wallet-iOS Staging -p ios --json
kivri release Wallet-iOS Staging -p ios -t 1.0.x --runtime ios-42 \
  --input ./prepared -k "$RELEASE_PRIVATE_PEM" --dry-run --preview --json
kivri whoami --json
kivri ls Wallet-iOS Staging --json
kivri promote Wallet-iOS Staging Production --rollout 1 --expected-hash "$STAGED_HASH"
kivri rollout Wallet-iOS Production v1 --set '{"enabled":true,"minDevices":50}'
kivri analytics Wallet-iOS Production --days 7 --json
kivri compare Wallet-iOS Production --label v42 --baseline v41 --json
```

Production requires a separate identity to approve the latest revision. Review the hash, scope and rollout first. Run `kivri review Wallet-iOS Production v1 approve --revision 2` with the actual revision. Keep private keys off the server.

Use `--dry-run --offline` to validate a prepared bundle locally. With `--preview` the server receives metadata, a signed proof and optional synthetic profiles. Neither mode uploads a ZIP. Use `--out update.zip` in a separate signing job to produce a ZIP and JSON sidecar. Upload both with `kivri upload Wallet-iOS Staging update.zip --expected-hash "$REVIEWED_HASH"`. Pin the reviewed package hash from the dry run in a protected job.

For AWS KMS, supply the dedicated RSA key ARN with `--kms-key-id` and omit the private key path. This requires AWS CLI v2. A dry run only calls KMS when explicitly allowed with `--allow-kms-sign`.

To replace v2 with the code from v1, set `SOURCE_HASH` to the verified SHA-256 of v1. Use the command from Console with a matching CLI. Confirm the target at the prompt. A changed latest label cancels the request. Use a separate operator identity. For automation retain both checks, omit `--interactive` and add `--data-compatible` only after manually testing recent saved data if signed declarations are missing. A known mismatch requires a corrective release.

With a prepared bundle, pass `--data-version 2 --reads-data 1..3` only if it writes format 2 and reads 1 through 3. Use `--source-map "$PRIVATE_MAP"` for the final JS map or composed Hermes map from that exact build. Keep the map outside the bundle. Include the same options in review and signing. Run `kivri trace v2 -p ios --expected-hash "$PACKAGE_HASH" --source-map "$PRIVATE_MAP" --offset 129828 --json` for a zero-based Hermes offset. For JS pass one-based `--line 40 --column 7` instead. Use `kivri bundle recovery v2 -p ios --changes` to compare the latest failure with recent flag changes. Timing alone does not establish cause.

```sh
kivri rollback Wallet-iOS Staging --target v1 -p ios --expected-label v2 --expected-hash "$SOURCE_HASH" --interactive
```

## Start a paused release with a plan

Submit from the linked app, then use an operator credential for the start. Check the latest paused label and revision in history before substituting them below. A conflict requires another review of the current state. Protected changes still need approval.

```sh
npx --no-install kivri deploy -i -p ios --app Wallet-iOS -c Staging --rollout 5 --disabled
kivri rollout Wallet-iOS Staging v2 start --revision 1 --set \
  '{"enabled":true,"steps":[5,25,100],"autoLimit":25,"minDevices":50,"intervalMinutes":30,"failurePercent":2}'
```

The 30-minute interval starts once 50 distinct installations have reported. Failure thresholds can stop delivery before the interval ends. Expansion beyond 25% requires additional approval. [Monitor the stage](../site/src/content/docs/docs/rollout.md#start-paused-and-monitor-a-stage).

## Hermes patches

With the matching SDK and server, run `init` for a new runtime and rebuild the native app. Standard React Native Release builds save the embedded bytecode locally. Keep using `kivri deploy -p ios`. Check candidate patch sizes with `--dry-run --json` in `patchBytes`. A prepared `--input` remains byte-for-byte unchanged.

Protect `~/.kivri/bundles` like your app artifacts. It contains the embedded bundle and up to three recent submissions per profile. In CI, share only this directory between trusted jobs for the same project. Keep the ZIP and sidecar together when using `upload`. Set `KIVRI_DELTA=0` during build and release to skip capture and patch generation. Without a compatible base, block delivery still works.

The CLI uses `@hot-updater/bsdiff` 1.2.10 for local generation. Its `NOTICE.md` includes the notices for the bundled WebAssembly components. Keep them with the dependency when redistributing it.

## Native compatibility

For an optional launch check, add `--delivery push,startup,foreground` to `init` with a fresh runtime and rebuild once. Choose any subset of the three triggers, or `--delivery none` for manual downloads. Android's generated Release host requires Hermes and the New Architecture. Run `doctor` to check the profile, installed SDK and native loader.

Use `createNativeClient` once per JS runtime. Wait for `useLaunch(client, AppState)` before showing the app. Call `useOTA(client, healthy, AppState)` with `healthy` true only after a usable render. For push, forward the data object to `client.handlePush(data)` from your messaging handler. A startup check waits up to two seconds when there is no staged patch.

Repeat `init` with the same runtime to change triggers in the app profile. Ship that profile with the JS bundle. Omitting `--delivery` preserves the platform's selection across runtime upgrades. Profiles without a delivery field retain the original next-start loader and `useOTA(client, healthy)`.

After `init` and native dependency installation, run `kivri fingerprint -p ios --record` on the binary checkout. Use `-p android` for Android. The platform profile pins the digest for `doctor` and package builds. A native change requires a new runtime and binary.

For CI, save `kivri fingerprint -p ios` with the shipped binary. Pass that protected digest via `--expected-fingerprint "$NATIVE_SHA256"` to `doctor` and `release`, including dry runs and exports. Keep the native checkout available when packaging a prepared bundle. Existing profiles can opt in with `--record`.

## Profiles, settings and audit

Set both environment variables together. A partial override fails before making an HTTP request. Keep the saved login on a private workstation only.

```sh
kivri fingerprint -p ios --project-dir ./mobile --json
kivri settings Wallet-iOS Production --due-soon
kivri experiment Wallet-iOS Production newHome --json
```

Record the fingerprint with `--record` at binary build time, after native dependency installation. Use `--revision 0` for a new setting and the current revision for updates and removal. A conflict requires a fresh read.

For a local login, pipe the token from your secret manager to `kivri login --server https://admin.example.org/api --key-stdin`. The token stays out of command history. The CLI verifies identity and saves only the URL in `~/.kivri.json` (0600). Commands prompt again when needed. Rotate credentials from old files and repeat login. Use environment injection in CI.

### Protected settings

Ask an admin to enable settings review on the deployment or enforce it centrally. Use the live revision when proposing changes. Use the proposal's own revision for review. A different identity must decide.

```sh
kivri settings Wallet-iOS Stage quickPay --revision 0 --require-review \
  --set '{"kind":"flag","value":true,"fallback":false,"rollout":5}'
kivri setting-history Wallet-iOS Stage quickPay --status pending
kivri setting-history Wallet-iOS Stage --id "$CHANGE_ID"
kivri setting-decide Wallet-iOS Stage "$CHANGE_ID" approve --revision 0
```

`setting-disable` switches to the existing fallback. `setting-restore` requests a new revision. For global audit access use `kivri audit --export audit.ndjson`. To continue a partial export pass `--resume`.

## Independently versioned modules

An admin registers the runtime policy with platform, mode, host contract, owners and team public keys. Keep the approved `policy.json` in your repo. Choose `bundle` for signed input receipts and one final bundle. Choose `split` for a new native runtime with a plain JS host. Here is a split example. Run the steps in separate jobs with scoped credentials.

```sh
# Team publisher
kivri module publish Wallet-iOS Stage training --runtime ios-split-1 \
  --policy @policy.json --file training.js --version 1.0.0 \
  --requires '{"host":"^1"}' -k "$PRACTICE_PRIVATE_PEM"

# Registry reader
kivri module plan Wallet-iOS Stage --runtime ios-split-1 \
  --set '{"training":"1.0.0"}' --out lock.json
kivri module fetch Wallet-iOS Stage --runtime ios-split-1 \
  --policy @policy.json --lock @lock.json --out signed

# App signer with the reviewed lock, public policy and local inputs
kivri module release Wallet-iOS Stage --runtime ios-split-1 \
  --policy @policy.json --lock @lock.json --input build/host --artifacts signed \
  -t 2.0.0 --sequence 1 --rollout 5 -k "$RELEASE_PRIVATE_PEM" --out update.zip
```

Choose a sequence higher than every previous candidate. Upload the ZIP and sidecar, collect each required owner vote with `module approve`, then use `review` with an independent identity. A team can decline a pending change with `module reject`. Read the current revision before every decision. For selective rollback replace `--set` on the plan with `--name training --label v1` and sign the new set. This preserves the other current versions.
