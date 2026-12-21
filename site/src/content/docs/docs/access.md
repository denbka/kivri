---
title: Access and key rotation
description: Separate operator, reviewer and CI access. Pin and rotate public keys.
---

## Personal keys

Use the bootstrap token only to set up access. Issue one identity per person or service. Store returned credentials privately. [Corporate sign-in](/docs/identity/) can assign the same roles.

| Role | Access |
| --- | --- |
| `viewer` | Read deployments and analytics |
| `operator` | Publish, change settings and rollout |
| `approver` | Review another person’s changes |
| `ci` | Publish within scope, no approval or key management |
| `admin` | Global administration |

```sh
rovi keys create operator --role operator \
  --scope '{"app":"Wallet-iOS","deployments":["Staging","Production"]}'
rovi keys create reviewer --role approver \
  --scope '{"app":"Wallet-iOS","deployments":["Staging","Production"]}'
rovi keys create build --role ci \
  --scope '{"app":"Wallet-iOS","deployments":["Staging","Production"]}'
```

Add `teams` to restrict module publishing or owner votes. Give the final reviewer deployment-wide access. Rotation with `keys rotate` invalidates the old token immediately.

### Export audit records

Use an unscoped identity and independent storage. Resume an interrupted export toward older records. Deduplicate by ID.

```sh
rovi audit --limit 500 --export audit.ndjson
rovi audit --export audit.ndjson --resume
rovi audit --after "$PREVIOUS_NEWEST_ID" --export recent.ndjson
```

## Pin configuration responses

Generate a distinct RSA key pair outside the app with `rovi keygen --out ~/.config-keys`. Mount the private PEM read-only at `CONFIG_SIGNING_KEY_FILE` or inject `CONFIG_SIGNING_KEY_BASE64`. Verify the public fingerprint independently and pass the public PEM path to `init --config-public-key`.

Once clients are ready, set `REQUIRE_SIGNED_CONFIG=true`. Each request needs a fresh nonce. Signed values expire after five minutes. [Refresh](/docs/settings-review/#refresh-on-active-devices) before expiry.

## Rotate a release key

Ship a binary trusting both keys before switching. Use `--keep-previous` for planned overlap. Retire the prior key only after adoption and remove it from the next build. If compromised, skip overlap and ship a new trust root and runtime. Server changes cannot revoke a key in an installed app.

```sh
rovi app signing Wallet-iOS --public-key next.pem --keep-previous
```

Only after clients have switched to the new key, run the retirement command.

```sh
rovi app signing Wallet-iOS --retire-previous
```

For configuration keys, use `init --previous-config-public-key old.pem` alongside the new primary key. Switch the signer after adoption, then remove the prior pin in another build.
