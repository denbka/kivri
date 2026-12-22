---
title: Release preview
description: Check the signature and audience before uploading a ZIP.
---

Save up to 100 synthetic profiles in `samples.json` (1 MiB maximum). [Connect the CLI](/docs/cli/) with an operator or scoped CI key.

```json
[
  {
    "clientUniqueId": "test-01",
    "appVersion": "1.0.0",
    "runtime": "ios-42",
    "platform": "ios",
    "attributes": { "tier": "pilot" }
  }
]
```

[Prepare the bundle](/docs/doctor/#validate-a-package-locally) in `./prepared` and [configure a signer](/docs/cli/#signing-keys) in the app checkout.

```sh
kivri push Wallet-iOS 1.0.0 --input ./prepared --rollout 10 \
  --audience '{"tier":["pilot"]}' --preview --devices @samples.json --json
```

`push --preview` (or `release --dry-run --preview`) sends metadata, proof and samples. The ZIP and private key stay local. Require `ok: true` and `signature: verified`. Inspect `requiresApproval` and each sample’s reason. The preview reserves no label and cannot guarantee delivery.

## Reach and privacy

`reach` estimates compatible installations from seven days of pseudonymous checks. A targeted audience can yield `null`. Set `PREVIEW_REACH_ENABLED=false` to stop collection. This leaves [analytics](/docs/comparison/) active.
