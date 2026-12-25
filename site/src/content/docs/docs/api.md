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
- `GET /device/chunks/{hash}` returns a block or an immutable binary patch. Verify the release proof, scope, expiry, sequence and all file and block hashes before staging.
- For a signed Hermes bundle, `files[].sizes` and `patchHashes` are optional transfer hints. Trust only `ota.bsdiff` in the verified proof. Each of up to four entries binds `base` (bundle SHA-256), `size` and either `hash` (patch SHA-256) or `inline` (one Base64 patch of up to 192 bytes). Verify the base, the patch and the final file. If the patch cannot be applied, use `chunks`.
- On upload preserve `packageInfo.bsdiff`, the Base64 patches in proof order without the inline entry. Each external patch is limited to 1 MiB and the JSON field to 6 MiB. Allow 257 MiB on the management proxy for a 250 MiB ZIP, the JSON field and multipart framing.
- `POST /device/events` records launch, download and experiment reports. Reports cannot prove identity.

## Signed resolve

With signed configuration send a new random `nonce` of 16–128 letters, digits or `._-`. Verify `configProof.signature` with the pinned RSA key (RS256) over the UTF-8 bytes below. Preserve key order. Reject expired proofs and lifetimes above 330 seconds including clock tolerance.

```js
const meta = update && [update.label, update.proof, update.isMandatory, update.description];
const message = JSON.stringify(['now-config-v1', expires, request, values, meta])
  .replace(/[^\x20-\x7e]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
```

## Management API

`GET /management/me` includes `deviceServer` and the public configuration key. `POST /management/projects/{projectId}/signing` accepts a project `revision` and `keys` with one or two `appId` and `publicKey` pairs. Only an administrator can register first keys for empty unsigned apps with Staging. All keys are registered in one transaction. A conflict requires a fresh plan.

Use `Authorization: Bearer <token>` on the private `/management/` origin with a [scoped key](/docs/access/). Deployment routes start at `/management/apps/{app}/deployments/{deployment}`. On a revision conflict (409), fetch the current state before retrying. `/metrics` requires a separate `METRICS_TOKEN`.

For a signed release use `GET /management/apps/{app}/deployments/{deployment}/recovery?label=v1&days=7&group=affected&page=1`. The required label scopes the short installation codes. [Recovery](/docs/admin/#recovery-after-a-failure) groups device reports by installation before paging. Counts cover the full period. `delivery` and `launch` may overlap. `recovered` is the sum of `same` and `newer`.

For automatic delivery the SDK adds `delivery` (`waiting` or `exhausted`) and a fixed `reason` to a `rejected` event. With `once: true`, the server deduplicates receipts per installation, release and event kind. A bare rejection has no stage.

## Check compatibility

```sh
kivri whoami --json
```

Compare `cliVersion` and `serverVersion` before making changes. An older server may return no version. The CLI reports `serverVersion: null` and `matchingVersion: false`. Use matching CLI, Console and server builds. This check is advisory. For automation, check the exit code first. Read the success object on stdout and ignore additional fields. On failure some commands print a JSON error on stdout, others write diagnostics to stderr. Keep both streams separate.
