---
title: Release one module
description: Sign a team artifact, review the complete set and roll back one version.
---

This [split delivery](/docs/modules/) example uses a fresh runtime. Give publishers, owners and the final reviewer [separate identities](/docs/access/). Use distinct keys for teams, app releases and configuration.

## 1. Register trusted keys

As administrator save `policy.json` with the team’s verified public PEM. Keep a reviewed copy in CI. The platform, mode and contract are fixed for the runtime.

```json
{
  "platform": "ios",
  "mode": "split",
  "contract": "1.0.0",
  "hostTeam": "platform",
  "modules": {
    "training": { "team": "practice", "publicKey": "TEAM_PUBLIC_PEM" }
  }
}
```

```sh
kivri module policy Wallet-iOS Staging --runtime ios-split-1 \
  --policy @policy.json --revision 0
kivri module ls Wallet-iOS Staging
kivri module status Wallet-iOS Staging --runtime ios-split-1
```

## 2. Sign the team artifact

Supply `training.js` as CommonJS. Sign in the team job and upload with a scoped key. Versions and signatures are immutable. Declare dependency ranges in `--requires`.

```sh
kivri module publish Wallet-iOS Staging training --runtime ios-split-1 \
  --policy @policy.json --file training.js --version 1.0.0 \
  --requires '{"host":"^1"}' -k "$PRACTICE_PRIVATE_PEM" --out training.json
kivri module upload Wallet-iOS Staging --runtime ios-split-1 \
  --policy @policy.json --artifact @training.json
```

## 3. Check and sign the complete set

```sh
kivri module plan Wallet-iOS Staging --runtime ios-split-1 \
  --set '{"training":"1.0.0"}' --out lock.json
```

Check the approved base, policy digest, exact versions and proof hashes in `lock.json`. Build the host in a clean directory. Use a sequence above all earlier releases, including rejected ones.

```sh
kivri module release Wallet-iOS Staging --runtime ios-split-1 \
  --policy @policy.json --lock @lock.json --input build/host \
  -t 2.0.0 --sequence 1 --rollout 5 -k "$KEY_FILE" --out update.zip
```

For `bundle` publish signed source hashes, keep the exact sources in CI and supply the final bundle plus `--sources @paths.json` mapping every module to its source file.

## 4. Review and roll out

Run `kivri upload Wallet-iOS Staging update.zip` with its sidecar. Every affected owner must approve, including the host team on first release. A separate reviewer decides last. Use three identities below and read the current release revision before each vote.

```sh
kivri module approve Wallet-iOS Staging v1 --runtime ios-split-1 \
  --team practice --revision 1
kivri module approve Wallet-iOS Staging v1 --runtime ios-split-1 \
  --team platform --revision 2
kivri review Wallet-iOS Staging v1 approve --revision 3
```

## 5. Roll back one module

Pause or finish the rollout. For a module rollback, take only `training` from v1 and keep the other versions pinned to the latest approved set.

```sh
kivri module plan Wallet-iOS Staging --runtime ios-split-1 \
  --name training --label v1 --out rollback.json
```

Use `--set '{"training":null}'` for the local screen if dependencies allow it. Repeat signing with `--lock @rollback.json` and a higher sequence, then collect fresh approvals. Plan separately for each deployment.
