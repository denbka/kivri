---
title: Access and key rotation
description: Separate operator, reviewer and CI access. Pin and rotate public keys.
---

## Personal keys

Use the bootstrap token only to set up access. Issue one identity per person or service. Store returned credentials privately. [Corporate sign-in](/docs/identity/) can assign the same roles. New personal and CI keys created through the API expire in 30 days by default, with a maximum of 90 days. Rotation never extends expiry. Rotating a legacy permanent key gives it 30 days. Inventory and revoke unused keys separately. After verifying another administrator, remove `ADMIN_ACCESS_KEY`, set `DISABLE_BOOTSTRAP_KEY=true` and restart the API.

| Role | Access |
| --- | --- |
| `viewer` | Read deployments and analytics |
| `operator` | Publish, change settings and rollout |
| `approver` | Review another person’s changes |
| `ci` | Preview and submit releases and modules within scope. Use a separate operator to promote, roll back or edit settings, integrations and rollout. |
| `admin` | Global administration |

```sh
kivri keys create operator --role operator \
  --scope '{"app":"Wallet-iOS","deployments":["Staging","Production"]}'
kivri keys create reviewer --role approver \
  --scope '{"app":"Wallet-iOS","deployments":["Staging","Production"]}'
kivri keys create build --role ci \
  --scope '{"app":"Wallet-iOS","deployments":["Staging","Production"]}'
```

Add `teams` to restrict module publishing or owner votes. Give the final reviewer deployment-wide access. Rotation with `keys rotate` invalidates the old token immediately.

### Export audit records

Use an unscoped identity and independent storage. Resume an interrupted export toward older records. Deduplicate by ID.

```sh
kivri audit --limit 500 --export audit.ndjson
kivri audit --export audit.ndjson --resume
kivri audit --after "$PREVIOUS_NEWEST_ID" --export recent.ndjson
```

## Pin configuration responses

Generate a distinct RSA key pair outside the app with `kivri keygen --out ~/.config-keys`. Mount the private PEM read-only at `CONFIG_SIGNING_KEY_FILE` or inject `CONFIG_SIGNING_KEY_BASE64`. Verify the public fingerprint independently and pass the public PEM path to `init --config-public-key`.

Use one unencrypted RSA private key (2048 bits or more) in PKCS#8 or PKCS#1 PEM format. Encode the entire PEM with standard Base64 for the environment variable. Replace the file during rotation. A file with both keys will stop startup. For `production:check -- --restricted`, use a private regular file owned by the account running the check (0600, no links). If your secret manager rotates symlinks, verify the mounted content separately and check the matching public key.

The server defaults to `REQUIRE_SIGNED_CONFIG=true`. Each request needs a fresh nonce. Signed values expire after five minutes. [Refresh](/docs/settings-review/#refresh-on-active-devices) before expiry.

## Rotate a release key

Ship a binary trusting both keys before switching. Use `--keep-previous` for planned overlap. Retire the prior key only after adoption and remove it from the next build. If compromised, skip overlap and ship a new trust root and runtime. Server changes cannot revoke a key in an installed app.

```sh
kivri app signing Wallet-iOS --public-key next.pem --keep-previous
```

Only after clients have switched to the new key, run the retirement command.

```sh
kivri app signing Wallet-iOS --retire-previous
```

For configuration keys, use `init --previous-config-public-key old.pem` alongside the new primary key. Switch the signer after adoption, then remove the prior pin in another build.

## Report a security incident [#security-incident]

Notify the installation owner and pause the affected rollouts. Preserve audit entries and the binary, runtime, update hash, revision and key ID. Check suspended and offline devices separately. A pause cannot replace an installed bundle. Before restoring traffic, [verify the destination](/docs/operations/#restore-state) and account for revocations since the backup.

To report a product issue privately, follow `SECURITY.md` in the kit. Use **Report a vulnerability** on the [repository security page](https://github.com/madreir/kivri/security) when available. Keep access credentials, real bundles, source maps, identifiers and production logs out of the report.
