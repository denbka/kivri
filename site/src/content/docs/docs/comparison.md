---
title: Release comparison
description: Compare launch outcomes and transferred bytes in one deployment.
---

In an app connected to the [source build](/docs/cli/#deploy-from-the-app), compare the newest signed release on the selected platform with the previous approved match. If the newest release is pending or rejected, choose an approved label explicitly. With one label, the CLI finds the preceding match. With two, the first is the candidate.

```sh
kivri bundle compare -p ios
kivri bundle compare v42 v41 -p ios --days 14 --json
```

When a pair exists, `--json` includes the server report in `comparison`. For an empty history or a missing baseline, check `comparison.reason` for `no_release` or `no_baseline`. The legacy command is also available in 0.1.3.

```sh
kivri compare Wallet-iOS Staging --label v42 --baseline v41 --days 7 --json
```

Use labels with identical runtime and binary version range. Omit both to select the latest compatible pair. Stopped releases count, pending and rejected releases do not. Choose 1–365 days.

- `failurePp` is the difference in percentage points. A rise from 1% to 3% gives +2. Each reporting installation counts once. Failure takes precedence.
- `insufficient` means a release or baseline is missing or the sample is too small (default 20 per side). `reusePercent` shows the share of bytes saved by cached blocks and binary patches.

Comparison never changes delivery. For automatic stops use the [regression guard](/docs/regression/).
