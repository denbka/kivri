---
title: Approval and staged rollout
description: Start with 1%, check launch health and stop new offers if needed.
---

`Production` and `Prod` require independent approval by default. For other deployments enable `rovi protection Wallet-iOS Live --set true`. [Module releases](/docs/module-release/) need owner votes too.

## Ship a canary

[Sign for both environments](/docs/signed-ota/#release-and-rollback). Use the tested `packageHash` as `STAGED_HASH`. Replace `v1` with the new Production label.

```sh
rovi promote Wallet-iOS Staging Production --expected-hash "$STAGED_HASH" --rollout 1
rovi rollout Wallet-iOS Production v1 --set \
  '{"enabled":true,"intervalMinutes":30,"minDevices":50,"failurePercent":2}'
rovi ls Wallet-iOS Production --json
```

A different approver checks the hash, scope, rollout and current revision. Replace `2` with that revision. On HTTP 409 reload the release before deciding.

```sh
rovi review Wallet-iOS Production v1 approve --revision 2
rovi analytics Wallet-iOS Production --days 7 --json
```

## Read the stages

Default stages are **1 → 5 → 25 → 50 → 100%**. In the example each step needs 30 minutes and 50 reporting installations. One failure in 50 reaches 2% and stops offers on the next worker tick. Monitoring continues at 100%. Editing the schedule restarts the first stage.

## Limit automatic expansion

Add `"autoLimit":5` to the plan. Before **each** step above 5%, an independent reviewer checks external monitoring and confirms the current revision. Confirmation lasts 15 minutes. [Regression checks](/docs/regression/) still apply.

```sh
rovi ls Wallet-iOS Production --json
rovi rollout Wallet-iOS Production v1 confirm --revision 4
```

## Stop or recover

`rovi patch Wallet-iOS Production v1 --disabled` stops new offers immediately. Already staged code may still run. A [signed rollback](/docs/signed-ota/#release-and-rollback) in Production needs a new approval. Treat device reports as advisory.
