---
title: Review flags and configuration
description: Approve a revision, restore a snapshot or activate the fallback.
---

## Propose and decide

The server defaults to `REQUIRE_SETTING_REVIEW=true` for all deployments. On an installation with the global policy explicitly disabled, an administrator can enable it for one deployment. Release approval is separate.

```sh
kivri setting-review Wallet-iOS Staging --set true
```

As operator, submit a proposal. `--require-review` prevents direct changes if protection was removed.

```sh
kivri settings Wallet-iOS Staging quickPay --revision 0 --require-review \
  --set '{"kind":"flag","value":true,"fallback":false,"rollout":5,"owner":"payments"}'
kivri setting-history Wallet-iOS Staging quickPay --status pending
```

As a different reviewer, set `CHANGE_ID` to the proposal ID and inspect the diff.

```sh
kivri setting-history Wallet-iOS Staging --id "$CHANGE_ID"
```

Approve only the revision you checked. On HTTP 409, reload and review it again.

```sh
kivri setting-decide Wallet-iOS Staging "$CHANGE_ID" approve --revision 0
```

## Emergency fallback

Disable the live revision. This cancels pending edits. Devices receive the approved fallback on refresh.

```sh
kivri setting-disable Wallet-iOS Staging quickPay --revision 1
kivri setting-history Wallet-iOS Staging quickPay --status disabled --json
```

To restore the previous value, set `DISABLE_ID` to the matching ID from history and use the new revision. The proposal requires approval.

```sh
kivri setting-restore Wallet-iOS Staging quickPay "$DISABLE_ID" \
  --side before --revision 2 --require-review
```

## Refresh on active devices

Mount once near the React root. `AppState` pauses polling in the background. The default interval is three minutes. Failed attempts never extend a [signed response](/docs/access/#pin-configuration-responses). After expiry local defaults apply.

```tsx
import { AppState } from 'react-native'
import { useConfigRefresh } from '@kivri/react-native-sdk/react'

useConfigRefresh(client, { appState: AppState, intervalMs: 120000 })
```
