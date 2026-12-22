---
title: Release comparison
description: Compare launch outcomes and transferred bytes in one deployment.
---

```sh
kivri compare Wallet-iOS Staging --label v42 --baseline v41 --days 7 --json
```

Use labels with identical runtime and binary version range. Omit both to select the latest compatible pair. Stopped releases count, pending and rejected releases do not. Choose 1–365 days.

- `failurePp` is the difference in percentage points. A rise from 1% to 3% gives +2. Each reporting installation counts once. Failure takes precedence.
- `insufficient` means a release or baseline is missing or the sample is too small (default 20 per side). `reusePercent` measures cached bytes.

Comparison never changes delivery. For automatic stops use the [regression guard](/docs/regression/).
