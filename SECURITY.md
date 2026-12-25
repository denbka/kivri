# Reporting a security issue in Kivri

Keep deployment details private. If an installation is at risk, notify its incident owner immediately and follow the local response plan. A self-hosted installation is operated by its owner. Kivri maintainers cannot stop a rollout on that installation.

## Contact the maintainers

Use **Report a vulnerability** on the [repository security page](https://github.com/madreir/kivri/security) if it is available. [GitHub describes how private reports work](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/report-privately). Otherwise, send a short request for a private channel to the maintainer's [project email](site/src/contact.ts). Use the subject `Kivri security report` and give a safe return address. Keep sensitive details out of public issues, discussions and pull requests.

In the private channel, include the component and exact version, the affected platforms, the expected protection, what you observed, and whether a deployment is currently at risk. A minimal example using made-up data on an isolated installation helps. Never include a real bundle, a source map, an access or signing key, device identifiers, an environment file, database export or backup.

## Scope of review

The [verification record](VERIFICATION.md#local-one) covers [1.0.0](releases/v1.0.0.md) and upgrades from [0.3.0](releases/v0.3.0.md). Please identify the exact build you tested. Report older clients still in use, including the native SDK version. For a problem with an older release, maintainers can assess the current release and the upgrade path. No backport window or response time is guaranteed here.

## Contain a suspected incident

- Stop new approvals and expansion for the affected targets. Restrict management access. Preserve the audit trail and identify the binary, runtime, release hash, signing key ID, sequence and configuration revision.
- Follow the [key rotation guide](site/src/content/docs/docs/access.md) with the security owner. Revoking a server credential does not remove a trusted key from installed binaries. For suspected signing key compromise, plan a trusted native replacement and assess offline devices separately.
- A pause cannot replace an update that is already running. Inspect launch failures and [recovery reports](site/src/content/docs/docs/sdk.md#launch-recovery). Check data compatibility before approving any replacement. Keep unknown outcomes visible.
- Keep a restored installation isolated until [access, objects and approvals](site/src/content/docs/docs/operations.md#restore-state) have been checked against trusted records. Account for revocations made after the snapshot. Confirm recovery with an independent monitor.

## Handling critical fixes

Maintainers should acknowledge the report privately, agree on a safe contact and record the affected versions. Prioritize a threat to release integrity, access isolation or application startup over new features. Validate containment and the smallest correction on isolated inputs. Require an independent review of the affected trust boundary, a regression test, recovery and update checks with every affected client generation, and a verified release inventory. State exactly which components must be replaced and whether a native rebuild is required. Coordinate publication and disclosure with the owner and reporter. Keep deployment-specific evidence private.
