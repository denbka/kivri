---
title: Production checklist
description: Verify the configuration, isolate traffic and rehearse recovery.
---

## Verify a kit in a closed network [#verify-a-kit]

Obtain the SHA-256 digest of the ZIP through a separate trusted channel. A checksum delivered next to the file is insufficient for this step. With Node 24, `tar`, `shasum` and `unzip` available, set `KIT_SHA256` to that digest and `KIT_ARCHIVE` to the absolute path of the ZIP. Start in an empty private directory.

```sh
umask 077
test -n "$KIT_SHA256" && test "$(shasum -a 256 "$KIT_ARCHIVE" | cut -d ' ' -f1)" = "$KIT_SHA256" &&
  unzip -q "$KIT_ARCHIVE" && cd kivri-1.0.0 &&
  node scripts/inspect-kit.mjs && node scripts/check-dependencies.mjs --offline
```

Stop on any error. Keep the report and compare the five CycloneDX inventories with your approved component list. The check reads the full file list, the archives, the embedded SDK and the dependency locks without installing packages. Set `KIVRI_KIT` to this verified directory for [CLI setup](/docs/cli/#install-and-log-in).

The kit contains source, compiled web assets and npm packages. Prepare compatible Docker images by digest, npm and Prisma caches, a browser and any native toolchains separately. Keep credentials and local application caches out of the transfer. From a trusted checkout holding the matching ZIP and checksum in `artifacts/`, run `bash infra/qa/kit.sh --inspect` with the exported digest. Use `--offline` for the full cached test run under network isolation. Perform registry signature and vulnerability checks separately with access to the registry.

### Run the CLI without a registry [#offline-operator]

Use an absolute path for `KIVRI_KIT` and a new private directory for `KIVRI_TOOLS`. The following installs the two release archives and five pinned packages with an empty npm cache. It leaves the checked kit and the application unchanged.

```sh
umask 077
mkdir "${KIVRI_TOOLS:?}" &&
  cp -R "${KIVRI_KIT:?}/artifacts/." "$KIVRI_TOOLS/" &&
  npm ci --prefix "$KIVRI_TOOLS" --offline --ignore-scripts --no-audit --no-fund &&
  export PATH="$KIVRI_TOOLS/node_modules/.bin:$PATH" &&
  kivri --version --json
```

Run `kivri` in the same shell. The SDK here is for a local import check. Your app still installs its SDK and compatible React through its own package manager. Use the original tarballs in `artifacts/offline/` to populate your approved mirror. Local Console setup, running the full tests and building a mobile app require additional dependencies.

## Prepare a new host [#new-host]

For a new host that will use [offline images](#offline-images), go directly to that section before creating a profile.

Run from the verified kit root with Node 24 as the Unix account that will own the data. Use a protected parent outside any source checkout and replace the device origin. Preview first. For an existing installation skip generation and follow the [upgrade procedure](/docs/production/#upgrade-and-return).

```sh
KIVRI_HOST="$HOME/.kivri-host"
node scripts/prepare-host.mjs https://updates.example.org "$KIVRI_HOST"
node scripts/prepare-host.mjs https://updates.example.org "$KIVRI_HOST" --write
```

The first command writes nothing. The second requires a new directory. It creates a private `kivri.env`, `config-public.pem`, `data/` and `backups/` and runs the local deployment check. No containers start. PostgreSQL, monitoring and the restricted backup profile are preselected. For SQLite add `--sqlite` to both generation commands.

Save the credentials separately in your secret manager. Set up personal access before disabling the bootstrap key. The public file pins configuration only. Keep the release signing key separate. Adjust the 1 GiB backup scratch space, 12-hour interval and 14-copy retention to your data and recovery objectives. Plan off-host copies.

Run from the verified kit root. Shell variables can override [Compose settings](https://docs.docker.com/compose/how-tos/environment-variables/variable-interpolation/). Reuse the function below for all subsequent `docker compose` commands. Avoid printing the resolved configuration, which contains secrets.

Use your local Unix Docker context and Compose v2 without Docker environment overrides. `--host` checks the private profile, the configuration key pair, resolved services, distinct loopback ports, mounts, container privileges and backup isolation. It starts no services. Keep the three directories at 0700 and `kivri.env` at 0600, with no links. Compare the printed configuration key ID with your trusted value before connecting the app. Follow the [rotation procedure](/docs/access/) to replace it. For custom deployments use `--env-file` and check Compose separately.

```sh
node scripts/production-check.mjs --host "$KIVRI_HOST"
kivri_host_compose() {
  env -i HOME="$HOME" PATH="$PATH" docker compose --env-file "$KIVRI_HOST/kivri.env" "$@"
}
```

Each source installation gets its own project and local image tags so a rehearsal cannot replace the old installation's tags. Keep these values in `kivri.env`. The prepared profile uses `CONFIG_SIGNING_KEY_BASE64`. A path on your host is not a container mount. Use the [manual setup](#manual-host) for custom key mounts.

After configuring private access, TLS and monitoring, use these commands only on a fresh isolated source installation. The first command pulls the pinned monitoring images. The build needs its own dependencies. Start with registry pulls disabled. Skip all three commands for [prebuilt images](#offline-images).

```sh
kivri_host_compose pull prometheus grafana
kivri_host_compose build
kivri_host_compose up -d --no-build --pull never --wait --wait-timeout 180
```

Check [network separation](#separate-public-and-private-routes) and [the running services](#running-host).

## Inspect the deployment before starting it

### Manual configuration [#manual-host]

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

### Use prebuilt images [#offline-images]

If a separate image bundle is available, choose the directory for the host CPU. Keep it read-only and use a local Docker Engine with no concurrent writers. Set `IMAGES` to its absolute path and `IMAGE_PIN` to the SHA-256 of `images.json` obtained independently from the trusted builder. Do not trust an archive or a script on the basis of an adjacent checksum.

The tested combination uses Docker API 1.49 or later with the [containerd image store](https://docs.docker.com/engine/storage/containerd/). The ID in the bundle identifies the selected platform manifest. Stop if your image store reports a different ID. Keep the existing tags intact.

```sh
node scripts/images.mjs "$IMAGES" "$IMAGE_PIN"
```

Review the platform, six CycloneDX reports and the resolved image list. Only `--load` imports local images. It checks existing tags and verifies IDs after import. `--loaded` verifies without importing. On failure stop and inspect the local daemon before retrying.

```sh
node scripts/images.mjs "$IMAGES" "$IMAGE_PIN" --load
```

Use a new private destination as described in [host preparation](#new-host). Run from the verified kit root. For SQLite add `--sqlite` to both preparation commands.

```sh
KIVRI_HOST="$HOME/.kivri-host"
node scripts/prepare-host.mjs https://updates.example.org "$KIVRI_HOST" --images "$IMAGES" --pin "$IMAGE_PIN"
node scripts/prepare-host.mjs https://updates.example.org "$KIVRI_HOST" --images "$IMAGES" --pin "$IMAGE_PIN" --write
```

The private `images.compose.json` fixes the platform, tags and `pull_policy: never`. Keep the verified image kit available for preflight. The command below checks all six loaded image IDs and the active database profile without loading or starting anything. Connect your own [private monitoring](/docs/operations/#monitoring) using `METRICS_TOKEN`. This profile leaves Grafana disabled.

```sh
kivri_host_compose() {
  env -i HOME="$HOME" PATH="$PATH" docker compose --env-file "$KIVRI_HOST/kivri.env" "$@"
}
node scripts/production-check.mjs --host "$KIVRI_HOST" --images "$IMAGES" --pin "$IMAGE_PIN"
```

Confirm the IDs again before startup. Check private routing, TLS, volumes, backup and approval policies. Only on a new isolated installation, run `kivri_host_compose up -d --no-build --pull never`. For an existing installation, start with the [return plan](#upgrade-and-return).

## Check the running host [#running-host]

On macOS, [Docker Desktop runs the daemon in a Linux VM](https://docs.docker.com/engine/storage/bind-mounts/). The host checker in the original v1.0.0 source can reject a correct mount if Docker reports an extra `/host_mnt` prefix. Use the updated host tools from a reviewed checkout for this case. They accept only the exact Desktop path, destination and access mode in both Engine records. Keep the original paths in the profile.

A healthy status can come from the wrong command. `--running` also checks the configured health probes and intervals, restart policy, temporary filesystems and core limits for the prepared services. Compare your Docker settings with the [Compose service reference](https://docs.docker.com/reference/compose-file/services/).

After startup, wait for Docker health checks and the first scheduled backup. Finish temporary jobs first. Keep traffic isolated. For prebuilt images append `--images "$IMAGES" --pin "$IMAGE_PIN"`.

```sh
node scripts/production-check.mjs --host "$KIVRI_HOST" --running
```

The check reads local Docker metadata. It compares running services, image IDs, startup commands, users, environment, port bindings and data mounts with the prepared profile. It starts nothing and sends no application requests. If a value differs, check for shell overrides or changes since startup. Reconcile them before switching traffic. Verify TLS, access, monitoring and recovery separately.

To check the latest scheduled backup on a prepared host, choose your maximum age in seconds. This source installation example uses 24 hours. Run in a private shell. For a prebuilt kit add the same image directory and pin to the final command.

```sh
RPO_SECONDS=86400
REPORT="$(mktemp)" &&
  kivri_host_compose run --rm -T --no-deps --pull never backup verify latest \
    --json --max-age-seconds "$RPO_SECONDS" > "$REPORT" &&
  node scripts/production-check.mjs --host "$KIVRI_HOST" --running \
    --backup-report "$REPORT" --rpo-seconds "$RPO_SECONDS"
```

With `--host`, the check also hashes the newest encrypted file in `backups/` and compares it with the trusted report. It reads the full file. Repeat both commands if a new backup arrived between them. A broken or future-dated latest copy fails the check. For [restore](/docs/operations/#back-up-and-restore), select a specific filename and verify the report again.

## Separate public and private routes

Expose only `POST /device/resolve`, `POST /device/events` and `GET /device/chunks/{hash}` over rate-limited HTTPS. See `infra/edge/`. Keep management, metrics and Console private. Exclude credentials, query strings and payloads from logs.

## Rehearse a release

- Test real sign-in, role removal, signing denial and [independent approval](/docs/rollout/).
- On physical iOS and Android devices test offline starts, missed pushes, low storage, interrupted downloads and an unconfirmed launch.
- Stop delivery, check alerts, rotate keys and sign a rollback. [Restore a backup](/docs/operations/#back-up-and-restore) in isolation, verify hashes and record recovery time. Arrange an independent security review.

## Upgrade and return

- **Record the baseline.** Keep the exact server, backup image, Console and CLI versions, image digests, configuration and verification keys. Record approved, pending and paused releases with sequence and hash, the latest settings revisions, roles and revoked credentials. Protect this record separately. Set a recovery time objective (RTO) for the entire return to service and a recovery point objective (RPO) for the maximum loss of changes. [Estimate capacity and costs](/docs/server/#traffic-and-cost).
- **Restore in isolation.** Rehearse on an empty database, object prefix and replica with a distinct project and no route to real devices or notification receivers. Restore the [verified snapshot](/docs/operations/#back-up-and-restore). Rebuild and verify the replica before granting traffic. Keep release and team private keys outside the API. Review schema differences before starting a new image. Compose can synchronize the schema on startup.
- **Check the new stack.** Use a matching CLI and Console. Exercise [OIDC and role removal](/docs/identity/), deny self-approval, check that revoked access stays denied, verify audit records and compare active and pending releases with the baseline. Confirm the storage check, a fresh signed reply, the absence of shared caching, the previous SDK and the corrected release on test devices. Test alert delivery independently.
- **Cut over once.** Stop all writers, including device traffic and background jobs. Take and verify a final copy. Repeat the checks against the isolated target. Only one stack may accept writes. Record the clock from isolation until a working service is verified, including permissions and object reads. Measure actual data loss separately.
- **If the checks fail**, keep the new stack isolated. Before any new writes, revert routing to the verified old environment. After new writes, freeze both sides, preserve both copies and reconcile releases, sequence numbers, approvals, jobs and revocations. Prefer a forward fix. Restore a reviewed state to a fresh target and repeat acceptance before reopening. Never merge live data directories or reuse lower sequences.

### Rehearse capacity

Use an isolated machine with the locked root, SDK and example dependencies, a local Docker Engine with Compose v2 and cgroup v2, OpenSSL and an unprivileged user. The short check runs six eight-second series. Replacing `--capacity-smoke` with `--capacity` runs each series for 15 minutes. Both use temporary local fixtures and require no customer endpoint.

```sh
node infra/qa/production.mjs --restricted --capacity-smoke
```

The profiles run 50 and 100 checks per second over local TLS with PostgreSQL and HTTPS object storage. Compare the signed reply, patch, fallback blocks and synthetic receipts separately. Record p95, p99, errors and skipped starts. The fixture discards a valid patch before requesting all blocks. It measures API traffic, excluding native application time, a real CDN and end-user networks.
