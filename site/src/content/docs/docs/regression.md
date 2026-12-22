---
title: Regression guard
description: Pause a rollout when failures rise against a compatible baseline.
---

Enable this guard after the first stable release. Set `LABEL` from the deployment history. Replacing the [rollout plan](/docs/rollout/) with a different one restarts its first stage.

```sh
kivri rollout Wallet-iOS Production "$LABEL" --set \
  '{"enabled":true,"minDevices":50,"intervalMinutes":30,"failurePercent":8,"regression":{"maxFailurePp":2,"sustainMinutes":15,"windowHours":24}}'
```

Read `guardState.status` in the release history.

- `no_baseline` / `low_sample` — wait for a compatible earlier active release and enough reports on both sides. The candidate counts only the current stage within the window.
- `watching` — hold at a rise of at least two percentage points. After 15 minutes the increase must persist with fresh installation outcomes. Repeated reports alone cannot confirm it.
- `healthy` allows expansion. `stopped` disables new offers and emits `autoStop`. The absolute failure limit stays active during a hold.
