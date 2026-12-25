---
title: From one bundle to modules
description: Choose when to give teams separate versions and review rights.
---

Stay with [signed OTA](/docs/signed-ota/) while one team owns the app. With modules, teams sign their own inputs and the app signer signs one tested set. Rollout, activation and recovery always apply to the whole set. All modules share the app’s privileges.

## Try a selective rollback

After the [local setup](/docs/signed-ota/#run-the-local-demo), run `npm run demo:console`. Open the printed address and use `operator` from the temporary file. Compare v3 and v4 in **Analytics → Modules**. Training returns to 1.0.0 while Progress stays at 1.1.0. Press Ctrl+C to clean up. For a terminal-only run use `npm run demo:modules`.

## Adopt an existing runtime

Choose `bundle` to keep a compatible signed binary. Finish or pause the rollout, resolve pending reviews and register the runtime with its team keys in Staging. CI rebuilds one bundle from the exact signed sources. Keep reproducible build records. **Registration makes module review mandatory** for future releases on that runtime.

## Opt into separate delivery

For `split` ship a new binary with a new runtime and a versioned host contract. Use a plain Metro JS host, CommonJS modules and built-in fallback screens. Keep native dependencies in the host. Pin trusted keys with the [reviewed policy](/docs/module-release/#1-register-trusted-keys).

Use [CLI](/docs/cli/#install-and-log-in) and SDK 1.0.0 together. Rebuild the native app after installation.

```sh
npm install --ignore-scripts --save-exact @kivri/react-native-sdk@1.0.0
kivri init Wallet-iOS Staging -p ios -t 2.0.0 --runtime ios-split-1 \
  --policy @policy.json \
  --server https://updates.example.org --deployment-key="$IOS_STAGE_KEY" \
  --public-key "$RELEASE_PUBLIC_PEM" --config-public-key "$CONFIG_PUBLIC_PEM"
```

Register routes once with the [SDK client](/docs/sdk/). Confirm startup only after critical screens work.

```tsx
import React from 'react';
import { Text, View } from 'react-native';
import { moduleScreen } from '@kivri/react-native-sdk/react';
import { LocalTraining } from './LocalTraining';

const host = client?.modules({ react: React, 'react-native': { Text, View } });
const Training = host ? moduleScreen(host, 'training', LocalTraining) : LocalTraining;
```

## Operating limits

Up to 32 modules at 8 MiB each, 32 MiB for the host entry, 48 MiB assembled and 512 KiB for the signed graph. [Release or roll back one module](/docs/module-release/).
