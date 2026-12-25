---
title: Configuration
description: Set server, delivery and console options.
---

Start with [server setup](/docs/server/). Keep secrets out of source control. Apply changes by recreating the affected containers. In 1.0.0, strict delivery, signed configuration and global settings review default to `true`. Direct Node launches bind to `127.0.0.1` by default.

- `ADMIN_ACCESS_KEY` — Bootstrap with at least 32 random characters. Test another administrator before removing this variable and setting `DISABLE_BOOTSTRAP_KEY=true`.
- `PUBLIC_BASE_URL` — Device origin used in downloads. Use HTTPS.
- `STORAGE_ENCRYPTION_KEY` — 32 bytes as hex or base64. Keep a backup.
- `BIND_ADDRESS`, `PORT`, `ADMIN_PORT` — Compose defaults to 127.0.0.1, 3000 and 8080. Direct Node uses `LISTEN_HOST`.
- `STRICT_DELIVERY` — Set `true` to block ZIP compatibility and require encrypted storage and an HTTPS origin.
- `REQUIRE_SIGNED_CONFIG` — Require [signed responses](/docs/access/#pin-configuration-responses).
- `REQUIRE_SETTING_REVIEW` — Require [settings approval](/docs/settings-review/).
- `CI_ACCESS_KEY`, `CI_APP`, `CI_DEPLOYMENTS` — Optional set of three. Separate deployments with commas.
- `AUTOMATION_INTERVAL_MS` — Worker interval, default 60000 ms.
- `VITE_DOCS_URL` — Documentation URL at console build time.

[Production](/docs/production/) · [Database and backups](/docs/operations/) · [Alerts](/docs/notifications/) · [SSO](/docs/identity/)
