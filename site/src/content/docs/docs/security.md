---
title: Security model
description: Understand what a signed release proves and which decisions stay on your backend.
---

## Release trust boundary

The SDK checks the signature, file paths, hashes, platform, binary range, runtime, app, deployments, sequence and expiry. It trusts the public key in the binary, local storage and the device clock. A fresh install has no previous sequence. Set `minSequence` in the build.

- The server can withhold an update or choose another eligible signed version. Keep the release key outside the server and [rotate compromised keys](/docs/access/#rotate-a-release-key).
- Deployment IDs and block URLs are public. Storage encryption cannot hide installed JS. Keep secrets out of bundles and flags.
- Client reports can be forged. Even signed settings depend on an online signer. Enforce permissions and payment rules on the backend.

## Module trust boundaries

[Modules](/docs/modules/) share the app’s privileges. Run only trusted code. Use separate team, release and configuration keys. Protect management and export audit records to independent storage before [production](/docs/production/).
