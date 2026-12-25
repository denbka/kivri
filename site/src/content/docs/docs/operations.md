---
title: Database and backups
description: Choose storage, monitor the service and restore a consistent snapshot.
---

With a [generated host profile](/docs/production/#new-host), run `kivri_host_compose` in place of `docker compose` from the kit root. Skip manual `COMPOSE_FILE` exports and services already configured. The generated job runs every 12 hours and retains 14 backups. With [offline images](/docs/production/#offline-images) skip all build commands and `--build`. Start only preloaded images with `--no-build --pull never`.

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

For a host with offline images, use an independent private collector. Scrape `GET /metrics` through the private network using a bearer token from `METRICS_TOKEN`. Keep the token in a secret file. The examples in `infra/monitoring/prometheus.yml` and `infra/monitoring/alerts.yml` assume a local Compose network. Adapt the target and test alert delivery. Skip the built-in monitoring services below.

Set distinct `METRICS_TOKEN` and `GRAFANA_ADMIN_PASSWORD` secrets. Check Grafana on `127.0.0.1:3001` and Prometheus alerts on `127.0.0.1:9090/alerts`. Configure an independent alert channel.

```sh
export COMPOSE_FILE=${COMPOSE_FILE:-docker-compose.yml}:docker-compose.monitoring.yml
docker compose up -d --build
```

Watch `CodePushStorageFailover` when the service reads a verified replica. `CodePushStorageFailure` means a read or a write failed. The reference rules look back five minutes using the process clock. Synchronize clocks and monitor both the API and Prometheus independently. A process restart clears its in-memory counters and last-event times.

`CodePushClockSkew` compares the API clock, `codepush_server_time_seconds`, with the [sample timestamp](https://prometheus.io/docs/prometheus/latest/querying/functions/#timestamp) on the collector. The rule warns after a difference above 20 seconds for a minute. Check the API host, collector and network delay. A collector in the same VM can share the same clock error. Keep an independent UTC reference.

The **Kivri operations** dashboard shows response bytes per second, average sizes and missing measurements. The API counts declared body lengths for completed HTTP 200 responses. `resolve` includes inline data, `chunk` combines patches and blocks, and `events` covers acknowledgments. HEAD requests, failures and interrupted downloads are excluded. Compare the estimate with your proxy and billing data for caching, retries, compression, headers and TLS.

Use this [weighted mean](https://prometheus.io/docs/practices/histograms/) in bytes as `responseBytes` in the [traffic estimate](/docs/server/#traffic-and-cost). Pick a representative period. If `codepush_device_unmeasured_responses_total` increased for `resolve`, check coverage before using the result.

```text
sum(rate(codepush_device_response_bytes_sum{operation="resolve"}[5m]))
/
(sum(rate(codepush_device_response_bytes_count{operation="resolve"}[5m])) > 0)
```

During bursts, concurrent requests for one immutable chunk can share an unfinished storage read within a single API process. `codepush_storage_events{event="sharedChunkReads"}` counts requests that joined a read. Each request still checks the current object reference and content hash. After completion or failure, the next request reads again. There is no shared cache of device responses.

## Back up and restore

The backup worker uses an in-memory filesystem even without the overlay. Set [`BACKUP_TMPFS_SIZE`](/docs/production/#restrict-container-privileges) above twice the uncompressed snapshot size and check available RAM. Use the same non-root owner for the data and backup directories.

Generate a separate 64-hex-character `BACKUP_ENCRYPTION_KEY`. Keep both storage and backup keys outside the service. The job saves the database and referenced objects on startup and daily, keeping seven copies by default. Copy snapshots off host. Pause cleanup and schema changes during backup.

```sh
docker compose --profile backup up -d --build
docker compose run --rm --no-deps backup save
docker compose logs backup
```

**Restore only to an empty target.** Use a new Compose project, the same provider and keys, an empty data directory and bucket prefix, and the original `BACKUP_DIR`. Stop API and backup workers. Start bundled PostgreSQL first with `docker compose up -d --wait postgres`. Set `FILE` to the snapshot filename.

Choose the maximum acceptable age in seconds (`RPO_SECONDS`) before the drill. Allow for the schedule, copy duration and off-host transfer. The lightweight `health` command checks the schedule and basic file properties only. Full verification authenticates the archive and reads the start time from its inventory. Renaming a file cannot refresh it. The backup volume must support hard links within one directory. Keep an independent copy off site.

Use `backup verify latest` to check the newest copy without typing a filename. It never falls back to an older archive. See the [host check](/docs/production/#running-host) for the comparison with the local encrypted file. `restore` always requires an explicit filename.

Use a protected shell with the same exported configuration as Compose. Add `--bundled-postgres` and `--restricted` to the preflight when those overlays are in use. The report stays local.

```sh
docker compose build backup
umask 077
REPORT="$(mktemp)"
docker compose run --rm -T --no-deps backup verify "$FILE" --json --max-age-seconds "$RPO_SECONDS" > "$REPORT" &&
  npm run production:check -- --backup-report "$REPORT" --rpo-seconds "$RPO_SECONDS"
```

After verification, replace the `npm` command for a [prepared host](/docs/production/#new-host) with the command below. With offline images add `--images "$IMAGES" --pin "$IMAGE_PIN"` to the same command.

```sh
node scripts/production-check.mjs --host "$KIVRI_HOST" \
  --backup-report "$REPORT" --rpo-seconds "$RPO_SECONDS"
```

Continue only on success and with an empty target. `ageSeconds` is rounded up. `scratchMinBytes` is a lower bound. Reserve additional space for allocation overhead and growth. The offline check trusts your report. Restore independently authenticates the archive and repeats the age check before writing. Older snapshots may have no recorded start time. With an age limit they fail closed. For an explicitly reviewed legacy drill, omit the age limit on both commands and verify the time independently. Do not feed an unknown age into the preflight.

Keep the successful `verify --json` report in a trusted location and transfer it separately. `archiveSha256` covers the entire encrypted file. `--match-report` takes that report on standard input and compares the bytes authenticated during restore. `report_invalid` or `archive_changed` stops the job before the target is written. Verify the file again if it was replaced. Always check the age separately. A checksum alone cannot prove who prepared a report.

```sh
docker compose run --rm -T --no-deps backup restore "$FILE" \
  --max-age-seconds "$RPO_SECONDS" --match-report --json < "$REPORT"
```

For mirrored storage, [repair the empty replica](/docs/storage/#verify-and-repair) after import and check both copies before comparing state. Keep the API stopped throughout.

After a failure retry on a new target. Before switching traffic, verify a known signed release and its blocks.

When a job fails, check the exit code first. With `--json`, `age_unknown`, `clock_skew`, `invalid_time` and `expired` block automatic use of the copy. For `archive_unreadable`, check the key source, available space and the original archive. For `database_not_empty` or `storage_not_empty`, choose a fresh target. Never delete the working database to clear the error. Treat an absent report, an unknown code or `ok: false` as a failed operation.

## Compare a restore before opening traffic [#restore-state]

For a planned drill, block writes, device requests, jobs and logins on the source. Stop the API and automatic backups. Immediately before a manual save, run this with the source Compose configuration. Keep the report in a private, trusted location separate from the backup.

```sh
umask 077
STATE="$(mktemp)"
docker compose run --rm -T --no-deps codepush node dist/infra/storage.js check --state > "$STATE"
```

After a successful restore, switch to the target configuration and the same Kivri version. Set `STATE` to the trusted file. Leave the API stopped.

```sh
docker compose run --rm -T --no-deps codepush node dist/infra/storage.js check --compare < "$STATE"
```

Read `resume` in both reports before starting the API. It counts unexpired, unrevoked database keys, release candidates with a rollout plan, pending release and settings reviews, and queued, sending or retrying notifications. Keep outbound routes isolated until the owners review those items. Matching state can still contain active keys or pending work. The counts do not guarantee an action or include environment credentials. A key may expire during the drill.

Exit 0 confirms matching groups and readable, verified object copies. Exit 2 reports changed groups or damaged copies. Exit 1 means the check could not complete. Resolve discrepancies before proceeding. The unsigned report contains counts and digests for releases, access, approvals, audit and other persistent records. Device telemetry uses counts only. Restoring clears pending OIDC logins and sessions. Users must sign in again.

For a real incident, reconcile all key revocations, permissions, approvals, queued notifications and release sequences since the snapshot against an independent log. A matching snapshot can predate a revocation. Keep traffic closed until access and client compatibility are safe. If the target has accepted new writes, preserve both copies and reconcile them before switching back. See [storage checks](/docs/storage/#verify-and-repair).

### Revoke restored API keys [#restore-keys]

If post-snapshot key revocations cannot be reconstructed, keep management private and arrange independent administrator access first. On a **fresh destination**, add `--revoke-api-keys` to the restore command above. This invalidates every database-issued API key without an existing revocation, including expired keys. The archive and source remain unchanged. The command records one audit entry and returns the count as `revokedApiKeys`. It cannot change external CI, bootstrap, identity provider, release or configuration keys. Rotate and verify those separately.

Use `--compare-revoked` instead of `--compare` only after a restore with `--revoke-api-keys`, before restarting the API. Supply the trusted pre-backup state. The ordinary comparison will report the new audit entry and any changed keys.

```sh
docker compose run --rm -T --no-deps codepush node dist/infra/storage.js check --compare-revoked < "$STATE"
```

Require exit 0 and the same `revokedApiKeys` count as in the restore result. The check accounts for exactly one audit entry and the matching revocation timestamps in memory. All other fields must match. Every issued key must be revoked and no login session may remain. Verify that old credentials fail before issuing replacements with minimal scope. A failed restore can leave partial data. Repeat on a fresh target.
