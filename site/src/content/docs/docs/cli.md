---
title: CLI reference
description: Connect to the management API and prepare a signed release.
---

## Install and log in

The [`@kivri/cli`](https://www.npmjs.com/package/@kivri/cli) package provides the `kivri` command. Install it from npm with Node 24. For a local login pipe your key from a secret manager to `kivri login --server https://admin.example.org/api --key-stdin`. The CLI saves plaintext credentials in `~/.kivri.json` with mode 600.

Upgrading from 0.1.0? Stop the old local service with the previous CLI before switching. Run `kivri login` and `kivri link` again for your existing server. Kivri stores credentials in `~/.kivri.json` and local projects in `~/.kivri/`. It leaves the old files and keys untouched. Keep your original signing keys.

```sh
npm install -g --ignore-scripts @kivri/cli@0.1.3
kivri --version --json
kivri --help
kivri push --help
kivri help all
kivri module --help
```

In CI set both `CODEPUSH_SERVER_URL` (private management URL) and `CODEPUSH_ACCESS_KEY` ([scoped key](/docs/access/)). Check the identity with `kivri whoami`. Never log key creation or rotation output.

## Local Staging

Use Node 24 and a disposable copy of a standard React Native npm app with one registration in `index.js`, a Swift or Kotlin host and no existing OTA profile. The npm package includes Console, the server and the SDK. For an offline copy of the package, download `kivri-cli-0.1.3.tgz` from [GitHub Releases](https://github.com/madreir/kivri/releases/tag/v0.1.3) and verify it against `SHA256SUMS`. The CLI and SDK use MIT. The bundled server and Console retain FSL 1.1.

```sh
npm install --save-dev --ignore-scripts @kivri/cli@0.1.3
npx --no-install kivri init --dry-run
npx --no-install kivri init
npx --no-install kivri init --check
```

Inspect the planned files first. The installer configures the SDK, native loader and local Staging profile. It starts separate loopback ports for Console and devices. Keep the keys and database in `~/.kivri/local/`. Never ship the test profile. For custom hosts or a custom readiness check, use the manual SDK setup.

If the port you chose becomes busy during installation, free it and run `init` again. The installer reuses the prepared Console files and keys.

Run `pod install` in `ios/` for the simulator. For an Android emulator run the printed `adb reverse` command. Rebuild in Release, change some JS and use the printed push command for one platform. Choose `-p ios` or `-p android` when both are present. Reopen the app to test the update.

Use `--stop` to pause and repeat `init` to restart. To disconnect, use `--undo` and refresh dependencies. Undo refuses to overwrite edits to managed files. Save those changes first. Both operations preserve the database and keys.

```sh
npx --no-install kivri init --stop
npx --no-install kivri init --undo
npm install --ignore-scripts
```

## Deploy from the app

**Source build.** The npm release 0.1.3 uses [push](#push-a-signed-update). For these commands, run `npm run pack:release` in the Kivri checkout after installing dependencies. Install the resulting CLI archive from `artifacts/` in a disposable app instead of the npm version. Follow [Local Staging](#local-staging) and rebuild the native app. Run the local executable with `npx --no-install kivri` or use the matching global CLI.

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

With the [source build](#deploy-from-the-app), check a signed release in the connected app. Omit the label to use the latest approved signed release on the selected platform.

```sh
kivri bundle recovery v1 -p ios
kivri bundle recovery v1 -p ios --days 7 --group staged --json
```

The first command lists affected installations. The second returns up to 20 histories in `recovery.rows`. Select `affected`, `waiting`, `staged` or `unknown`, use `--page 2` for the next page and `--days 1` to `--days 365` for the period. A patch ready to launch may also have an earlier failure. Only `ready()` confirms [recovery](/docs/admin/#recovery-after-a-failure).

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

In a protected CI job, `PROJECT=Wallet-iOS PROJECT_DIR=./mobile bash scripts/publish.sh` uses the app profile. Supply the HTTPS management URL, scoped access key and PEM path or KMS ARN in the environment. The script retains its own 10% default. Change it with `ROLLOUT`. Existing jobs using `APP` and the full target still work.

## Hermes patches

With the matching server, CLI and SDK built from source, run `init` for a new runtime and rebuild the native app once. The standard React Native Release task on Android and the standard Xcode bundling phase on iOS save the embedded Hermes bundle locally. Keep using `kivri deploy -p ios` or `kivri push Wallet`. Preview with `--dry-run --json`. When available, `patchBytes` lists candidate sizes in bytes.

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
