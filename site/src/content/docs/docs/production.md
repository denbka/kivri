---
title: Production checklist
description: Verify the configuration, isolate traffic and rehearse recovery.
---

## Inspect the deployment before starting it

**New installation only.** Use a private shell with Node 24, replace the device origin and save the generated keys in durable secret storage. Regenerating keys can make existing data unreadable.

```sh
export BIND_ADDRESS=127.0.0.1
export PUBLIC_BASE_URL=https://updates.example.com
export STRICT_DELIVERY=true REQUIRE_SIGNED_CONFIG=true REQUIRE_SETTING_REVIEW=true
export ADMIN_ACCESS_KEY="$(openssl rand -hex 32)"
export STORAGE_ENCRYPTION_KEY="$(openssl rand -hex 32)"
export BACKUP_ENCRYPTION_KEY="$(openssl rand -hex 32)"
export METRICS_TOKEN="$(openssl rand -hex 32)"
export GRAFANA_ADMIN_PASSWORD="$(openssl rand -hex 32)"
export CONFIG_SIGNING_KEY_BASE64="$(openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 | openssl base64 -A)"
export DATABASE_PROVIDER=sqlite
export DATABASE_URL='file:/data/codepush.db?connection_limit=1'
export COMPOSE_FILE=docker-compose.yml:docker-compose.monitoring.yml
export COMPOSE_PROFILES=backup
npm run production:check
```

[Pin the configuration public key](/docs/access/#pin-configuration-responses) in the app. For bundled PostgreSQL add the following overlay.

```sh
export POSTGRES_PASSWORD="$(openssl rand -hex 32)"
export COMPOSE_FILE=docker-compose.yml:docker-compose.postgres.yml:docker-compose.monitoring.yml
npm run production:check -- --bundled-postgres
```

## Restrict container privileges

The base Compose file already runs the API and backup worker without root or Linux capabilities, with a read-only root filesystem, a restricted `/tmp` and a zero core file limit. Keep the Docker seccomp profile and full ASLR on the host. The overlay additionally requires an explicit `CODEPUSH_RUN_AS`.

Run as the non-root owner of two new directories. Apply the restricted overlay last. Size `BACKUP_TMPFS_SIZE` above twice the uncompressed dump and objects combined, with enough physical memory. The default 1 GiB suits only small snapshots. With bundled PostgreSQL also pass `--bundled-postgres`.

```sh
export CODEPUSH_RUN_AS="$(id -u):$(id -g)"
export DATA_DIR="$PWD/data" BACKUP_DIR="$PWD/backups"
mkdir -m 700 "$DATA_DIR" "$BACKUP_DIR"
export BACKUP_TMPFS_SIZE=1g
export COMPOSE_FILE="$COMPOSE_FILE:docker-compose.restricted.yml"
npm run production:check -- --restricted
docker compose config --quiet
```

The offline check reads the environment or an explicit `--env-file`. It cannot verify live TLS, permissions or devices. Check container users, image digests and access to mounted volumes separately.

## Separate public and private routes

Expose only `POST /device/resolve`, `POST /device/events` and `GET /device/chunks/{hash}` over rate-limited HTTPS. See `infra/edge/`. Keep management, metrics and Console private. Exclude credentials, query strings and payloads from logs.

## Rehearse a release

- Test real sign-in, role removal, signing denial and [independent approval](/docs/rollout/).
- On physical iOS and Android devices test offline starts, missed pushes, low storage, interrupted downloads and an unconfirmed launch.
- Stop delivery, check alerts, rotate keys and sign a rollback. [Restore a backup](/docs/operations/#back-up-and-restore) in isolation, verify hashes and record recovery time. Arrange an independent security review.
