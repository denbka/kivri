---
title: HTTP API
description: Choose the right endpoint and authentication method.
---

[Build a cURL request](/docs/explorer/) or [download OpenAPI](/openapi.json) for all operations and schemas. The explorer runs locally and sends nothing.

## Device API

Use the [SDK](/docs/sdk/) over HTTPS. A deployment key identifies the environment. Never include a management token. Example JSON for `POST /device/resolve` before adding a fresh nonce.

```json
{
  "deploymentKey": "public-deployment-key",
  "clientUniqueId": "random-installation-id",
  "appVersion": "1.0.0",
  "platform": "ios",
  "runtime": "ios-42",
  "sequence": 0,
  "attributes": {"tier": "pro"},
  "settingsOnly": false
}
```

- `values` contains settings. `update` is empty when there is no eligible release. Split clients also send `moduleContract`.
- `GET /device/chunks/{hash}` returns a block. Verify the release proof, scope, expiry, sequence and all file and block hashes before staging.
- `POST /device/events` records launch, download and experiment reports. Reports cannot prove identity.

## Signed resolve

With signed configuration send a new random `nonce` of 16–128 letters, digits or `._-`. Verify `configProof.signature` with the pinned RSA key (RS256) over the UTF-8 bytes below. Preserve key order. Reject expired proofs and lifetimes above 330 seconds including clock tolerance.

```js
const meta = update && [update.label, update.proof, update.isMandatory, update.description];
const message = JSON.stringify(['now-config-v1', expires, request, values, meta])
  .replace(/[^\x20-\x7e]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
```

## Management API

Use `Authorization: Bearer <token>` on the private `/management/` origin with a [scoped key](/docs/access/). Deployment routes start at `/management/apps/{app}/deployments/{deployment}`. On a revision conflict (409), fetch the current state before retrying. `/metrics` requires a separate `METRICS_TOKEN`.

For a signed release use `GET /management/apps/{app}/deployments/{deployment}/recovery?label=v1&days=7&group=affected&page=1`. The required label scopes the short installation codes. [Recovery](/docs/admin/#recovery-after-a-failure) groups device reports by installation before paging. Counts cover the full period. `delivery` and `launch` may overlap. `recovered` is the sum of `same` and `newer`.

For automatic delivery the SDK adds `delivery` (`waiting` or `exhausted`) and a fixed `reason` to a `rejected` event. With `once: true`, the server deduplicates receipts per installation, release and event kind. A bare rejection has no stage.
