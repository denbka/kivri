---
title: Storage and recovery
description: Mirror encrypted objects, repair damaged copies and review cleanup.
---

## Add a replica

Use independent volumes or private buckets with `STORAGE_ENCRYPTION_KEY`. Both stores must accept each write. Reads can use the verified replica if the primary fails. Keep independent [backups](/docs/operations/#back-up-and-restore).

```sh
S3_BUCKET=wallet-primary
AWS_REGION=eu-central-1
S3_REPLICA_BUCKET=wallet-secondary
S3_REPLICA_REGION=eu-west-1
REPLICA_READ_TIMEOUT_MS=5000
```

## Verify and repair

Stop writers and backups. Preserve a separate snapshot. In Compose run the following with the service’s configuration. Exit 2 means damaged copies, 1 means an execution error. Change `check` to `repair` to rebuild from a verified peer, then run `check` again. If both copies fail, restore a backup.

```sh
docker compose run --rm --no-deps codepush node dist/infra/storage.js check
```

## Clean abandoned objects

`prune` previews unreferenced objects older than 24 hours. Historical releases remain protected. Keep writers, automation and backups stopped. Review the plan before passing `--apply` with its fingerprint. If interrupted, start with a fresh check and plan.
