---
title: Database and backups
description: Choose storage, monitor the service and restore a consistent snapshot.
---

## Database

[Compose](/docs/server/) uses SQLite under `./data`. For concurrent writes use PostgreSQL. Set `POSTGRES_PASSWORD` to a fresh random hex secret and keep the same Compose files for maintenance. Switching providers starts a separate database without copying existing data.

```sh
export COMPOSE_FILE=docker-compose.yml:docker-compose.postgres.yml
docker compose up -d --build
```

For managed PostgreSQL use the base file with `DATABASE_PROVIDER=postgresql` and a TLS-enabled `DATABASE_URL`. Rebuild when changing providers.

The bundled PostgreSQL 17 image runs as UID and GID `999:999` with a read-only root filesystem. Use a new named volume for initial setup. The image supports plain SQL initialization, PL/pgSQL and pg_stat_statements. JIT is off. Check required extensions and preload settings before reusing data. Use a compatible managed server for additional extensions.

**Upgrading the bundled PostgreSQL from Debian 12 to 13.** The sorting rules of glibc and ICU can change. Stop writes and [save and verify a backup](#back-up-and-restore) with the previous images. Keep the old volume intact. Restore to a new Compose project with a fresh PostgreSQL volume and empty object storage before starting the API. The new image refuses existing clusters with a missing or incompatible `.kivri-platform` marker. Never copy or edit the marker. Check the restored data and indexes before switching traffic. To roll back before accepting new writes, restart the previous deployment on its own data.

The API and backup containers have no shell. Run the documented commands directly. Compose disables inherited DNS search suffixes. Use full hostnames for external services. The PostgreSQL backup client uses password authentication. For external databases require verified TLS. Restore only archives from trusted jobs with private keys and volumes.

## Private object storage

Set `S3_BUCKET`, `AWS_REGION` and `STORAGE_ENCRYPTION_KEY`. Grant the service read, write, delete and list access only under `S3_PREFIX` (default `packages`). Use `S3_ENDPOINT` for compatible HTTPS stores. See [replication](/docs/storage/).

## Monitoring

Set distinct `METRICS_TOKEN` and `GRAFANA_ADMIN_PASSWORD` secrets. Check Grafana on `127.0.0.1:3001` and Prometheus alerts on `127.0.0.1:9090/alerts`. Configure an independent alert channel.

```sh
export COMPOSE_FILE=${COMPOSE_FILE:-docker-compose.yml}:docker-compose.monitoring.yml
docker compose up -d --build
```

## Back up and restore

The backup worker uses an in-memory filesystem even without the overlay. Set [`BACKUP_TMPFS_SIZE`](/docs/production/#restrict-container-privileges) above twice the uncompressed snapshot size and check available RAM. Use the same non-root owner for the data and backup directories.

Generate a separate 64-hex-character `BACKUP_ENCRYPTION_KEY`. Keep both storage and backup keys outside the service. The job saves the database and referenced objects on startup and daily, keeping seven copies by default. Copy snapshots off host. Pause cleanup and schema changes during backup.

```sh
docker compose --profile backup up -d --build
docker compose run --rm --no-deps backup save
docker compose logs backup
```

**Restore only to an empty target.** Use a new Compose project, the same provider and keys, an empty data directory and bucket prefix, and the original `BACKUP_DIR`. Stop API and backup workers. Start bundled PostgreSQL first with `docker compose up -d --wait postgres`. Set `FILE` to the snapshot filename.

```sh
docker compose build backup
docker compose run --rm --no-deps backup verify "$FILE"
```

Continue only if verification succeeded and the target is empty.

```sh
docker compose run --rm --no-deps backup restore "$FILE"
```

After a failure retry on a new target. Before switching traffic, verify a known signed release and its blocks.
