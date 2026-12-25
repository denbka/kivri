# Kivri 1.0.0 compatibility

| Combination | How to use it |
| --- | --- |
| Server, Console and CLI 1.0.0 | Upgrade together. Compare `cliVersion` and `serverVersion` in `kivri whoami --json`. A missing server version requires a manual check. |
| SDK 1.0.0 with a new native build | Use a fresh runtime. Verify the installed iOS or Android version against the profile. Test your own Release build. |
| Existing SDK 0.3.0 signed clients on server 1.0.0 | Keep the old runtime, keys and compatible payloads until the new binary reaches users. The transition test covers ordinary signed updates and a signed rollback. |
| Module delivery | Rebuild for a separate runtime with the matching host contract. Keep team approvals and signatures independent. |
| Legacy ZIP client | Use a separate, explicitly enabled compatibility installation as described below. Keep the primary device endpoint strict. |

The local test set includes the RN 0.87.1 timer and RN 0.88.1 (CocoaPods) and 0.89.1 (SwiftPM) templates on the iOS simulator and Android emulator. See [observed combinations and limits](../VERIFICATION.md#local-one). A native loader or data format change requires a new compatibility review.

Within 1.x keep the documented SDK entry points, signed payload formats and CLI success fields compatible. Consumers should ignore additional fields and check command exit codes before reading stdout. Human output and internal data structures can change. Document deprecations at least one minor version before removal and move breaking changes to a major release. An urgent security fix can disable unsafe behavior earlier. Document the reason, affected versions and recovery steps in the release notes.

## CodePush compatibility mode

This guide is for the older CodePush protocol. Run commands from the repository root. See the [SDK guide](../site/src/content/docs/docs/sdk.md) and [sample app](../example/README.md) for strict delivery. Keep legacy endpoints isolated. The upgrade process does not turn a legacy binary into a kivri SDK client.

- **Server** — NestJS + Prisma + SQLite, single container, Docker-on-a-VPS.
- **Client** — the unmodified `react-native-code-push` (v9, iOS + Android), pointed
  at your server URL.
- **CLI** — `kivri`, bundles your JS + assets, **signs** and publishes
  releases (`release-react`, `promote`, `rollback`, `patch`, `keygen`, …).
- **Admin** — `admin/`, a separate monochrome web UI for managing apps,
  deployments and releases (rollout, mandatory, disable, promote, rollback,
  signing keys). See [Console](#console).
- **`site/`** — public landing page + documentation (Astro + Starlight, static,
  docs under `/docs/`). `npm run site:dev` / `SITE_URL=https://… npm run site:build`
  → `site/dist/`, deployable to any static host.

The server speaks both the **new** acquisition API
(`/v0.1/public/codepush/*`, used by `code-push@4.x` / `react-native-code-push@9`)
and the **legacy** one (`/updateCheck`, `/reportStatus/*`).

---

## How it fits together

```
   ┌─────────────┐   release-react (bundle + zip + upload)   ┌────────────────┐
   │  kivri│ ───────────────────────────────────────► │  kivri  │
   │     CLI      │                                          │     server     │
   └─────────────┘                                           │  (this repo)   │
                                                             │  SQLite + /data│
   ┌─────────────────────────┐   update_check / download     └────────────────┘
   │ React Native app        │ ◄──────────────────────────────────────┘
   │ + react-native-code-push│      report_status/deploy · download
   └─────────────────────────┘
```

**Model:** `App` → `Deployment` (each has a **deployment key**) → `Release`
(`v1`, `v2`, … — monotonic, immutable). A deployment key maps to one
environment of one platform build, e.g. `MyApp-iOS / Staging`.

### Endpoints

| Method & path | Auth | Purpose |
|---|---|---|
| `GET /health` | – | liveness + DB check |
| `GET /v0.1/public/codepush/update_check` · `GET /updateCheck` | deployment key | is there a newer bundle for this binary? |
| `POST /v0.1/public/codepush/report_status/deploy` · `/reportStatus/deploy` | – | client install result |
| `POST /v0.1/public/codepush/report_status/download` · `/reportStatus/download` | – | client downloaded a bundle |
| `GET /v0.1/public/codepush/download/:blobId` · `GET /download/:blobId` | – | fetch the release `.zip` |
| `POST /management/apps` · `GET /management/apps` · `DELETE /management/apps/:app` | Bearer | manage apps |
| `GET` · `PUT` · `DELETE /management/apps/:app/signing` | Bearer | read / set / remove the app's code-signing public key |
| `POST /management/apps/:app/deployments` · `GET …/deployments` · `GET …/deployments/:dep` · `DELETE …/deployments/:dep` | Bearer | manage deployments (returns keys) |
| `POST /management/apps/:app/deployments/:dep/rotate-key` | Bearer | issue a new deployment key |
| `POST /management/apps/:app/deployments/:dep/release` | Bearer | publish a bundle (`multipart/form-data`) |
| `PATCH /management/apps/:app/deployments/:dep/release/:label` | Bearer | enable/disable, mandatory, rollout, description |
| `POST /management/apps/:app/deployments/:dep/promote/:target` | Bearer | copy latest release into another deployment |
| `POST /management/apps/:app/deployments/:dep/rollback` | Bearer | re-publish an earlier release as a new label |
| `GET /management/apps/:app/deployments/:dep/history` | Bearer | release history |
| `GET /management/apps/:app/deployments/:dep/metrics` | Bearer | download / install / failure counts |

CLI management requests require a bearer token. Deployment operations also accept a scoped CI token. The console can use an authenticated OIDC session.

---

## Release integrity: signing + encryption

Goal: **no one but the holder of the release private key can get code to run in
the app** — not someone on the network, not someone with access to the server's
disk, not even someone who has stolen `ADMIN_ACCESS_KEY` or owns the server.

| Layer | What it stops | Where |
|---|---|---|
| **Code signing (RS256)** — the CLI signs the package hash with an RSA private key that stays on the release machine; the app verifies it with the public key compiled into the binary | substituted / modified bundle from *any* source: MITM, compromised server, leaked admin key | `cli/src/signing.mjs` → native `CodePushUpdateUtils` |
| **Server-side signature gate** — with an app's public key registered, uploads without a valid signature are refused (400) | broken or forged releases ever reaching devices | `server/src/packages/signing.util.ts` |
| **Encryption at rest (AES-256-GCM)** — archives sealed on the volume, blob id bound as AAD | reading bundles off the disk/backups; editing or swapping blob files (download fails with 500) | `server/src/packages/storage.service.ts` |
| **Archive digest** — sha256 of each uploaded `.zip` stored in the DB and re-checked on every download | silent corruption / tampering with plaintext blobs | `AcquisitionService.loadBlob` |
| **TLS** — `PUBLIC_BASE_URL=https://…` | eavesdropping on update checks/downloads | reverse proxy |

### Set it up (once per app)

```bash
# 1. key pair — on the release machine / CI secret store. NEVER commit or upload the private key.
kivri keygen --out ~/.codepush-keys          # RSA-4096: codepush-private.pem + codepush-public.pem

# 2. bake the PUBLIC key into the binary (then ship a new store build)
#    iOS     Info.plist:   <key>CodePushPublicKey</key>
#                          <string>-----BEGIN PUBLIC KEY-----
#                          MIIC…
#                          -----END PUBLIC KEY-----</string>
#    Android strings.xml:  <string moduleConfig="true" name="CodePushPublicKey">-----BEGIN PUBLIC KEY-----
#                          MIIC…
#                          -----END PUBLIC KEY-----</string>

# 3. make the server refuse anything not signed with that key (or: admin → Code signing)
kivri app signing MyApp-iOS --public-key ~/.codepush-keys/codepush-public.pem

# 4. every release
kivri release-react MyApp-iOS Staging -p ios -t 1.0.0 -k ~/.codepush-keys/codepush-private.pem
#    (or export CODEPUSH_PRIVATE_KEY_PATH)
```

Once a binary contains `CodePushPublicKey`, the client **requires** a valid
signature on every update — an unsigned update is rejected on the device even if
the server accepted it. Promote and rollback reuse the original archive, so the
signature carries over.

Archive layout: release zips contain a `CodePush/` folder (`CodePush/main.jsbundle`,
assets, `CodePush/.codepushrelease`) — that path is where the native client looks
for the JWT. The JWT is `{"claimVersion":"1.0.0","contentHash":"<packageHash>","iat":…}`.

**What signing does not cover** — be aware of these:

- **Downgrade within signed releases.** Someone with `ADMIN_ACCESS_KEY` can roll back
  or re-enable an *older* release you signed. Protect the admin key, and disable
  (don't just supersede) releases with security issues — or rotate the signing key
  in a new binary.
- **Private key compromise** = full compromise. Keep it offline/in a CI secret,
  and if it leaks: new key pair → new store build → `app signing --public-key new.pem`.
- Encryption at rest protects the server's disk, not the device: the bundle is
  plaintext JS once installed (that's how React Native runs it).

---

## Quick start (server)

Requires Docker + Docker Compose.

```bash
test -e .env || cp .env.example .env
# edit .env — at minimum set a strong ADMIN_ACCESS_KEY and the public URL:
#   ADMIN_ACCESS_KEY=$(openssl rand -hex 32)
#   PUBLIC_BASE_URL=https://codepush.example.com

docker compose up --build -d
curl -s localhost:3000/health
```

Data (the SQLite DB and all release `.zip` blobs) lives in `./data/` on the host —
back that directory up.

`PUBLIC_BASE_URL` **must** be the URL mobile devices actually reach — it is baked
into every `download_url` the server returns. Behind a reverse proxy set it to the
public HTTPS origin (see [Production](#production)).

---

## The CLI

```bash
npm i -g ./cli          # or: npm link, or run node cli/bin/kivri.mjs
# Inject CODEPUSH_SERVER_URL and CODEPUSH_ACCESS_KEY from a secret manager.
kivri whoami
```

`login` verifies the key and records only the server URL in `~/.kivri.json` (0600). Each authenticated command prompts again. Alternatively export
`CODEPUSH_SERVER_URL` and `CODEPUSH_ACCESS_KEY` (handy in CI).

### Create app + deployments

```bash
kivri app add MyApp-iOS
kivri app add MyApp-Android

kivri deployment add MyApp-iOS Staging
kivri deployment add MyApp-iOS Production
kivri deployment add MyApp-Android Staging
kivri deployment add MyApp-Android Production

kivri deployment ls MyApp-iOS      # prints the deployment keys
```

### Publish a JS-only update

Run from anywhere, pointing at your RN project:

```bash
kivri release-react MyApp-iOS Staging \
  --platform ios \
  --target-binary-version 1.0.0 \
  --project-dir /path/to/app \
  --description "Fix checkout crash"
```

`--target-binary-version` is the **native app version(s)** this JS bundle is
compatible with — an exact version (`1.0.0`) or a semver range (`>=1.0.0 <2.0.0`,
`~1.2.0`). A device only receives a release whose range its `CFBundleShortVersionString`
/ `versionName` satisfies.

Other flags: `--entry-file index.js` · `--dev false` · `--mandatory` ·
`--rollout 25` (percent, sticky per device) · `--disabled` ·
`--bundle-name <name>`.

### Ship, roll out, roll back

```bash
kivri ls MyApp-iOS Staging                       # release history
kivri promote MyApp-iOS Staging Production --rollout 10
# Review each protected revision with another identity before delivery.
kivri patch  MyApp-iOS Production v7 --rollout 100
kivri patch  MyApp-iOS Production v7 --disabled   # stop serving it
kivri rollback MyApp-iOS Production               # re-serve the previous release
kivri metrics MyApp-iOS Production
```

---

## Wiring an existing bare React Native app

Use the existing pinned client only on a separate compatibility server. Verify it supports your React Native version before rebuilding. See the [client guide](../site/src/content/docs/docs/client.mdx) for the public settings.

Point the client at your server + the right deployment key **per platform**.

### iOS — `ios/<App>/Info.plist`

```xml
<key>CodePushDeploymentKey</key>
<string>PASTE_MyApp-iOS_Staging_KEY</string>
<key>CodePushServerURL</key>
<string>https://codepush.example.com</string>
```

### Android — `android/app/src/main/res/values/strings.xml`

```xml
<resources>
    <string name="app_name">MyApp</string>
    <string name="CodePushDeploymentKey">PASTE_MyApp-Android_Staging_KEY</string>
    <string name="CodePushServerUrl">https://codepush.example.com</string>
</resources>
```

Then follow the standard `react-native-code-push` native setup for your RN version
(`MainApplication` `getJSBundleFile()` on Android; `AppDelegate` bundle URL on iOS)
— nothing server-specific there.

### Wrap the root component

```jsx
import codePush from "react-native-code-push";

const App = () => { /* ... */ };

export default codePush({
  checkFrequency: codePush.CheckFrequency.ON_APP_RESUME,
  installMode: codePush.InstallMode.ON_NEXT_RESTART,
})(App);
```

For **release builds per environment**, override the key at runtime instead of the
plist/strings value:

```jsx
codePush({ deploymentKey: __DEV__ ? STAGING_KEY : PRODUCTION_KEY })(App);
```

### Verifying without a device

```bash
KEY=<deployment key>
curl "https://codepush.example.com/v0.1/public/codepush/update_check?deployment_key=$KEY&app_version=1.0.0&package_hash=none&client_unique_id=test"
# -> { "update_info": { "is_available": true, "download_url": "...", "package_hash": "..." } }
```

---

## How an update is served

1. On resume the client calls `update_check` with its deployment key, native
   `app_version`, and the `package_hash` / `label` it is currently running.
2. The server picks the **newest enabled release** whose `--target-binary-version`
   range the device satisfies. If that release's hash equals what the device
   already runs → "no update". A `rollout` below 100 gates it deterministically by
   `client_unique_id`.
3. The client downloads the `.zip`, unpacks it, and **recomputes the package hash**
   over the contents. It must match `package_hash` from step 2 or the update is
   rejected. `kivri` computes that hash the exact way the native client does
   (`server/src/packages/hash.util.ts`, mirrored in `cli/src/hash.mjs`): sorted
   `"<relPath>:<sha256>"` manifest lines, `sha256(JSON.stringify(lines))`,
   ignoring `__MACOSX/*`, `.DS_Store`, `.codepushrelease`.
4. On next restart the new bundle loads; the client posts
   `report_status/deploy` (`DeploymentSucceeded` / `DeploymentFailed`), visible via
   `kivri metrics`.

---

## Configuration

| Env var | Default | Meaning |
|---|---|---|
| `PORT` | `3000` | HTTP listen port |
| `BIND_ADDRESS` | `127.0.0.1` | Compose host interface for the API |
| `ADMIN_ACCESS_KEY` | – (**required**) | Bearer token for `/management/*` |
| `DATABASE_URL` | `file:/data/codepush.db` | Prisma datasource (SQLite) |
| `PACKAGES_DIR` | `/data/packages` | on-disk release blob store |
| `PUBLIC_BASE_URL` | `http://localhost:3000` | origin used to build `download_url` |
| `STORAGE_ENCRYPTION_KEY` | – | 32-byte key (`openssl rand -hex 32`); seals release archives with AES-256-GCM. **Back it up** — blobs are unreadable without it. Blobs stored before it was set stay readable. |
| `ADMIN_PORT` | `8080` | host port of the admin container (bound to `127.0.0.1`) |

### Production

- Use the [strict delivery checklist](../site/src/content/docs/docs/production.md) and [public listener](../infra/edge/README.md) for new deployments. Admin uploads belong on a private HTTPS endpoint.
- Keep a separate host for legacy clients and expose only the required device routes. Keep all management, authentication, health and monitoring endpoints private.
- Test restoring the database and encrypted blobs together. Store backup keys separately.
- Review [signing and rotation](../site/src/content/docs/docs/access.md) before the pilot.

### Postgres instead of SQLite

Use the [PostgreSQL Compose overlay and S3 setup](../site/src/content/docs/docs/operations.md). Test an encrypted backup and restore before switching environments.

---

## Console

The [Console](../admin/README.md) runs as a Vite + React app served by nginx. It proxies `/api/*` to the server. Sign in with a personal key. Keep the bootstrap token for provisioning. The app follows the system light or dark theme.

Manage signed releases, stage percentages, review production, rotate keys and inspect the audit log. The Analytics tab includes running versions, successful launches, failed launches, cache reuse and flag exposures. Choose notification channels per deployment. The release private key stays in the signing job.

```bash
docker compose up -d --build        # server on :3000, admin on 127.0.0.1:8080
# dev:
npm run dev                          # server :3000
npm run console:dev                    # admin  :5173, proxies /api → :3000
```

The admin port is bound to localhost on purpose — expose it through your VPN or an
authenticated HTTPS proxy, not to the internet.

---

## Local development

```bash
npm ci --ignore-scripts
test -e .env || cp .env.example .env            # SQLite file path works as-is for local runs

npm run dev      --workspace server     # watch mode on :3000 (runs prisma db push)
npm test         --workspace server     # jest: hash, signing, sealed storage, acquisition
```

`server/src/packages/hash.util.ts` and `cli/src/hash.mjs` are intentional
duplicates — keep them in lockstep; `server/test/hash.util.spec.ts` guards the
algorithm.

---

## Limits

Native changes need a new app binary. This protocol supplies one complete archive. Use the [module guide](../site/src/content/docs/docs/modules.md) for independently versioned JS. Capacity planning and storage maintenance remain operator tasks.
