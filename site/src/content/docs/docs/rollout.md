---
title: Approval and staged rollout
description: Start with 1%, check launch health and stop new offers if needed.
---

New deployments require independent approval except `Stage` and `Staging`. Inspect existing policies and enable protection where needed with `kivri protection Wallet-iOS Live --set true`. [Module releases](/docs/module-release/) need owner votes too.

## Manual rollout in Console

In **New bundle**, choose the app, environment and **Initial rollout**. Select 5% and check **Plan** before running **Submit** in the linked app. Without an explicit percentage, the CLI uses the linked setting or 100%. For a ZIP, check the metadata in the preview. If it differs from an explicit selection, choose the matching file.

```sh
npx --no-install kivri deploy -i -p ios --app Wallet-iOS -c Staging --rollout 5
```

Open **Expand rollout** from the project overview or the latest release. Check downloads, installs and failures for that label in the last 24 hours. A small sample may include neither of your test devices. Check failures before increasing the share. Select the next percentage and confirm separately for iOS and Android. A protected deployment can require another reviewer. Automated plans keep their own controls.

Pause stops new offers. To replace installed code, choose **Roll back** in Releases. Confirm the app, environment and source hash in the linked CLI or upload a signed authorization. After approval, if required, eligible devices get the earlier code as a new mandatory release at 100%. [Try it with the timer](/docs/sdk/#first-bundle-from-console).

## Start paused and monitor a stage

In **New bundle** choose **Prepare automatic rollout**. Submit the paused upload, then open its release and choose **Start with a plan**. Verify the percentages, minimum device count, interval, failure threshold and automatic limit. Starting the plan and enabling delivery share one revision. Protected changes still need independent approval.

For the CLI use an operator for the second command. Replace v2 and 1 with the latest paused upload and its current revision. On a conflict, refresh history before deciding.

```sh
npx --no-install kivri deploy -i -p ios --app Wallet-iOS -c Staging --rollout 5 --disabled
kivri rollout Wallet-iOS Staging v2 start --revision 1 --set \
  '{"enabled":true,"steps":[5,25,100],"autoLimit":25,"minDevices":50,"intervalMinutes":30,"failurePercent":2}'
```

The interval starts when the minimum number of distinct installations has reported a launch outcome for this stage. Idle time before that does not count. The stage shows both the total and the number observed for the full interval (`observed`). It can stop earlier once the sample reaches the minimum and the failure rate reaches the threshold. In this example, expansion beyond 25% also requires independent confirmation. The stage counts distinct devices since the stage started, through the stop if applicable. `GET /api/management/apps/{app}/deployments/{deployment}/history?stage=1` includes the latest automatic stage report.

A stop blocks new offers. When a trial fails to reach `ready()`, the native loader returns to the last working bundle or the embedded app on the next launch. Already confirmed installations need a fix or a signed rollback. [Try the failed launch](/docs/sdk/#failed-launch-drill).

If the app [reports a critical failure after ready](/docs/sdk/#after-ready), a failure takes precedence over success in the same sample. Each reporting installation counts once. An active automatic plan checks the current stage, including at 100%. A separately enabled deployment policy checks its rolling window when reports arrive. Each rule waits until its own minimum number of devices has reported. Delayed reports apply when they arrive. A stop never signs an update.

## Ship a canary

[Sign for both environments](/docs/signed-ota/#release-and-rollback). Use the tested `packageHash` as `STAGED_HASH`. Replace `v1` with the new Production label.

```sh
kivri promote Wallet-iOS Staging Production --expected-hash "$STAGED_HASH" --rollout 1
kivri rollout Wallet-iOS Production v1 --set \
  '{"enabled":true,"intervalMinutes":30,"minDevices":50,"failurePercent":2}'
kivri ls Wallet-iOS Production --json
```

A different approver checks the hash, scope, rollout and current revision. Replace `2` with that revision. On HTTP 409 reload the release before deciding.

```sh
kivri review Wallet-iOS Production v1 approve --revision 2
kivri analytics Wallet-iOS Production --days 7 --json
```

## Read the stages

Default stages are **1 → 5 → 25 → 50 → 100%**. In the example each step needs 30 minutes and 50 reporting installations. One failure in 50 reaches 2% and stops offers on the next worker tick. Monitoring continues at 100%. Editing the schedule restarts the first stage.

## Limit automatic expansion

With no `autoLimit`, the server stops automatic expansion at the first step, including for previously saved plans. Explicit limits remain unchanged. Add `"autoLimit":5` to the plan. Before **each** step above 5%, an independent reviewer checks external monitoring and confirms the current revision. Confirmation lasts 15 minutes. [Regression checks](/docs/regression/) still apply.

```sh
kivri ls Wallet-iOS Production --json
kivri rollout Wallet-iOS Production v1 confirm --revision 4
```

## Stop or recover

`kivri patch Wallet-iOS Production v1 --disabled` stops new offers immediately. Already staged code may still run. A [signed rollback](/docs/signed-ota/#release-and-rollback) in Production needs a new approval. Treat device reports as advisory.
