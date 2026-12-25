---
title: Native fingerprint
description: Detect native changes before signing a JavaScript update.
---

After [init](/docs/sdk/) and installation of native dependencies, record the fingerprint for each platform you ship. Commit the resulting `nativeFingerprint` in `nowpush.config.json` with the binary sources.

```sh
kivri fingerprint -p ios --record
kivri fingerprint -p android --record
```

[Doctor](/docs/doctor/) and `release` verify the saved value even with `--input`. In CI keep a separate copy from the trusted binary job and pass it as `--expected-fingerprint`. Use the same CLI and dependency versions.

On mismatch, restore the original inputs or run `init` with a new runtime and ship a new binary. Repeating `--record` cannot overwrite a mismatch.

## Protected CI [#protected-ci]

You can check a PR without a server or a signing key. Run the same pinned CLI in each job. Keep the two platform baselines with the trusted native builds, outside the mobile checkout. Create them **only** after verifying the native inputs, exact app version, loader, runtime and separate release and settings public keys. Use a fresh filename for each binary.

```sh
kivri baseline -p ios --project-dir ./mobile --out "$KIVRI_BASELINE"
kivri check -p ios --project-dir ./mobile --baseline "$KIVRI_BASELINE" --change fix --json
```

Run the first command in the native build job. Run the second in a clean, self-contained checkout of the candidate with dependencies installed and the released profile. The check never runs Metro or project scripts.

- `ota` means the tracked inputs still match and the author classified a fix or asset change. A human must still verify the change against the distribution rules.
- `rebuild` names the changed input groups or routes new functionality and native changes through the store. Review `host`, `build`, `dependencies`, `sdk`, `codegen`, `linking` and `profile`.
- `unknown` means the evidence is missing or unsafe. Restore the original inputs. Both blocking results exit with code 1.

The static scan cannot see all custom build tools, environment overrides, transitive native dependencies or JS behavior. Check those separately. A digest does not prove which inputs were compiled into the binary. Preserve build provenance. Never regenerate the baseline from the PR.

### Version from the built app [#built-version]

If the project has several targets, flavors or a computed version, supply the verified numeric version to `init` with `-t 1.0.0`. In the protected native job, use the actual [.app version](https://developer.apple.com/documentation/bundleresources/information-property-list/cfbundleshortversionstring) or [APK version name](https://developer.android.com/tools/apkanalyzer). Set `APP` to the Release .app directory and `APK` to the Release APK. Use the command for that platform in place of the first command above.

```sh
KIVRI_IOS_VERSION="$(plutil -extract CFBundleShortVersionString raw -o - "$APP/Info.plist")" &&
  kivri baseline -p ios --project-dir ./mobile --built-version "$KIVRI_IOS_VERSION" --out "$KIVRI_IOS_BASELINE"

KIVRI_ANDROID_VERSION="$(apkanalyzer manifest version-name "$APK")" &&
  kivri baseline -p android --project-dir ./mobile --built-version "$KIVRI_ANDROID_VERSION" --out "$KIVRI_ANDROID_BASELINE"
```

`--built-version` accepts `1.0` as `1.0.0`. It must match `appVersion` and any unambiguous source declaration. This flag resolves only a version warning in `baseline`. It cannot override a PR check or a change to native inputs. Do not remove a flavor suffix to force a match. Keep the matching artifact alongside each protected baseline.

## From review to upload [#reviewed-release]

Build Release with no signing credentials. Keep source maps private outside `prepared`. Use the full hash of the checked-out commit. Pick `fix` or `assets` only after reviewing the diff. Repeat the same rollout and deployment list in the signing job.

```sh
kivri check -p ios --project-dir ./mobile --baseline "$KIVRI_BASELINE" --change fix \
  --input ./prepared --commit "$KIVRI_COMMIT" --allow-deployments Production --rollout 10 --json
```

Check the build provenance, commit, `packageHash`, target, audience and rollout. A separate reviewer supplies the resulting `review` as protected `KIVRI_REVIEW`. Reading it from the candidate itself removes this protection. The protected job recomputes the receipt. Use trusted tools outside the checkout and never execute its scripts with credentials. Set `KIVRI_BASELINE` to the protected reference path, `KIVRI_CHANGE=fix` and `KIVRI_COMMIT` to the reviewed SHA. The last variable defaults to `GITHUB_SHA` or `CI_COMMIT_SHA`. The signing job receives only the release PEM path or KMS ARN.

When using a [private source map or saved data declaration](/docs/signed-ota/#incident), add the same `--source-map`, `--data-version` and `--reads-data` arguments as applicable to `check` and `scripts/publish.sh`. The review binds the map hash and data declaration.

```sh
PROJECT=Wallet-iOS PROJECT_DIR=./mobile ALLOW_DEPLOYMENTS=Production ROLLOUT=10 \
  KIVRI_EXPORT=update.zip bash scripts/publish.sh --input ./prepared
```

Send the original ZIP and JSON to an independent uploader. Pass `exportHash` separately from the signing job in a trusted channel. The uploader gets `CODEPUSH_SERVER_URL` over HTTPS and a scoped `CODEPUSH_ACCESS_KEY`.

```sh
kivri upload Wallet-iOS Staging update.zip --expected-export "$EXPORT_HASH"
```

The export hash checks both files and the first destination. With no `KIVRI_EXPORT` the helper uploads directly with the management credential. The default rollout for the helper and `check` is 10%. A direct `push` without a saved default uses 100%. The helper controls this CI path only. Restrict key access to reviewed jobs. Enforce independent approval on the server.

For a short tester preview, sign for a separate Staging binary with `--ttl-hours 24` in **both** jobs and omit `--allow-deployments`. Install on test devices and check `kivri status -p ios`. Expiration stops acceptance of a new download. It cannot remove a confirmed installation. `--preview` checks metadata only. An operator may promote an approved artifact only to a signed destination inside the same trust boundary. For other keys or runtimes, prepare and sign an independent release.

## Moving from CodePush [#codepush]

Keep existing binaries on the original service. Remove the old dependency, loader and JS hook in a clean branch. Install Kivri with new keys and runtime, rebuild once, then test on both platforms with strict delivery. Stop new offers in the affected environment if needed. Keep both services isolated until the old binaries are retired. Returning the native loader requires another binary.
