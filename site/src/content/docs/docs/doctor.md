---
title: CLI checks and AWS KMS
description: Check the native loader, runtime and public keys before signing.
---

Run from the app root. Supply the paths to the public PEM files. `--strict` treats warnings as errors. Review custom hosts and build-time version substitutions manually.

```sh
kivri doctor
kivri doctor Wallet-iOS Staging -p ios -t 1.0.0 --runtime ios-42 \
  --public-key "$RELEASE_PUBLIC_PEM" --config-public-key "$CONFIG_PUBLIC_PEM" \
  --strict --json
```

If the version is ambiguous, compare the [built app](/docs/fingerprint/#built-version) with the profile. `doctor` does not run build scripts or the [installed loader](/docs/sdk/#installed-version).

## Validate a package locally

Place `main.jsbundle` or `index.android.bundle` and assets in `prepared`. Use the [app signing key](/docs/cli/#signing-keys) stored outside the project. Check `packageHash`, `signingKeyId` and warnings. The temporary ZIP is removed.

```sh
kivri push Wallet-iOS 1.0.0 --input ./prepared --offline --json
```

## Preview a rollout

Use [server preview](/docs/preview/) to test eligibility before upload.

## Sign with AWS KMS

Use AWS CLI v2 with `kms:GetPublicKey` and `kms:Sign` on a dedicated RSA signing key. Register and pin its public key. Set `KEY_ARN` to the full key ARN, unset `CODEPUSH_PRIVATE_KEY_PATH` and omit `-k`.

**`--allow-kms-sign` performs a real signing operation even in a dry run.** It cannot be used with `--offline`.

```sh
kivri push Wallet-iOS 1.0.0 --input ./prepared --kms-key-id "$KEY_ARN" --dry-run --allow-kms-sign
```

For an offline rollback artifact, replace `v41` with the trusted label. Signing still calls KMS.

This example assumes compatible signed formats. If declarations are missing, [check saved data](/docs/signed-ota/#saved-data) before adding `--data-compatible`. The operator must be able to read current history.

```sh
kivri rollback Wallet-iOS Staging --target v41 --kms-key-id "$KEY_ARN" --out rollback.jwt
```
