# End-to-end tests

Each ID identifies a scenario. One test can exercise several scenarios in sequence. See [mobile, infrastructure and manual checks](field-checks.md) for the separate release checklist.

## Kivri 0.2.0 on 2026-12-23 <a id="release-020"></a>

- Clean macOS arm64 checkout, Node 24.24.0 and npm 11.21.3. All five installs used `--ignore-scripts`. Dependency checks, signatures, SBOM, formatting, example TypeScript, lint and Jest (9), SDK (59), server (47), integration (103), `test:example`, packaged `test:init` and both loopback demos passed. The app installed through npx previewed and delivered signed builds on both platforms, then exercised comparison, recovery and undo.
- Built the combined site, standalone docs and Pages. The link checks covered 201 canonical pages across both builds and 102 Pages URLs. All 11 Docs MCP tests passed. A fresh demo served current install instructions and the Hermes section in English, Russian and German, plus help for deploy, bundle and console.
- Chrome with axe. Local Pages passed. macOS logged sleep during the first Console run. Two cases timed out and one was cancelled. Repeating `test:browser` with the same limits and idle sleep inhibited passed all six Console cases, the demo and both documentation builds.
- Checked the local kit with `KIT_SHA256=d46dafafb10d1bb24ea979db436f033e45a80e95f9e71a84534fed1eef6ec567 bash infra/qa/kit.sh`. A sleep event interrupted the first layout pass. The same ZIP passed the full rerun, including the 1,080 layout checks, both demos, signatures, npm installs, matching package bytes after builds under umask 077 and 022, and offline publish dry runs.
- Rebuilt 12 Hermes fixture pairs with the example. Native code extracted from the candidate SDK passed the macOS and JVM journal checks. Each patch matched the pinned generator on the same input. Benchmarks used the pinned control from the project checklist and disposable caches. No push was sent to an app.
- Repeated `npm run test:init` using the source archive for tag `v0.2.0` and the CLI package from [GitHub Releases](https://github.com/madreir/kivri/releases/tag/v0.2.0). Both iOS and Android completed the signed update flow in the disposable app.
- [Release Kivri](https://github.com/madreir/kivri/actions/runs/51367950837) passed Verify, release and publish on the first attempt. Installed both public packages from npm with a fresh cache, `--ignore-scripts` and React 19.2.3. Verified CLI versions and help, SDK exports, React imports, lockfile integrity, the embedded SDK and the Xcode hook. `npm audit` reported zero findings and `npm audit signatures` verified eight registry signatures and five attestations. Repeated `test:init` using the npm tarball. Both targets passed.

## Reproduce the automated checks

Use Node 24 in a clean checkout. Run commands from the repository root. Tests generate disposable keys, databases and storage. The notification receiver runs on loopback. Keep production credentials and customer data out of fixtures and logs.

```sh
npm run deps:check -- --offline
npm ci --ignore-scripts
npm ci --prefix sdk --ignore-scripts
npm ci --prefix site --ignore-scripts
npm ci --prefix site/mcp --ignore-scripts
npm ci --prefix example --ignore-scripts
npm run deps:check
npm run format:check
npm run verify
npm run test:example
npm run site:build && npm run docs:build && npm run docs:check
npm run test:mcp
```

`verify` builds the server and SDK, runs their unit tests and the CLI, targeting, comparison, identity, OTA and control suites, then builds Console. After building, use `npm run test:e2e` to repeat those suites. To exercise a specific Android bundle, set `TEST_BUNDLE` to its absolute path for that command.

Run browser checks separately after building Console and both documentation targets. Playwright is installed with the site. CI and the example use an installed Chrome browser and OpenSSL with support for `req -addext` to issue the temporary HTTPS certificate.

```sh
PLAYWRIGHT_CHANNEL=chrome npm run test:browser
npm run site:pages
PLAYWRIGHT_CHANNEL=chrome npm run test:pages
```

## Local Staging

Run `npm run verify`, then `npm run test:example`, `npm run pack:release` and `PLAYWRIGHT_CHANNEL=chrome npm run test:init`. Use a warm npm and Prisma cache. The Metro test uses a simulated native journal.

| ID | Steps | Expected result |
| --- | --- | --- |
| LOCAL-01 | Plan both platforms, then try an ambiguous entry, an existing profile and a custom host. | Dry runs and unsupported apps leave the app and home untouched. |
| LOCAL-02 | Connect the two directories and inspect Console, profiles and API ports. | Separate platform signing keys, signed settings and Staging scopes. Management stays off the device port. |
| LOCAL-03 | Push, stop, restart, push again and undo with and without local edits. | Ports, profiles and versions persist. Undo refuses edits and restores unchanged files. |
| LOCAL-04 | Install the CLI tarball in a fresh npm app and run init via npx. Sign in at three viewport widths. | Autolinking works for both targets and the dashboard fits at 1360, 820 and 390 px. |
| LOCAL-05 | Build and push both Metro bundles, launch with test stores, restart and disconnect. | Each signed v1 confirms independently. User changes outside managed files survive. |
| LOCAL-06 | Occupy the requested admin and device ports in turn, then release the port and retry setup, check and undo. | The CLI reports a busy port before creating keys or admin files. The retry uses the released port. |
| LOCAL-07 | Claim a device port during npm installation, retry before and after releasing it, run check, stop, restart and undo. | No early application changes or CI token. Retry keeps the signing key and port, then clears the pending state. An interrupted attempt with an uncertain result stops before provisioning. |
| LOCAL-08 | Try console before init, verify and restart an existing service, then list each platform. | No implicit installation. URL, login and local state persist. The stopped service permits a local plan. |
| LOCAL-09 | Use the packed CLI to inspect both targets, open Console and deploy via Metro in a stock app. Read each bundle back. | Independent signed releases have matching hashes on iOS and Android and each SDK confirms its own launch. |
| LOCAL-10 | Pause and resume each signed release, open the exact and stale URLs in installed Console after login, sync via SDK. | The current link shows the expected hash. The stale link has no action dialog. Only the enabled release reaches a fresh client. |
| LOCAL-11 | Install the CLI tarball, switch between empty iOS and Android deployments, copy each CLI example and run the verified plan and preview arguments. | Each command pins the matching app, channel and platform. At 320 px the first copy button is in view. Plan selects one target, preview verifies the signature and both histories stay empty. |
| LOCAL-12 | Deploy two different signed Metro updates from the installed archive and confirm each with the example SDK store on each platform. Compare the latest pair. | v2 and v1 each have one reporting install. Status is insufficient and failure delta is absent. |
| LOCAL-13 | Use the installed SDK on iOS and Android profiles. Drop block requests through push and two launches, restore the network, stage the actual signed v2 and confirm it with the simulated store. | Installed CLI and server agree on waiting, one affected installation, staged and finally recovery on v2 with the same display code. |

## Multi-app projects

Run `node --test tests/projects.mjs` after building the server. The browser cases run with `npm run test:browser`.

| ID | Steps | Expected result |
| --- | --- | --- |
| PROJECT-01 | Provision platforms, trigger a duplicate name, attach an app twice and submit stale edits. | No partial records, duplicate membership or stale changes. |
| PROJECT-02 | Compare a scoped viewer with an administrator over two time windows. | Counts respect deployment permissions, deduplicate reused ZIPs and exclude private identifiers and credentials. |
| PROJECT-03 | Try removing a populated project. Detach its apps and remove the empty project. | The deployment key and both releases survive. |
| PROJECT-04 | Create a project using the keyboard. Inspect key options and replace one platform in Settings. | The form offers only the project apps. App access is limited and the app can be reattached. |
| PROJECT-05 | Filter a reported failure, open the deployment and check a viewer on narrow screens in Russian and German. | Only affected projects match. Restricted team controls and other apps remain hidden. |
| PROJECT-06 | Upload a signed build, approve it and submit a second release for review. | Active release v1 remains at 10% while v2 awaits approval and after its proof expires. Fallback works across a page of expired releases and excludes a disabled v1. |

## Delivery safeguards

Run `node --test tests/safeguards.mjs` after building the server and SDK. The browser case runs in `npm run test:browser`.

| ID | Steps | Expected result |
| --- | --- | --- |
| SAFE-01 | Select a legacy target for proof export or pass an unexpected digest. | The CLI reads history but never submits a rollback. |
| SAFE-02 | Race a stale edit, hold a stage above its automatic limit and test expired, current and reused confirmations. | Only an independent and fresh confirmation for that revision allows a healthy stage to advance. |
| SAFE-03 | Queue 50 unavailable Sentry rows, route a stop to four test destinations and retry a failed test. | Only subscribed events arrive. Verify the signature, viewer restrictions, redaction and stable event ID. External chat APIs are simulated. |
| SAFE-04 | Report 32 failures from 375 devices, then a 33rd at a threshold of 8.8%. Repeat the worker tick. | Exactly one stop at equality, even after reaching 100%. |
| ALERT-01 | Enable a scoped destination with the keyboard, edit its events at 390 px and queue a test. | The queue shows the correct channel at 1280 px. No outbound delivery is needed. |

## CLI integration

Run `node --test tests/init.mjs tests/doctor.mjs tests/push.mjs tests/deploy.mjs tests/bundle.mjs` after building the server. These checks use Swift and Kotlin hosts, a disposable React Native CLI fixture, isolated homes and a local strict API. The packaging check calls the CLI input filter directly.

| ID | Steps | Expected result |
| --- | --- | --- |
| CLI-01 | Preview iOS initialization with a deployment key starting with a dash and both dry-run forms. Try an invalid dry-run value. | Preview lists two changes. Invalid input fails. The host and config remain untouched. |
| CLI-02 | Supply identical release and settings pins, a private PEM, a remote HTTP URL or an invalid runtime. | Each invocation fails before writing config. |
| CLI-03 | Initialize iOS twice, then change the server under the same runtime. | The host and public pins are written once. The leading dash in the deployment key is preserved. A changed server requires a new runtime. Android stays unchanged. |
| CLI-04 | Add Android with explicit emulator HTTP, change the iOS runtime, then disable iOS. | The updated iOS runtime reaches Swift. Disabling iOS leaves the Android profile and Debug guard in place. |
| CLI-05 | Initialize a Kotlin host with a custom bundle loader. | Initialization stops and preserves the loader and existing config. |
| CLI-06 | Stage a bundle with a Metro dependency image. Try a key path, source file, archive, hidden file, symlink and top-level dependency tree. | The bundle and image survive. The filter refuses each unsafe input. |
| CLI-07 | From an empty directory with incomplete credentials run the version command, its shorthand and JSON output. | Plain text and JSON match the installed CLI package. No login is required. |
| CLI-08 | Read module help through both entry points and on the publish command. Request release help. | Module version syntax and owner decisions are present. No keys are printed and no command is executed. |
| CLI-09 | Supply invalid modes or opt in on an existing legacy runtime. Initialize a new iOS runtime and change its subset, omit the option and choose `none`. | Invalid profiles fail. The new host keeps the selected options on repeat and runtime change and retains server and key checks. |
| CLI-10 | Configure a stock Kotlin host and a package list with manual additions. Try a custom loader, modify the generated branch and disable delivery. | Package initialization runs once, Debug stays on Metro, custom hosts fail closed and disabling restores the guarded path. |
| CLI-11 | Pass a stray deployment, a different command's options or duplicate flags to release. | Validation stops preview, export and upload. |
| CLI-12 | Replace the target app, deployment, runtime, platform, version, minimum sequence or public key in a profile. | The dry run, export and upload all fail before signing a different scope. |
| CLI-13 | Use a scoped CI identity to preview and push an app and version. | Metro builds the same hash. The server verifies the proof and holds the upload for review. |
| CLI-14 | Link an existing PEM and build defaults, override the input and rollout once, then unlink. | Only references are stored in the user's private directory. The profile, source PEM and saved defaults stay unchanged. |
| CLI-15 | Generate a named key and try a weak key, an unsafe name, overwrite and the previous pin. Register and initialize the new key. | New key files stay private and outside the app. Signing succeeds only with a trusted key. |
| CLI-16 | Publish two revisions with push and release. Approve both independently, then roll back with an incorrect and a verified hash. | The verified rollback uses the original hash and a new signed sequence and requires another review. |
| CLI-17 | Push as a scoped operator by a Unicode server project name, then try local-only lookup, a different platform and an unknown project. | Only the matching app, platform and deployment resolve. Local commands require an exact app or a link. |
| CLI-18 | Add workstation login data or a local project registry to prepared input. | Both are rejected before signing. |
| CLI-19 | Have the build output a symlink, include a login file or replace the profile during packaging. | No ZIP is exported. |
| CLI-20 | Request the overview, push help and full reference without login. | The overview fits 70 words and 25 lines. Both help entry points agree for deploy, bundle, console and push and detailed commands remain accessible. |
| CLI-21 | Link iOS and Android to one name with distinct signing keys. Try ambiguous, stale and conflicting options. | Only the selected profile signs. No management calls are made offline. |
| CLI-22 | Link a simulated KMS key and override the signer with environment variables or flags. | The explicit signer wins for one call. KMS signing in a dry run needs explicit consent and is blocked offline. |
| CLI-23 | Change the management URL, replace a linked key with another trusted key or loosen file permissions. Also try linking an in-project key or symlink. | Signing and server checks fail closed. Local validation remains available when the management URL changes. |
| CLI-24 | Link a profile with credentials in the device URL or invalid app, platform, deployment, runtime, delivery and version fields. | No link is persisted and the same profile fails the dry run. |
| CLI-25 | Remove the profile while resolving a server project by name. | The original lookup is the only request. The CLI refuses to sign. |
| CLI-26 | Export with the wrong settings pin, then with the right one and explicit false dev mode. | The wrong pin produces no files. The correct inputs yield a signed archive. |
| CLI-27 | Make the Metro fixture replace a saved login during build. | The changed management server stops the operation before preview and neither endpoint receives the proof. |
| CLI-28 | Try a missing signer, an empty signing variable, an explicit override and a changed key in doctor. | Errors omit the key path. Explicit selection wins for one command. Doctor detects the changed linked signer locally. |
| CLI-29 | Invoke the protected CI script with PROJECT and a profile, then with the explicit APP arguments. Try ambiguous names, missing signing data and HTTP. | Both offline checks return a matching signed package hash. CI retains its default 10% rollout and rejects unsafe calls. |
| CLI-30 | Run push with just preview or offline and try false or conflicting mode flags. | The server preview and local check agree. Neither mode creates a release or uploads bytes. Invalid combinations fail. |
| CLI-31 | Replace saved build defaults with and without force. Corrupt the stored rollout. | Listing shows only the intended defaults. A corrupt file stops publishing and unlinking without rewriting it. |
| CLI-32 | Ask for a sequence, expiration or deployment list without a runtime. Try invalid deployment names for a signed release. | A plain compatibility dry run still works. Scope options require a signed runtime and valid names. |
| CLI-33 | Link a signing key and a default rollout. Plan, preview and submit one signed bundle with a scoped CI identity. Compare the old and new short options and inspect the resulting label. | No preview upload. The hash matches, independent review stays pending, list and show agree. Changing the management endpoint blocks reads and writes. |
| CLI-34 | Plan both profiles with incomplete management credentials and a sentinel bundler. Try conflicting modes, aliases, a missing platform, wrong channel, runtime, version or percent. | No Metro invocation, ZIP or release. Errors are machine readable. |
| CLI-35 | Save different rollout defaults for two names in the same checkout, then change the channel. | Ambiguous or stale links block the plan and submission. |
| CLI-36 | Preview, submit, repeat and change the revision of a protected release. Test a viewer and an active automatic plan. | Preview is read-only. Revision, role and consent guards apply. Approval remains independent. A manual percentage cannot clear automation. |
| CLI-37 | Search signed releases before limiting the list. Try the wrong platform, channel, unsupported options and ambiguous boolean values. | The older match is returned. The original history is preserved on errors. |
| CLI-38 | Read a release, edit it as a different operation and submit the old revision. | The server returns 409 and keeps the intervening edit and the previous rollout. |
| CLI-39 | Use the app pin with the correct channel and platform, then change only the expected app. | Plan, preview and submission use the chosen target. A mismatched app stops the build and blocks bundle reads and edits. |
| CLI-40 | Compare a pair of reviewed signed releases as a viewer. Include an incompatible range, pending revision, repeated reports and a lower failure threshold. | Only a compatible pair is used. Sample counts, threshold and change in percentage points match the existing report. No per-device data or edits. |
| CLI-41 | Request a mismatched pair, invalid date range, incompatible version, other app or deployment, write flags and the other platform. | Invalid inputs stop the request. The platform with no signed history reports no release. Original history is unchanged. |
| CLI-42 | Read recovery with a scoped viewer. Choose v1, the newest approved release, group, page and period. Try invalid inputs and check history. | JSON matches the management report. Terminal output distinguishes v1 from v2 without private IDs. Invalid selectors leave history unchanged. |

## Signed delivery

Run `node --test tests/delivery.mjs`. The CLI publishes to a local strict server. The SDK uses an in-memory store and simulated boot transitions. [Mobile checks](field-checks.md#mobile) exercise the native loaders.

| ID | Steps | Expected result |
| --- | --- | --- |
| OTA-01 | Use an invalid token. Try to remove signing in strict mode and access deployments inside and outside CI scope. | Invalid access returns 401. Strict removal returns 400. CI can read allowed history but cannot remove signing or publish outside its scope. |
| OTA-02 | Build a signed ZIP offline, change its JS, then upload the original and repeat its sequence. | Modified bytes fail signature verification. The original installs as a signed release. Duplicate sequence fails. |
| OTA-03 | Check a compatible Android client, then change binary version, runtime and platform separately. Call the legacy check. | Only the compatible SDK client gets v1. The legacy endpoint answers HTTP 200. |
| OTA-04 | Set a targeted flag and JSON config. Read with and without the matching attribute. Try a string flag and fractional rollout. | Flag switches from fallback to true, JSON keeps its shape and both invalid writes fail. |
| OTA-05 | Omit the local HTTP opt-in. Inject an empty manifest, wrong app, deployment, runtime, version, sequence floor or bad signature. | Client rejects insecure transport and each invalid offer. No installation journal is committed. |
| OTA-06 | Return corrupt bytes for a requested chunk. | Hash mismatch stops staging before journal creation. |
| OTA-07 | Make the first pin verifier throw and the next succeed. Sync twice, simulate a trial and call `ready()`. | Second pin verifies the package. Second sync reports pending. Confirmed v1 bytes match the source. |
| OTA-08 | Insert a prefix into the JS, corrupt one cache entry and publish mandatory v2 for a selected audience. | Others stay current. Eligible clients reconstruct exact v2 bytes, reuse blocks, download fewer bytes and receive the mandatory bit. |
| OTA-09 | Replay v1 after confirming v2. | SDK rejects the older sequence. |
| OTA-10 | Promote using the wrong hash, then the expected hash. Resolve before review. Try CI approval and a stale revision, then approve with a second identity. | Wrong hash and stale revision return 409. CI review returns 403. Production offers the release only after approval. |
| OTA-11 | Make two identical requests at 50% rollout. | Both select the same release label for that installation. |
| OTA-12 | Configure a 50% failure threshold for two devices. Report one failure after one successful install. | Release stops and promotion is refused. |
| OTA-13 | Request rollback without proof, then use a new signed authorization for v1 at sequence 3. | Unsigned request fails. The client receives rollback label v3. |
| OTA-14 | Inspect seven-day analytics after repeated reads and launches, then delete the flag. | Two flag variants yield two exposures, one active device, at least two installs, one failure and an automatic stop. The raw device ID is absent. Only the config remains. |
| OTA-15 | Rotate the signer. Roll back with only the new key, then supply the previous public key and verified source hash. | First attempt fails. The successful release preserves the source hash, changes signer and resolves under the new label. |
| OTA-16 | On an isolated strict server deliver the rotated release through a simulated push and through startup alone. Inject an untrusted key and stale label. | The wrong key fails before storage. Each valid path resolves once, verifies the exact bytes, stages the eligible version and confirms the simulated trial. |

## Binary Hermes patches

Run `npm run verify` for `tests/hermes.mjs` and the SDK tests. Then run `npm run test:example`, `npm run pack:release` and `PLAYWRIGHT_CHANNEL=chrome npm run test:init` with a warm npm and Prisma cache. Both documentation builds are checked by `npm run docs:check`. The [native comparison](mobile/README.md#hermes) and launch checks are recorded in [field checks](field-checks.md).

| ID | Steps | Expected result |
| --- | --- | --- |
| HBC-01 | Capture a Release bundle, try disabled, plain and mismatched inputs and plan a standard Xcode phase. | Only a compatible profile uses the private base. Dry run preserves history. Undo restores the original phase. Custom phases stay untouched. |
| HBC-02 | Deploy, approve and request a signed bundle from a new and an older SDK. Follow with a tiny change. | One external patch or verified blocks reconstruct the same hash. A tiny patch in the proof needs no additional GET. |
| HBC-03 | Drop a patch reference before inventory, tamper with a sidecar, upload the original and publish more versions. | Inconsistent references stop maintenance. Missing or modified bytes stop upload. An accepted matching archive seeds the cache. Only three recent bases and the native build remain. |
| HBC-04 | Install the packed CLI, dry-run init, connect the stock app, capture compiled bytecode with the installed SDK, dry-run deploy on both platforms and undo. | The iOS helper is executable. Both previews show a smaller binary patch. The project file is restored exactly. |
| HBC-05 | Inspect OpenAPI in the combined and standalone docs builds. | Both expose the optional block lengths and patch hashes, Base64 sidecar and binary response. |
| HBC-06 | In Chrome, open Analytics at 390 px after an almost fully saved transfer. Switch between English, Russian and German. | All three languages show savings above 99.99% without rounding up to 100%. The report fits. |
| HBC-07 | Export a target with 800 KiB of new data for four local bases and upload with the expected hash. Request each delta by digest. | The CLI summary and previews omit the external data. The 4–6 MiB sidecar uploads as a single field. All four responses larger than the block limit match their hashes. |
| HBC-08 | Roll back to an approved signed Hermes release with a higher sequence and new approval. Check a second proof using an explicit previous key. | The original patch remains available for a trusted same-key rollback. An explicit previous key carries only the reviewed target content. Inventory still verifies the original archive. |
| HBC-09 | Exhaust a download and send the ready receipt for the same release before its download receipt, as observed after a fast reload. | Recovery still reports the confirmed release. The later download receipt cannot move it back to the staged group. |

## Silent update hints

Run `node --test tests/push-relay.mjs` with a simulated FCM transport and `npm --prefix sdk test` with fake timers and React. No provider credentials are needed.

| ID | Steps | Expected result |
| --- | --- | --- |
| PUSH-01 | Change a signed webhook body, timestamp, size, scope or event type. | Invalid requests fail. Tests and unrelated events require no OAuth token. |
| PUSH-02 | Deliver duplicate and concurrent events to the same receiver. | One fixed silent topic hint is sent without release details. |
| PUSH-03 | Simulate a missing token, transport failure or HTTP 429. Retry successfully. | Failures return 503 with an empty body. Accepted sends are deduplicated. |

SDK tests cover all eight trigger combinations, a shared push and startup transfer, the 1,999 and 2,000 ms boundary, slow analytics, offline and corrupt responses, headless wakes, visibility changes, paused polling and late results. The screen stays mounted on resume. A pending update starts only before the app becomes usable.

## Access, settings and rollout

Run `node --test tests/release-controls.mjs`. The test advances a controlled clock, inserts synthetic device reports and invokes the worker explicitly. Sentry and webhook checks use a local HTTP receiver.

| ID | Steps | Expected result |
| --- | --- | --- |
| CTRL-01 | Require signed settings without a key, then set an invalid boolean. | Both configurations fail initialization. |
| CTRL-02 | Issue viewer, operator and approver keys. Read identity, list keys as viewer and create an app as operator. | Identity returns the pinned public key. Both unauthorized operations return 403. |
| CTRL-03 | Rotate a viewer key, revoke its replacement, try a past expiry and inspect key listings. | Rotation preserves identity. Old and revoked credentials return 401. Past expiry fails and listings omit token values. |
| CTRL-04 | Register the configuration key as the release key. Then use a distinct key, create Production and try to disable protection as operator. | Key reuse fails. Production starts protected and the operator cannot remove the restriction. |
| CTRL-05 | Refresh a Unicode setting with a non-ASCII attribute, then request strict resolution without a nonce. | Valid signed text survives unchanged. Missing nonce returns 400. |
| CTRL-06 | Replay a response on a new request, change its values, remove the proof or expire it. | SDK rejects each response and returns the local default. |
| CTRL-07 | Upload to Production. Attempt self-review and operator review. Try a zero-minute schedule. | Upload stays pending. Both reviews return 403. The invalid schedule returns 400. |
| CTRL-08 | Have another operator add automation. Review a stale revision and attempt review as the uploader. Approve with the separate approver. | Rollout starts at 1%. Stale revision returns 409. Uploader still gets 403. The reviewed revision records the approver. |
| CTRL-09 | Save the same enabled plan again. | Approval and the start of the observation window stay unchanged. |
| CTRL-10 | Send duplicate successes from one device, add a second, then advance one minute per stage. Temporarily replace the trusted signer. | Expansion requires two devices, elapsed time and a trusted release. Each qualifying tick advances one step through 5%, 25%, 50% and 100%. Saving full rollout again as 100 or null preserves approval and monitoring. |
| CTRL-11 | Resolve at full rollout, rotate with overlap and retire the previous pin. | Old signed content is offered during overlap and disappears on retirement. |
| CTRL-12 | At 100%, report one failure and one success against a 25% threshold. | Next evaluation disables the release and records an automatic stop. |
| CTRL-13 | Deliver events to the local webhook and Sentry endpoints. Return 503 once, make the retry due and run delivery twice. | Webhook HMAC matches. The Sentry envelope carries the stop event. Exactly one retry is scheduled. All deliveries reach sent status without duplicates on the last tick. |
| CTRL-14 | Resume, reject the pending revision, remove protection and edit the rollout. | Resume requires review. The later edit remains pending and the device receives no offer. |
| CTRL-15 | Inspect audit records after a denied operator action. | Actor and 403 are recorded. The operator’s token is absent. |

## Release checks and AWS KMS

Run `node --test tests/doctor.mjs`. These [CLI checks](../../site/src/content/docs/docs/doctor.md) use disposable keys, a loopback management server and a local AWS CLI stand-in. The KMS fixture exercises the process and signature protocol without cloud credentials or live AWS requests.

| ID | Steps | Expected result |
| --- | --- | --- |
| PRE-01 | Initialize Swift and Kotlin fixtures. Check both platforms, then select iOS with an expected runtime, version and public key. | The SDK, loaders and signing pins pass. The profile stays unchanged. |
| PRE-02 | Change both native runtime IDs, SDK version, Android version and iOS signing key. Add a credential, then disable the profiles. | Doctor reports mismatches and credential risk, redacts the secret and rejects an explicitly selected disabled platform. |
| PRE-03 | Dry-run a signed iOS bundle offline. Export it separately with `--out`. | Both package hashes match. The sidecar proof matches the ZIP and verifies locally. Management receives no requests. |
| PRE-04 | Supply invalid metadata, conflicting options, a missing bundle payload, private key material and an environment file. | Each invocation exits unsuccessfully before contacting management or persisting an archive. |
| PRE-05 | Preview a signed rollout with one synthetic device. Inspect the authenticated request. | The preview receives only metadata, proof and samples. The CLI reports approval, reach and sample eligibility. |
| PRE-06 | Reject the preview on the server, then supply an unexpected credential field in the sample. | Both checks fail. The invalid sample stays local and no upload occurs. |
| PRE-07 | Compare two release labels for a specified number of days. | The CLI reads the requested deployment and passes both labels and the time window. |
| PRE-08 | Try an offline Android build without a local bundler. Install a fixture bundler that checks its environment, then dry-run, export and upload to loopback. | The first attempt fails locally. All three paths produce the same package hash. The bundler receives no management, signing, backup or service credentials. |
| PRE-09 | Check both prepared hosts, then change the SDK capability, switch types or native guards. | Doctor accepts matching profiles and reports incompatible builds. |
| KMS-01 | Request a KMS dry run first without opt-in, then with explicit signing permission. | The first run makes no AWS calls. The second fetches the key, signs a 32-byte digest, verifies the signature and removes the temporary digest. |
| KMS-02 | Export a KMS-signed package, then sign a rollback from trusted history with a newer sequence and `--out`. | Both proofs verify. The rollback reads history and writes its proof locally. |
| KMS-03 | Try an alias, competing signing options, private key material in the bundle, an unavailable provider, bad key metadata and an incorrect signature. | Unsafe input fails before any KMS call. Each case fails without exposing credentials or exporting a release. |

## Release preview

Run `node --test tests/preview.mjs` after building the server. The suite uses a signed iOS bundle, a temporary database and an isolated encrypted package directory.

| ID | Steps | Expected result |
| --- | --- | --- |
| SIM-01 | Preview a signed package in protected Prod as admin. Try a Stage CI key, viewer and unknown token. | The proof verifies, review is required and reach is unknown. Unauthorized requests return 403 or 401. |
| SIM-02 | Resolve five installations with repeated checks, changed versions, another runtime and platform. Include settings-only and another deployment. Age the records, disable collection and run cleanup. | Two of five match, yielding an estimate of one at 50%. The reach table omits raw IDs, runtimes and attributes. Stale rows are excluded and pruned. Collection respects the switch. |
| SIM-03 | Alter the signed platform, version, runtime, sequence, hash and proof. Omit runtime in strict mode. Send invalid rollout, audience, version and sample lists. | Conflicts block release. Missing proof is unchecked. Malformed input and more than 100 devices return 400. |
| SIM-04 | Run CLI dry-run with a signed proof, 50% rollout, audience and 26 synthetic profiles. Compare database counts and storage before and after. | No ZIP, release, chunk, audit or analytics write. Targeted reach is unknown. Profiles show platform, runtime, version, current package, sequence, audience and rollout exclusions. |
| SIM-05 | Publish the package with the same targeting. Resolve each profile and repeat preview. | All 26 decisions match the offers. Reusing the sequence is blocked and the next label changes. |
| SIM-06 | Pair a valid ZIP with the hash or proof of a different valid package. Separately change platform and sequence. | All four uploads return 400 before any release, chunk or blob is saved. |
| SIM-07 | Preview 100 profiles above 100 KiB with optional null metadata. Check missing proof, send the same large payload to resolve and exceed 2 MiB on preview. | The signed preview returns 100 samples. A null proof stays unchecked. Both oversized requests return 413. |
| SIM-08 | Pin the dry-run package hash in a rebuild, export and upload. Change the bundle or supply a different hash, then submit a matching artifact. | A mismatch stops the CLI before signing, exporting or sending the ZIP. A matching release and the next signed sequence upload successfully. |

## Release comparison

Run `node --test tests/comparison.mjs` after building the server. The suite uses a disposable SQLite database, synthetic releases and loopback HTTP. See [Release comparison](../../site/src/content/docs/docs/comparison.md) for the response fields.

| ID | Steps | Expected result |
| --- | --- | --- |
| CMP-01 | Read an empty deployment anonymously, with a scoped CI key and outside the key's deployment. | Anonymous access returns 401, out-of-scope access returns 403 and the scoped response reports `no_release`. |
| CMP-02 | Read as viewer with one release, then add mixed runtimes, target ranges, pending, rejected and stopped releases. Try each label parameter independently. | A singleton reports `no_baseline`. The default pair is stopped v10 against v2. Empty samples report `low_sample` and null rates. |
| CMP-03 | Submit repeated ready, crash, rejected and download reports. Mix in anonymous, unrelated, future and old observations. | Each release counts four devices, with crashes taking precedence. Candidate failure rises by 25 percentage points and reuse by 55. No device ID, pseudonym or deployment key appears. |
| CMP-04 | Expand the common window from seven to ten days. | An eight-day-old outcome and download enter the sample. Candidate reuse is 42.86% and the failure difference is +15 percentage points. |
| CMP-05 | Raise the minimum to five, then enable a 50% failure threshold for four devices. Reverse the pair, check stored releases and equalize failure rates. | Health deltas disappear below the minimum. The boundary returns `threshold`, reversing returns `improved`, equal rates return `stable` and reads leave releases unchanged. |
| CMP-06 | Supply repeated, malformed or incompatible parameters, and labels unavailable to this deployment. | Invalid comparisons return 400. Pending, rejected, missing and out-of-scope releases return 404. |
| CMP-07 | Record an anonymous legacy download without byte counters. | The download increments the total, device count stays zero and reuse and its delta are null. |

On 2026-12-17 all seven cases also passed with a separately generated PostgreSQL client and a temporary PostgreSQL 17.12 container. An additional local timing check added 100,000 synthetic outcomes and 20,000 download events. After two warm-ups, 20 sequential HTTP reads measured 72.9 ms p95 on SQLite and 202.5 ms p95 on containerized PostgreSQL. These measurements describe this fixture and host.

## Recovery

Run `node --test tests/recovery.mjs` after building the SDK and server. The test runs a signed local deployment with simulated device storage. The SDK suite also checks the two-second budget, shared requests, cache, late transfers and bounded replay.

| ID | Steps | Expected result |
| --- | --- | --- |
| REC-01 | Probe missing access, a different deployment, pending and approved signed releases, invalid queries and reason codes. | The scoped reader gets a bounded private report. Unauthorized requests and arbitrary reasons fail. |
| REC-02 | Lose a push download, use the same opening twice, start again offline and reconnect. | One waiting installation becomes one delivery failure only after the later attempt reaches the server. No launch stop, raw ID, key or exception text. |
| REC-03 | Stage the same patch, start it, lose the confirmation and restore connectivity. | The same release-scoped code progresses through waiting, delivery failure, staging and confirmed recovery. |
| REC-04 | Interrupt the first trial, observe fallback, publish v2 and confirm it with the same installation. | No rollback of the sequence floor. The old version counts separately. Only the later v2 confirmation counts as recovery on a newer release. |
| REC-05 | Send a legacy rejection and three identical download and launch receipts concurrently. Request an empty second page. | The legacy report has unknown stage. Repeated receipts count once each. Full-period totals stay stable. |
| REC-06 | In the scoped alert test, opt in to download failures via CLI, feed a wait and a failure, drain twice with mocked webhook and Sentry. | Waiting is unavailable for alerts. The new event is off by default. Only the opted-in channels get a single failure with its reason and no installation identifier. |

## OpenID Connect

Run `node --test tests/oidc.mjs` after building the server. A loopback provider serves discovery, token and JWKS endpoints with temporary RSA keys. The test simulates consent and handles redirects and cookies manually. No external identity provider or production credentials are required.

| ID | Steps | Expected result |
| --- | --- | --- |
| IDP-01 | Start sign-in, validate the authorization URL and complete the code exchange with two groups mapped to one operator role. Inspect the cookies, identity and temporary database. | S256 PKCE, client authentication, redirect URI and RS256 validation succeed. Host-only, secure HTTP-only cookies carry the flow and session. The actor is pseudonymous. Storage omits raw credentials and state. |
| IDP-02 | Repeat a completed callback, change state, omit the flow cookie and expire a pending flow. | All four requests fail before another token exchange. |
| IDP-03 | Return test tokens with the wrong nonce, audience, issuer, expiration or signing key. | Each callback fails without issuing a session. The existing valid session still works. |
| IDP-04 | Return empty, unmapped, conflicting or malformed group memberships. Then restore one valid role. | No invalid membership issues a session. Previous access is revoked. Signing in again restores the same actor ID. |
| IDP-05 | Try to read access keys as an operator. Update a flag from an unrelated origin, without the session header, then with the correct origin, session and actor headers. | Unauthorized requests are denied and leave settings unchanged. The valid update succeeds and appears under the operator in the audit log. |
| IDP-06 | Sign the same subject in as an approver. Reuse the previous operator cookie and attempt a flag edit as approver. | The actor ID stays stable, the old role loses access and the setting revision remains unchanged. |
| IDP-07 | Try cross-origin logout, then sign out from the configured admin origin. Reuse the cookie. | The first attempt preserves the session. Valid logout clears the cookie and invalidates server-side access. |
| IDP-08 | Sign in again and set the stored session expiration in the past. | Management requests with the expired cookie are denied. |
| IDP-09 | Restart without OIDC configuration and check discovery and sign-in. | Discovery reports `enabled: false`. Starting login returns 404. |
| IDP-10 | Submit a write with a missing, different or outdated actor, then repeat after the provider changes the role. | A stale tab receives 401 and the setting stays unchanged. After refreshing identity, ordinary role permissions apply. |
| IDP-11 | Use two groups with the same role but different scopes. Change the scope of a signed-in operator. | Conflicting grants fail. Prior sessions expire, stale tab bindings fail and the new deployment restriction is enforced. |

## Console browser

Run the [browser commands](#reproduce-the-automated-checks) with a locally signed iOS fixture. The tests serve the production UI build on loopback with temporary API instances. UI-09 uses an HTTPS proxy and follows the complete authorization code flow.

| ID | Steps | Expected result |
| --- | --- | --- |
| UI-01 | Bootstrap an app, Production, signing and three personal identities. | Signing becomes active and each new key can sign in. |
| UI-02 | Upload ZIP and metadata as operator. Enable automation, sign in as approver and accept v1. | The preview shows the hash and audience at desktop and mobile widths. Operator sees a pending release without review controls. Approval changes the state to live at 1%. |
| UI-03 | Pause as the operator, add a flag, open analytics and save integration preferences. | The release becomes disabled. Flag, release health and save confirmation appear. |
| UI-04 | Use a viewer at 390 × 844 in dark mode. Inspect Safety and filter the audit log by review. | No horizontal overflow, upload or policy-save controls. Audit results appear and the browser records no errors. |
| UI-05 | Resolve two synthetic devices, one compatible. Preview a wrong runtime, targeted metadata without a proof, then the signed build. Upload it after preview and promote the approved release to Staging. | Invalid scope blocks upload. Targeting hides the estimate. The verified build estimates one device and requires Production approval. No ZIP leaves the browser during preview. Staging uses its own review setting. |
| UI-06 | Approve a second compatible build. Compare both before reports and after 20 devices report readiness for each. Send one crash for v2 and download counters for both. Reverse the labels, then check mobile view. | Sparse samples hide health deltas. A crash overrides readiness. v2 shows +5 pp failures, −5 pp successes and +25 pp cache share. Reversing the pair reverses the signs. The comparison fits a 390 px viewport. |
| UI-07 | Check sign-in with SSO disabled. Simulate discovery and an HTTP-only cookie callback, reload and sign out. Repeat with an interrupted logout. | The SSO link appears only when enabled. Management and logout requests use a same-origin cookie and the session header without a bearer token. Logout clears local state. A failed logout also shows a warning. |
| UI-08 | In two Chrome tabs sharing one cookie jar, simulate SSO as a viewer in the first tab and as another operator in the second. Open Audit log in each tab. | The initial identity request omits `X-Now-Actor`. Later requests and logout include the original tab’s ID and role. The stale tab receives 401 and clears its local session. The operator tab retains access. |
| UI-09 | Use Chrome with a temporary HTTPS certificate, the built console, Nest and a loopback issuer. Sign in as an operator, read the audit log, then sign in as the same subject with the approver role in another tab. Refresh the first tab and sign out in the second. | Both authorization codes are exchanged. The secure HTTP-only cookie opens a session and the callback appears in the audit. The original tab receives 401 after the role change. Logout clears the cookie and local session. |
| UI-10 | Set a config owner and expiry three days ahead. Search by owner, filter by expiry, archive and restore, disable and re-enable, expire and delete. Backdate an untouched flag by 31 days. | Archive and expiry return the fallback on resolve. Restore returns the original JSON. The console sends revisions on every change and delete. The unused flag appears under Stale. |
| UI-11 | Configure a flag with a conversion goal, 50% rollout and a five-device minimum. Use assignments from resolve, report five and four exposures, then add the fifth fallback device. Change the owner and inspect results as a mobile viewer. | A 100% rollout or identical values block the experiment. Small samples hide conversions and rates. Three versus one conversions yield 60% versus 20% and +40 pp. Changing owner preserves the experiment. The viewer has no edit controls. |
| UI-12 | Set a 2.5 pp regression limit for 15 minutes, a 10% absolute limit and a 20-device minimum. Approve v2 before resuming v1. Report 20 successes on each, one v2 crash and a fresh success. Advance the worker by 16 minutes and search the audit for regression. | The stage waits for a baseline and then samples. Healthy changes to watching at +5 pp. The stage stays at 1% and stops with one failure among 21 devices. The viewer sees the stop reason and both samples on mobile. |
| UI-13 | Open a flag edit on a phone. Update its owner via the API and submit the old draft. Open Delete and repeat the concurrent update. | Both stale requests receive 409. The draft stays available for inspection and the latest owner remains after cancelling. |
| UI-14 | Delay the first app list, return HTTP 503 and retry using Enter. Open the creation dialog, cycle focus in both directions and press Escape. Create the app and deployment, then select Android on a 320 px dark viewport. | Loading and failure are distinct from an empty workspace. Retry succeeds. Tab stays in the dialog and Escape returns focus to the trigger. The example uses the correct platform, runtime and offline ZIP output. |
| UI-15 | Review an enabled Production release, then preview promotion to unprotected Staging. Confirm the destination, edit and preview again. | Approval stays unavailable until the reviewer confirms hash and scope. Immediate delivery needs explicit rollout confirmation. Repeating preview clears the previous confirmation. |
| UI-16 | Open the sign-in form in Russian at 320 px. Submit an invalid test key, use keyboard type-ahead to switch to German, then reload. Block storage in a fresh browser with an unsupported locale. | The error changes language, the draft survives switching and only the language persists on reload. With storage blocked, English is the fallback and manual selection still works. |
| UI-17 | Switch among all three languages in a signed-in session. Check an Android command, filter and edit a flag, compare releases, and inspect the mobile viewer. | App and deployment names, the command, filter, flag key and numeric comparison stay unchanged. Localized labels and units appear, and the pages fit the viewport. |
| UI-18 | Sign in to an isolated console, open Modules at 1360 px in both color schemes and resize to 390 px. Open the menu with Enter, focus a link and press Escape. | The sidebar shares the page background, leaves room for the content and collapses on mobile. Escape closes it and restores focus. |
| UI-19 | Open the landing demo in DE, RU and EN at 390, 320 and 1360 px. Use the keyboard to open and dismiss the menu and visit the deployment tabs. | Language, layout, deployment label width and focus hold. The original workspace session and locale survive. |
| UI-20 | Approve Wallet-iOS v4, simulate 25%, inspect analytics, pause, roll back to v3 and switch reviewer. | A different reviewer approves v5. Audit reflects rollback. Reset restores v4. |
| UI-21 | Upload a sample in Staging, preview and promote to Production. Approve with Sam, disable a flag and review it, retry and test notifications. | The candidate, flag history and delivery rows update locally. |
| UI-22 | Select cards 1.2.0, check versions, preview a module release, vote for the team, then approve independently. Reload. | Version and review state change, then reset. No HTTP writes, API reads, external requests or script errors in the browser demo. |
| UI-23 | Visit all six English demo entry screens at 1360 × 900. Wait for data and fonts, count visible controls and words in main. | At most 596 words, 108 controls and one primary action per screen. No document overflow. |
| UI-24 | Open history with Enter, filter by previous status, notes and runtime, clear an empty result, inspect v2, use Escape, Back, Forward and reload. | Status honors the whole feed. Search is local, focus returns to the row and history survives reload. |
| UI-25 | Inspect a flag and a module, visit runtime settings, change report period, switch reports, inspect keys, automatic stop and deletion. | Filters, drafts, period and focus survive expected transitions. Keys are masked on return. Visiting a screen does not mutate data. |
| UI-26 | Open Safety directly in the isolated API demo, reload, open Flags, select lessons and visit Releases. Observe the actual GET requests. | Safety and the list skip release history, totals and detailed analytics. Flag details fetch analytics. Releases fetch history and totals. |
| UI-27 | Traverse 18 deployment screens in the combined demo in English, German and Russian. Switch between light and dark at 10 widths from 320 to 1360 px. | No page overflow, clipped controls or competing primary actions. With ADMIN_TEST_AXE set, check the English screens at 320 and 1360 px in both themes. |
| UI-28 | In the built Console, sign in, measure decoded initial scripts, interrupt the lazy report import, return to Releases and reload Analytics. | Initial JS is within the 493,300 byte budget. A localized failure leaves navigation usable and the report loads after recovery. |
| UI-29 | Enter a draft owner, leave a required key and experiment goal blank and put malformed JSON into the value and audience on other panels. Save from a different panel. | The relevant panel opens and the first error receives focus. No request until the draft is valid. Owner, expiry and rollout survive navigation. |
| UI-30 | In the original demo state, use Enter to open release review, upload, flag and config at 1360, 390 and 320 × 840 in three languages. Switch editor panels and close with Escape. | At most five initial editor fields. All initial forms fit without scrolling except phone reviews, which improve on the English baseline. One primary action, no horizontal overflow, keyboard focus returns to the opener. |
| UI-31 | As the second reviewer, inspect the package hash and expand archive details on a real signed release. | Visible hash matches the upload. The complete archive digest is present. Opening details does not enable approval. |
| UI-32 | Inspect an empty standalone deployment and select Android, preview, submit and offline ZIP examples with the keyboard. | Only one command is visible. The target follows the selection. CLI submission includes interactive confirmation. The ZIP example survives language and viewport changes. |
| UI-33 | Select both package files, introduce invalid JSON and close the editor. Activate preview, then correct the metadata. Open the sample metadata with the keyboard across three locales. | Two file fields initially. Bad JSON opens the editor with focus, preserves the ZIP and sends no data. Subsequent preview and upload use the corrected data. |
| UI-34 | Open Recovery from Analytics with a signed v2 and real test reports. Use Enter and Space, interrupt a request, change release, switch to a narrow viewer in three languages. | A downloaded retry is still unconfirmed. Both staged installs are visible, failure history is expandable, filters retain focus, stale data disappears and retry succeeds. |

## Documentation browser

Run `node site/scripts/browser-check.cjs` after both site builds.

| ID | Steps | Expected result |
| --- | --- | --- |
| DOC-01 | Open the combined and standalone home pages. Follow the links to signed updates and the SDK. | The demo and native integration instructions open under the current URL prefix. |
| DOC-02 | Open API explorer, choose approval, set v99, enter malformed JSON and then revision 99. | The command targets v99. Invalid JSON disables copying. Valid input updates the preview. |
| DOC-03 | Check the home page and core guides at 390 × 844. Return to desktop width and search for approval. | No horizontal overflow or page errors. Search returns at least one result on each host. |
| DOC-04 | Select preview, comparison and sign-in discovery in both API explorers. Change both labels and the window, then clear the fields. | Each command targets the correct route. Clearing the fields removes the query. Only the two management commands include an authorization header. |
| DOC-05 | In both explorers select a conversion, exposure, experiment summary and staged plan. Check the generated cURL. | Payload and authentication match the selected route. Mobile layouts include all rollout guides. |
| DOC-06 | In both documentation builds, switch the API explorer between English, Russian and German. Cycle through every endpoint, break the JSON, open the admin guide and search for approval. | The summaries, controls and validation follow the language. All 75 default cURL previews are identical across languages. Localized guide links and search results keep the chosen prefix. |
| DOC-07 | Reopen the site root with a saved preference. Switch languages, follow the explorer link and change the language on a deep link and the 404 page. Check the home page, introduction, explorer and a guide at 320, 390 and 801 px. | The preference, page and fragment survive navigation in both builds. Every language fits the viewport. |
| DOC-08 | Plan module versions and build both kinds of signed uploads. Choose a module error event. | Both explorers generate a source-free plan, multipart proof with or without JS, and a versioned event. |
| DOC-09 | Generate a setting restore with review required. Set a cursor on pending requests. | Both layouts preserve the review precondition and query cursor. |
| DOC-10 | Replace the approval search with the localized phrase for selective rollback and open the migration guide from the results. Repeat in all three languages on both builds. | The result opens the Modules guide on the current origin and retains the selected language and URL prefix. |
| DOC-11 | Use Enter to open Install for AI agent on each landing page. Switch clients by keyboard, copy commands and inspect editor links. Close with Escape, the close control and the backdrop. | Focus returns to the trigger. Five options point only to the configured endpoint. URL parameters cannot modify the install command. |
| DOC-12 | Open the inline installer from each introduction on both builds at 320, 390 and 1280 px across the three languages. Decode both editor links and capture copy attempts in a browser stub. | Commands, JSON, editor protocols and server name match the client. No editor opens automatically. All samples fit. |
| DOC-13 | Disable clipboard access after a successful copy. | The endpoint is selected for manual copying with a localized hint. |
| DOC-14 | Load the landing page and each installation guide with JavaScript disabled. | The trigger links to the guide. All five configurations and two editor links are readable. Inactive copy controls stay hidden. |
| DOC-15 | Open the landing footer and licensing guide in English, Russian and German at 320, 390 and 801 px. Check the guide on both documentation builds. | The footer targets the selected language. All three license links appear without horizontal overflow. |
| DOC-16 | On both documentation builds, open the SDK guide in all three languages. On the combined site compare contact links below the feature list. | One support block per article and one after the features. The two links match at 320, 960 and 1440 px. |
| DOC-17 | On each localized landing page, select the demo, sample app, SDK and release examples with the keyboard. Check the copy button clears the tabs. Test copy, blocked clipboard access, reduced motion and the links to the guides. Also switch examples without JavaScript. | One example is visible at a time. The panel keeps its height. Only code is copied, or selected for manual copy. The sample links to the timer guide. The release example is a single push command. Cache and delta sizes use decimal units. All twelve features and the local Staging guide link to the current language. |
| DOC-18 | Crawl both builds. Compare canonical URLs, alternates, metadata and Markdown with sitemaps and indexes. Compare the three guide sets. | Every canonical page is reachable. Each guide has three localized descriptions, matching section IDs and identical code blocks. Error pages stay out of the sitemap. Test logs and the former roadmap stay out of the site. |
| DOC-19 | Disable JavaScript in Chrome. Follow links between the product, documentation, text index and SDK in each language. Open the SDK at 1440 px with scripts enabled. | The overview and language links work as ordinary anchors. The index contains the SDK and its Markdown includes the block reuse example. The outline leaves space for the article. |
| DOC-20 | Follow the signed OTA instructions to CLI setup in English, Russian and German on both sites. | The daily push and one-time link commands render under matching section IDs. |
| DOC-21 | Run `npm run site:pages` and `PLAYWRIGHT_CHANNEL=chrome npm run test:pages`. Check the sitemap, HTML, Markdown and assets. Change languages, use search, then repeat UI-19–22 under the project prefix. | The three languages, canonical links and search results stay under `/kivri/`. The static site offers local MCP instructions. The demo has no API traffic. |
| DOC-22 | Run docs:check against the SVG optimizer resolved from Astro. Match the first child of a group and a sibling by class. | The two paths retain their own styles after optimization. Neither selector leaks to the other path. |

## Docs MCP

Run `npm run test:mcp` after building both sites. The [installer and service](../../site/src/content/docs/docs/ai.mdx) use a public index. HTTP checks start an isolated loopback listener without credentials. See [client and proxy checks](field-checks.md#docs-mcp) for tests with actual clients.

| ID | Steps | Expected result |
| --- | --- | --- |
| MCP-01 | Compare both snapshots with the CLI help, canonical HTML and headings. | Published pages and CLI versions agree. Anchors resolve. Code examples survive without the Starlight component source. |
| MCP-02 | Search for release preview, native fingerprint, Docs MCP and rollback in English, German and Russian. | The relevant guide ranks first. Each result can be read by identifier. An unknown topic gives no matches. |
| MCP-03 | Read a long synthetic guide by following `nextOffset`. Try reading past the end. | The chunks reproduce the complete page in order. An invalid offset fails. |
| MCP-04 | Generate endpoints for HTTPS and loopback HTTP. Try remote HTTP, user info, paths, query strings, fragments and shell punctuation. | Only trusted origins produce install commands. |
| MCP-05 | Send `initialize` and `notifications/initialized` for 2025-11-25 and `server/discover` for 2026-07-28. List tools. | Both revisions expose the same release, resources and three read-only tools. |
| MCP-06 | Search for a module rollback, read a matching section and request overview, push, module and full CLI help. Repeat the guide query with explicit language codes. | Both transports return the requested translations, matching URLs, module plan and original CLI help. |
| MCP-07 | List resources and request a full guide at the cited page URL. | The list matches the published snapshot. Markdown contains the selected section. |
| MCP-08 | Try an unavailable release tool, unrelated URLs, file paths, unknown pages and invalid or extra arguments. | The server returns a protocol or validation error with no action or document. |
| MCP-09 | Check real and forwarded hosts, origins, authorization, other methods, query strings and unrelated routes. | Only a trusted POST to `/mcp` succeeds. No cross-origin access is enabled. |
| MCP-10 | Send invalid JSON, a batch, invalid media types, bodies at and above 16 KiB, mismatched routing headers and an unsupported protocol revision. | Malformed or oversized inputs fail. A valid request at the exact limit succeeds. |
| MCP-11 | Interleave 48 reads from both protocol generations. | Responses keep the requested IDs, guide URLs and protocol format. No session is created. |
| MCP-12 | Start a loopback demo. Read setup pages, localized Markdown and the three full texts. Request package files and the old QA paths. | All client commands and guide URLs stay local. The full texts include their own SDK pages. Private and removed paths return 404. The build remains unchanged. |

## Native compatibility

Run `node --test tests/fingerprint.mjs`. These [fingerprint checks](../../site/src/content/docs/docs/fingerprint.md) use temporary native projects, disposable signing keys and loopback HTTP.

| ID | Steps | Expected result |
| --- | --- | --- |
| FP-01 | Preview and run `init --fingerprint`. Change only the runtime, copy the checkout and convert Swift line endings. | The preview writes nothing. All four calculations return the same digest. |
| FP-02 | Run `fingerprint -p ios --record`, edit JS and JS-only dependencies, and add generated files and excluded credential paths. | Repeating the command keeps the original digest. A signed local dry run passes. |
| FP-03 | Add a Swift file. Retry recording, initialization, doctor, preview, export and release. Then select a new runtime. | The old pin stays unchanged. No ZIP or request is produced. The new runtime gets a fresh digest. |
| FP-04 | Change an Android dependency source, the npm lock entry for a native module, React Native and shared C++. | Android-only changes leave the iOS digest intact. Native version and shared source changes alter the digest. |
| FP-05 | Export and submit a matching prepared bundle with `--expected-fingerprint`. Change Podfile.lock, record a different local pin and then delete the profile. | The first upload reaches loopback. The independent CI pin blocks both later attempts. |
| FP-06 | Supply invalid digests and link a Swift file to an external location. | Each check exits unsuccessfully without exposing the target. |
| FP-07 | Make the local bundler add a native file while producing JS. | The post-build check detects the change before signing or export. |
| FP-08 | Run doctor with an expected digest against missing and disabled profiles, with and without a platform selector. | Both cases fail without reporting a successful fingerprint check. |
| FP-09 | Link Android src/main outside the checkout, link a dependency outside the project and configure an escaping codegen path. | The CLI rejects each unsupported layout. |
| FP-10 | Set app codegen input to `.`, pin iOS and edit ordinary JS, an Android spec and a TypeScript declaration. Then change a shared native spec. | Only the shared spec invalidates the iOS pin and blocks a dry run. |
| FP-11 | Update a direct dependency's Android component and a shared module under two codegen library directories without changing its version. | Android detects its platform change. Both platforms track shared codegen inputs. |
| FP-12 | Select a sibling package for codegen, use a linked ancestor and link a spec under the app root. | Each scan rejects the unsafe path before reading the linked source. |
| FP-13 | Change a Gradle password, comments and spacing. Then change Hermes, the new architecture and ABIs individually. Supply an invalid engine option. | Only build options alter Android's digest. iOS stays stable. Invalid values stop the check without appearing in output. |
| FP-14 | Pin each prepared native host, then switch the download triggers. | Only the JS profile changes. Both native fingerprints remain stable. |

## Relative regression stops

Run `node --test tests/regression.mjs` after building the server. The suite uses signed fixtures, an injected worker clock, a temporary SQLite database and loopback notification receivers. All 14 cases also ran against an isolated PostgreSQL 17.12 database with a separately generated Prisma client. See [Regression guard](../../site/src/content/docs/docs/regression.md).

| ID | Steps | Expected result |
| --- | --- | --- |
| REG-01 | Attach malformed rules, then an empty regression object. | Invalid settings return 400. Defaults are 2 percentage points, 15 minutes and 24 hours. |
| REG-02 | Run two ticks on a first release with enough successful devices. | No compatible baseline holds the rollout at 1% and records one audit transition. |
| REG-03 | Reach the absolute failure limit during this hold. | Delivery stops immediately with one event and an absolute-limit audit reason. |
| REG-04 | Mix disabled, unapproved, incompatible and retired-key releases with stale, future, anonymous and duplicate telemetry. | The nearest eligible baseline is v2. Two candidate devices and one baseline device produce `low_sample`. |
| REG-05 | Reach the exact threshold and repeat existing outcomes beyond the sustain interval. | The stage remains `watching`. Duplicate outcomes cannot confirm a stop. |
| REG-06 | Add a successful installation to recover. Exercise a new stage and a second breach. | Rollout advances to 5%, resets its sample and starts a fresh watch. Updated counts alone create no audit entries. |
| REG-07 | Run three simultaneous ticks at the sustain boundary after a new outcome. Resolve again. | One stop event and one stop audit are committed. The SDK endpoint offers v2 instead of v10. |
| REG-08 | Process the local notification outbox twice, then resume and remove automation. | One webhook and one Sentry envelope contain the same reason. Resume clears the guard. |
| REG-09 | Disable the watched baseline. Repeat the same plan and then change the threshold. | A different baseline restarts observation, an identical plan preserves it, and a new rule resets the stage. |
| REG-10 | Let both one-hour samples expire. | Both counts fall to zero. The guard holds without stopping. |
| REG-11 | Make a newer same-platform release available, then disable it while another platform shares the runtime. | Only the compatible newer release prevents expansion. |
| REG-12 | Skip a full observation window and supply a new sample. Repeat reports, then submit a first failure for a successful device. | The timer restarts after the gap. Only the new failure confirms the sustained regression. |
| REG-13 | Change the audience, pause, report failures and resume. | Earlier outcomes never carry into the restarted stage. |
| REG-14 | Report a crash under the independent deployment policy during a hold. | The deployment policy can still stop offers and clear the relative guard state. |

## Flag lifecycle and experiments

Run `node --test tests/lifecycle.mjs` after building the SDK and server. See [Flags and experiments](../../site/src/content/docs/docs/flags.md).

| ID | Steps | Expected result |
| --- | --- | --- |
| FLAG-01 | Create a flag with owner and deadline via scoped CI. Race two edits and try restricted roles. | The list shows a due date. Only one revision wins. Invalid or unauthorized changes fail. |
| FLAG-02 | Submit invalid calendar dates, owner metadata, invalid cohorts and goal rules. | The API rejects invalid settings before writing. |
| FLAG-03 | Resolve outside the audience. Send missing, mismatched and out-of-order experiment reports. | Only a valid exposure and matching conversion count. |
| FLAG-04 | Read a signed flag on both arms. Repeat reports, test opt-out and convert 3 of 5 versus 1 of 5. | The aggregate hides conversions below threshold and then reports 60%, 20% and +40 percentage points without raw IDs. |
| FLAG-05 | Archive, restore, expire and update with a legacy payload. | Fallback applies at the deadline. Omitted metadata survives. |
| FLAG-06 | Age the setting by 31 days and then record a read. | Stale filtering and last exposure reflect the new activity. |
| FLAG-07 | Age and prune samples, change rollout, delete and recreate the setting. | Old samples disappear and delayed events cannot affect a new run. |
| FLAG-08 | Submit an edit and removal of the same revision concurrently. | One returns 200 and the other 409. A successful removal cannot be silently undone. |

## Deployment and CLI credentials

Run `node --test tests/production.mjs`. No real credentials or external services are required.

| ID | Steps | Expected result |
| --- | --- | --- |
| PROD-01 | Check a complete strict profile from environment and a private file with a mounted key. Try missing, duplicate and unreadable key sources. | Correct inputs pass. Bad inputs exit 1. File mode ignores process overrides. |
| PROD-02 | Test shared backup and storage keys in hex and base64, unsafe bind, incomplete CI and integration settings. | Invalid settings block deployment without disclosing secrets. |
| PROD-03 | Check malformed, HTTP and credential-bearing device URLs. | Startup validation and the offline checker reject them. |
| PROD-04 | Use an isolated CLI home. Save credentials, then supply one environment override or an unsafe URL. | The token file is mode 0600. Invalid inputs never replace it. A partial override fails before sending credentials. |
| PROD-05 | Check SQLite paths, managed PostgreSQL URLs and the bundled overlay with `--bundled-postgres`. | SQLite stays under /data. Managed PostgreSQL requires a host, database and public schema. Bundled mode overrides SQLite and checks the database password. |
| PROD-06 | Reuse a storage key in hex and base64 or use an encoded signing PEM as an access token. Repeat with a mounted PEM. | Duplicate secrets fail without disclosing values. A valid file prompts a mount check. |
| PROD-07 | Check Grafana credentials, automation timing, Reach, backup retention and interval limits, and S3 options. | Valid boundaries pass and incompatible runtime settings fail before deployment. |
| PROD-08 | Supply incomplete HTTPS schemes to the server validator and an isolated CLI login. | Both reject the malformed URLs and no login file is written. |
| PROD-09 | Supply a token on stdin. Repeat with empty input, extra lines and two competing sources. | The login stays private. Invalid input fails without replacing the saved token. |
| PROD-10 | Check `--restricted` without a service identity, with root, a zero group, a named account, incomplete IDs and an out-of-range UID. | Each preflight exits with a nonzero status. Private configuration values stay out of the report. |
| PROD-11 | Use a numeric non-root UID and GID. Try an empty size, 128m and 2g, followed by invalid sizes and additional mount options. | Valid sizes pass with a reminder to verify effective mounts. Invalid forms fail. |

## Dependency policy

Run `node --test tests/dependencies.mjs` before installation. It uses synthetic manifests in a temporary directory.

| ID | Steps | Expected result |
| --- | --- | --- |
| DEP-01 | Check a pinned package. Remove the integrity field, switch registry, add an unreviewed install script and then loosen a direct dependency version. | The pinned fixture passes. Each independent policy violation fails locally without a registry request. |
| DEP-02 | Replace a temporary copy of the Android wrapper JAR. | The offline policy rejects the changed binary. |
| DEP-03 | Replace the wrapper properties, including the distribution URL and checksum. | The offline policy rejects the change before any build. |
| DEP-04 | Change a Gradle launcher, then restore all approved files. | The edited script fails. Original files pass without network access. |
| DEP-05 | Add an unreviewed install script to the isolated Docs MCP lockfile, then restore it. | The offline policy rejects the new lifecycle hook and accepts the original fixture. |
| DEP-06 | Change the sample’s local SDK path, version, link type, install hook or dependency list independently. | Only a physical copy of the exact SDK in this checkout passes. Its registry dependencies still require verified origins and digests. |

## React Native sample

After `npm run verify`, run `npm run test:example` with the npm cache populated by the installs above. The test packs the CLI and SDK, starts a strict server on loopback and builds real Metro bundles. It models native storage and restarts. See [the device checks](field-checks.md#react-native-timer) for native builds.

| ID | Reproduce | Expected |
| --- | --- | --- |
| SAMPLE-01 | Initialize iOS and Android in a temporary copy. Check both profiles with doctor. Publish, approve and stage a timer bundle for each platform. | The embedded preset stays at 25 minutes. Each platform has its own runtime, release key, app, deployment key and source tree. An iOS release leaves Android current. |
| SAMPLE-02 | Stage and launch 15 and 45 minute bundles on iOS, then sign and approve a rollback to the first hash. Check the pending state, confirmed sequence and reports. | v3 restores the first bundle hash, retains a floor of 3 and reports success. Android starts independently at v1. |

## Licensing

Run `node --test tests/licenses.mjs` from the repository root.

| ID | Steps | Expected result |
| --- | --- | --- |
| LIC-01 | Compare project notices, npm manifests, lockfiles and the iOS podspec. | The server and tools for hosting it declare FSL-1.1-ALv2. The CLI, SDK and example contain matching MIT notices. CocoaPods points to the SDK license. |

## Single-bundle composition

This optional experiment uses the current server with signed whole-bundle delivery. Run it from a source checkout with Node 24 after installing the workspace and SDK dependencies. It builds a separate two-screen fixture in a temporary directory, using the React Native tooling pinned in `example/`. It generates test keys and uses a loopback server and temporary SQLite database.

```sh
npm ci --prefix example --ignore-scripts
npm run build
npm run sdk:build
node concepts/modules/check-composition.mjs
```

On 2026-12-17 all five cases passed with React Native 0.87.1 and Metro 0.87.4 on macOS. Five signed releases per combination of iOS or Android and JavaScript or Hermes produced 20 staged packages. The JS SDK used an in-memory store and simulated native restarts. The check covers composition during the build. Team permissions, independent module delivery, native startup and UI behavior are outside this run.

| ID | Scenario | Expected result |
| --- | --- | --- |
| MOD-01 | Start with one ordinary bundle. Keep the same app, deployment key and runtime. Rebuild with Training 2.5.0 and Progress 1.0.0, adding a small JSON file with their versions. | The same client stages both packages. Every file matches the build output. The JSON file is ordinary signed package content. |
| MOD-02 | Advance Progress to 1.1.0. Then rebuild with Training 2.4.0 and the updated Progress screen. | Source markers and staged version data match both combinations. The older training screen returns without losing the newer progress screen. |
| MOD-03 | Sign the initial package again with a higher sequence and omit the extra JSON file. | The original content hash returns. The new sequence is accepted and a later check offers no duplicate. |
| MOD-04 | For each release, sync before approval and then approve its revision with a different identity. | Unapproved updates stay unavailable. The signed client stages the reviewed release. Fetched and reused bytes add up to the exact input size. |
| MOD-05 | Check each signed offer against an already used sequence and another runtime. For packages with a version file, change its hash in a local copy of the manifest. | The SDK rejects replay, the wrong runtime and the changed manifest. |

The first screen change reused 808,571 of 868,094 bytes on iOS JS and 814,865 of 873,631 on Android JS. The corresponding Hermes builds reused 55,813 of 1,239,275 and 146,011 of 1,245,271 bytes. These are uncompressed package bytes for a small synthetic app with a warm cache. Measure representative releases before estimating transfer savings. See [module ownership](../../site/src/content/docs/docs/modules.md).

## Split module delivery

Run `npm run build && npm run sdk:build && node --test tests/modules.mjs` after installing the workspace and SDK. The fixture uses a temporary SQLite database, real signatures and local HTTP. The test only executes deterministic synthetic functions in Node. See the field checks for native startup coverage.

| ID | Scenario | Expected result |
| --- | --- | --- |
| SPLIT-01 | Restrict keys to Wallet, Prod and a single team. List apps and request another app, Stage, audit, access keys and whole-app publication. | The list contains only Wallet / Prod. Each prohibited request returns 403. |
| SPLIT-02 | Register two team keys. Publish as the wrong team, register a valid version and try replacing that version. | Wrong owner gets 403, the original succeeds and replacement returns 409. |
| SPLIT-03 | Edit a module hash in a reviewed lock. Submit the intact lock. | The signing job rejects the altered input. The reviewed package waits for approval. |
| SPLIT-04 | Try final approval without owners, wrong-team and stale approvals, then obtain all required reviews. | The first three attempts fail. A separate final reviewer may approve. Team credentials cannot issue final approval. |
| SPLIT-05 | Resolve with no contract, an incompatible contract and a compatible client. Load two modules and request an absent optional section. | Only a matching client stages the split package. The dependency resolves and a missing section uses its built-in implementation. |
| SPLIT-06 | Upload a raw release, resubmit a stale base and select an incompatible dependency. | All three fail before they can change the active combination. |
| SPLIT-07 | Change Training alone and request the next package from a warm cache. | Only its team needs owner approval. The synthetic host bytes are reused and the updated function runs. |
| SPLIT-08 | Upgrade Progress. Select Training from the first approved release and publish again. | Progress keeps its latest version. The combined result reflects the restored Training only. |
| SPLIT-09 | Export more than seven audit events in seven-row pages. | IDs are unique, all pages are traversed and exported fields omit the access key. |
| SPLIT-10 | Reuse a team key for app signing and fetch the other team's source using team credentials. | Key reuse and cross-team source access are rejected. |
| SPLIT-11 | Use the wrong optional SDK team pin, then change a file between verified download and assembly. | Neither attempt stages the package. |
| SPLIT-12 | Record startup loads and report one failure twice. Request the same screen again. | The host falls back locally, and emits one failure with no stack or error text. |
| SPLIT-13 | Post an event with an invented component version. Inspect four releases with two modules each. | The server rejects the mismatch and reports eight load rows with one affected installation. |
| SPLIT-14 | Run a signed dry run with three observed clients and three synthetic profiles. | Only one has the compatible host contract. Preview shows all required teams without reserving the label. |
| SPLIT-15 | Edit the graph in the preview sidecar. Try the team and operator credentials. | The team cannot preview app releases. The operator sees a signed inventory mismatch. |
| SPLIT-16 | Request a lock for an incompatible dependency or a stale baseline, then a valid one. | Planning checks the dependency graph without transferring module source. Stale state returns 409. |
| SPLIT-17 | Re-sign unchanged components with a higher sequence. | Renewal requires platform and independent release review. Module pins stay fixed. |

## Settings review

Run `node --test tests/settings-review.mjs` after building the server and SDK. The fixture uses scoped credentials and a client that verifies signed settings.

| ID | Scenario | Expected result |
| --- | --- | --- |
| GOVERN-01 | Enable review as CI and as admin. Omit the base revision. Submit a new flag at revision zero. | Only admin may change policy. Revision is required. The flag is absent from both listing and client before approval. |
| GOVERN-02 | Attempt self-approval, team approval, CI approval and viewer approval. Approve with an independent reviewer, then repeat. | Unauthorized decisions fail. The client sees the approved value. Replay returns 409. |
| GOVERN-03 | Submit two edits to one revision and approve one. | History includes the old and new values. The competing request becomes superseded. |
| GOVERN-04 | Attempt to change the value during emergency disable, then disable with only the revision. | Replacement and read-only access fail. The approved fallback takes effect on refresh. Older proposals cannot re-enable the feature. |
| GOVERN-05 | Restore a previous snapshot, reject deletion, approve a fresh deletion and restore again. | Restoration requires new approval. Rejected changes cannot be restored. Revisions continue across deletion. |
| GOVERN-06 | Approve a JSON config then disable it. | The client observes the approved object then its existing fallback. Audit paths omit values. |
| GOVERN-07 | Turn off opt-in review while a change is pending. Enforce review in server configuration. | The old request cannot be approved. Direct saves work only until the server locks the policy. |
| GOVERN-08 | Remove protection after a request was prepared for review. Try creating, restoring and deleting with the review precondition. | All three return 409. No change goes live automatically. |
| GOVERN-09 | Require review twice, submit a JSON proposal and run a signed loopback webhook. Fetch its ID with `setting-history --id` and an authenticated reader. | There is one policy activation. Both readers retrieve the exact pending change. Mixed ID and list filters fail. |
| GOVERN-10 | Open the change without credentials, with a different deployment scope and then under that other deployment. | The API returns 401, 403 and 404 respectively. |
| GOVERN-11 | Accept a change, reject another, disable the setting and remove opt-in review. Deliver events twice and verify HMAC signatures. | The votes refer to the correct proposals, the disable event resolves to its own history item and there is a single policy removal. |
| GOVERN-12 | Inspect the notification bodies and activity list after changing two distinct private test values. | The reference and setting key are visible. Neither the before and after documents nor the test values are present. |
| ROTATE-01 | Rotate the live configuration signer with one legacy, one overlapping and one new-only client. | Only trusted signatures update settings. The overlapping client stays online throughout the switch. |
| ROTATE-02 | Restore the prior signer, then try an unrelated signer. | The previous and overlapping profiles recover. All three profiles reject the unknown signer. |

## Audit export

Run `node --test tests/audit-export.mjs` with a built server.

| ID | Scenario | Expected result |
| --- | --- | --- |
| EXPORT-01 | Page over 1,103 equal-time records with a deliberately pending status midway. | Export stops before the unfinished event. A fresh export refuses to overwrite the file. |
| EXPORT-02 | Finalize the event and resume while 25 newer events arrive. | The original rows are complete and ordered, with one final status per ID and no access token. Resuming again adds nothing. |
| EXPORT-03 | Continue with the newest original ID as the lower bound. Try unknown and duplicate cursors. | All newer events arrive. Invalid cursors return 400. |

## Whole-bundle adoption and module builds

Run `node --test tests/module-adoption.mjs` after building the workspace and SDK.

| ID | Scenario | Expected result |
| --- | --- | --- |
| ADOPT-01 | Install a signed whole-app release. Attempt split registration, then adopt bundle mode. | The existing runtime rejects split mode. The bundle policy records the existing sequence and label without inventing a module inventory. |
| ADOPT-02 | Attempt to switch mode, upload an untracked bundle or change an unmanaged baseline. | The established policy blocks each change. |
| ADOPT-03 | Sign a source digest separately, upload its receipt, then compose with missing, different and matching inputs. | No source is sent in bundle mode. The signer requires matching local digests. |
| ADOPT-04 | Endorse the first module, change the rollout while pending and try editing policy. | The owner and platform are both required. A rollout edit clears endorsements. Policy changes wait for a decision. |
| ADOPT-05 | Offer malformed stages and then a valid 2, 10, 40, 100 plan. Advance the clock after each healthy stage. | Invalid sequences fail. The worker follows the approved plan. A whole-bundle client receives a regular entry point. |
| ADOPT-06 | Remove the module in a new reviewed release and ship the built-in screen. | Device key, runtime and history are preserved. The final inventory is empty. |
| ADOPT-07 | Adopt while an ordinary rollout edit is pending, then after independent approval at 5%, then after approval at 100%. | Both ambiguous baselines are blocked. The complete rollout can be adopted. |
| BUNDLER-01 | Build a typed two-file screen twice and invoke the synthetic result with host-provided React peers. | Identical output hashes, static import list and expected render result. |
| BUNDLER-02 | Try overwriting output, unknown and dynamic imports, a missing input and a syntax error. Declare a custom peer explicitly. | Invalid builds fail and the declared peer is accepted. |

## Replicated storage and offline maintenance

Run `node --test tests/storage.mjs tests/production.mjs` after building the server and SDK. All data and credentials are temporary.

| ID | Scenario | Expected result |
| --- | --- | --- |
| STORE-01 | Push a signed release to two local stores. Swap the primary chunk with the sealed archive. | Both writes are encrypted. The primary fails authentication. The client stages from the replica. |
| STORE-02 | Corrupt both copies of a block. Run check, repair and prune. | No client activation. Both copies are reported. No repair or deletion occurs. |
| STORE-03 | Restore the correct secondary and later remove a secondary archive. | Offline repair works in both directions. The newly sealed copies pass digest checks. |
| STORE-04 | Block writes to the secondary store and submit a new release. | No new release or partial archive. Metrics report failover, unavailability and replication failure without the admin token. |
| STORE-05 | Plan deletion against an empty database, then against two releases, a recent object and two abandoned objects. | Empty database is refused. Only abandoned objects older than one day in both stores appear in the plan. |
| STORE-06 | Change one candidate timestamp between plan and application. Replan and apply. | Stale plan is refused. A reviewed plan removes both copies and the unused chunk row. All releases and unrelated files survive. |
| STORE-07 | Configure two S3 targets. Try equal buckets, missing region, invalid URL, path, timeout and conflicting local settings. | Only the valid profile passes preflight. |
| STORE-08 | Remove the block references from a stored manifest but leave the valid archive in place. | Verification and cleanup detect the inconsistent index. The original block survives. |
| STORE-09 | Add an old UUID-named file with data authenticated for another object. | The plan identifies the unverified object as skipped and never deletes it. |
| STORE-10 | Replace both copies of a candidate and restore the original size and timestamp. | The reviewed fingerprint does not authorize removal of changed content. |

## Modules in Console

Run `npm run test:browser` after the builds. The module flow uses the real API, ephemeral team and release keys, and Chrome.

| ID | Scenario | Expected result |
| --- | --- | --- |
| CONSOLE-01 | Register a new split runtime with a public policy file. Download the policy and use Enter and Escape on the editor. | Teams match the imported file. Focus returns to the editor button. |
| CONSOLE-02 | Sign in as a team operator. Try altered module bytes then upload the intact signed file. | Other teams’ actions, workspace audit and policy editing are hidden. The browser rejects altered input. |
| CONSOLE-03 | Choose incompatible versions and then correct Training. Download the lock. | The dependency error names both modules. The lock includes the selected versions and digests. |
| CONSOLE-04 | Sign the exported lock with the CLI. Select the ZIP and sidecar, preview and upload. | Preview lists owner approvals. A pending release appears. |
| CONSOLE-05 | Open final review early. Approve with the Training owner then the other teams. Submit final approval. | The owner and final actions are distinct. Final delivery waits for all required teams. |
| CONSOLE-06 | Report a load and a failure for the approved release. | Analytics lists the Training version and device counts. |
| CONSOLE-07 | Change Training in a second release. Select the Training version from the first release. | The exported lock targets the second base and restores only the selected module. |
| CONSOLE-08 | Inspect the version picker at 320, 390, 768, 945 and 1360 px, then in Russian, German and dark mode with reduced motion. | No page overflow, script errors, private-key transfers or external requests. |
| CONSOLE-09 | Create a CI key restricted to one app, deployment and team. Try writing a flag. | Scope is required and saved exactly. The team credential gets 403 outside module publishing. |
| CONSOLE-10 | Enable setting review, submit a flag and open the history as its author. | No self-approval action and no visible device setting. |
| CONSOLE-11 | Use a separate approver to inspect the field diff and approve. | The first revision becomes visible. |
| CONSOLE-12 | Trigger emergency disable after checking the saved fallback. | Only the enabled state changes. |
| CONSOLE-13 | Request the snapshot preceding the emergency disable. Review at 320 px. | The flag stays disabled until independent approval, then returns at revision three. |
| CONSOLE-14 | Fetch older and newer audit pages, then download an export across more than 600 entries. | Full NDJSON export has unique IDs and no key material. |
| CONSOLE-15 | Edit a pending module release. Enter decreasing percentages, then the stages 2, 10, 40, 100. | Invalid stages block saving. Valid stages start at 2% and the release still needs review. |
| CONSOLE-16 | On a 390 px screen compare the proposed 1.1.0 → 1.0.0 rollback against v2. Check the release details and reject for Practice. | The deployment and label stay visible. The control requires confirmation. The release records the declining team. The approved base stays at sequence 2. |
| CONSOLE-17 | Copy the link to a pending release from final review, start a new browser session and sign in as the affected team at the link. | A 390 px window shows the exact release and revision. The owner can give one team vote. The dialog closes and the address returns to the deployment. |
| CONSOLE-18 | Sign in as a final reviewer using the link from before the team vote. | The stale revision shows a warning. No decision dialog opens. |
| CONSOLE-19 | Copy a flag proposal link on a page with a query string. Open it separately as a viewer and reviewer. | The copied address omits the query and includes the change ID. Both see the same diff. Only the reviewer can approve. |
| CONSOLE-20 | Follow the emergency fallback entry from Analytics on a 320 px viewport. Then try a missing ID. | The disabled snapshot opens without an approval action. A missing ID shows a warning without opening any other diff. |
| CONSOLE-21 | At 320 px inspect an enable-only restoration. Expand and collapse the unchanged fields before voting. | The difference, value and fallback remain visible. Expanding reveals the original owner. The action fits without scrolling in the compact test viewport. |

## Runtime isolation, competing builds and transfers

Run `node --test tests/module-lifecycle.mjs` after building the workspace and SDK.

| ID | Scenario | Expected result |
| --- | --- | --- |
| COEXIST-01 | On one deployment, publish an ordinary iOS update and enroll a second, split runtime. | Contract clients cannot receive ordinary updates. A client without a contract cannot receive a split set. Both versions use one deployment key. |
| COEXIST-02 | Register the release or config key as a team key. Then publish with an independent team key. | Reused keys fail and the correct signature is accepted. |
| COEXIST-03 | Build two signed packages from one lock. Upload concurrently. | Only one label and review slot are taken. The other submission reports a conflict or stale sequence. |
| COEXIST-04 | Report a load before approval, approve, then edit the rollout. | The initial report is rejected. New offers stop during review, and devices already running that code can still report. |
| COEXIST-05 | Reject the rollout edit. Request another update and submit another load. | Delivery stays paused. The last approved code remains the baseline and reports are accepted. |
| COEXIST-06 | Transfer module and host ownership. Try keeping the old key or publishing its old proof. | Old credentials cannot be reassigned. The new policy requires a new signature. |
| COEXIST-07 | Build under the new team. Withhold the prior owner's vote. Then approve with both owners, both platform teams and a final reviewer. | A missing vote blocks delivery. After approval, both runtime cohorts receive their intended releases. |
| COEXIST-08 | Reject a new candidate and present a stale policy. | The head stays unchanged. The stale plan fails. |
| COEXIST-09 | Rotate release and config signers and attempt to reuse retired keys for other purposes. | The service remembers the key assignments across restarts. |
| COEXIST-10 | Configure a module key list without split mode, with no keys or with an invalid entry. | The SDK rejects invalid settings before contacting the service. |
| OWNER-01 | Transfer the module and host. Compare the prior release label, owner and module version in the new candidate. Try rejecting a later module removal as an unaffected team and with a stale revision. | The earlier owners match the approved base. Neither invalid decision changes it. |
| OWNER-02 | Reject the removal as the affected owner. Try final approval and read the activity feed. | The revision closes. The decline and team are recorded, the pending slot clears, and the previous code is still available. |
| OWNER-03 | Compose and approve a corrected release after the owner rejection. | The next version starts at the last approved base and reaches the device with a new sequence. |
| OWNER-04 | Ask for a rollout edit of the approved release and reject the edit as the module owner. | The edited release stays paused. The prior approved bytes remain the base. New devices see the previous eligible version. |
| OWNER-05 | Send an unknown decision, an explicit null and a misspelled field to a pending owner review. | Each receives HTTP 400. A valid rejection still succeeds at the original revision. |
| OWNER-06 | Enable a temporary loopback webhook before the first rejection. Run the delivery worker twice and check each HMAC over the timestamp and exact body. | Two owner rejections and one owner approval identify the correct labels and team. All three event IDs are distinct. A second worker pass sends no duplicates. |

## Local module demo

Run `npm run demo:modules` for the non-interactive example, `npm run demo:console` for a temporary workspace, or `npm run test:browser` after the builds for the automated browser exercise.

| ID | Scenario | Expected result |
| --- | --- | --- |
| TRY-01 | Sign, preview and approve four releases in a new isolated workspace. Simulate a device launch each time. | Each pending offer stays hidden. The client verifies the selected set. Training returns to 1.0.0, Progress stays on 1.1.0. |
| TRY-02 | Start Console on loopback. Check the private role file, direct requests without authorization and requests from another origin. | Keys stay out of logs and static content. Unauthorized requests fail. |
| TRY-03 | Sign in as an operator, inspect module health and switch to a separate reviewer context. Approve a change to 25% of devices. | Analytics contains eight module and release combinations. The flag advances to revision two. |
| TRY-04 | Stop the temporary service. | The process exits cleanly and removes the workspace, credentials and package files. |

## Offline release signing

Run `node --test tests/module-offline.mjs` after the server and SDK builds.

| ID | Scenario | Expected result |
| --- | --- | --- |
| AIRGAP-01 | Download the reviewed selection as a viewer into a new directory. Repeat the download. | The lock binds the source and team proof hashes. The CLI writes private files and refuses to replace the directory. |
| AIRGAP-02 | Compare an online preview with a local dry run in a separate process with an empty home, no registry credentials, disabled fetch and blocked Node sockets. | The content hashes match. Neither command uploads a release. |
| AIRGAP-03 | Sign locally with the expected hash. Repeat into the same path or use a symlink for the sidecar. | Both files are created once. Existing files are preserved. No partial ZIP remains. |
| AIRGAP-04 | Change the source bytes, the proof or the trusted public key. | All three inputs fail verification before a package is written. |
| AIRGAP-05 | Replace a local artifact with a symlink or try to submit directly from the offline job. | The signer refuses both operations and leaves the release list empty. |
| AIRGAP-06 | Upload the signed pair in a separate job. Submit it again. | The first upload requires host, module and final reviews. The duplicate fails. |
| AIRGAP-07 | Change the host team or module owner without changing the team key. | The offline signer detects a policy digest mismatch. |
| AIRGAP-08 | Read the policy digest in the application proof and compare it with the server-side release record. | Both match the digest in the approved lock. |

## Native verification profiles

Run `node --test tests/module-profile.mjs` after the server build. This test uses a temporary Swift host fixture and real signing keys.

| ID | Scenario | Expected result |
| --- | --- | --- |
| PIN-01 | Preview initialization with a split policy, a previous team policy and two configuration keys. | The planned native and JSON edits leave the fixture unchanged. |
| PIN-02 | Request an incompatible host contract, another platform or a previous policy with a different owner. | Initialization fails before touching the files. |
| PIN-03 | Use a release key, either configuration key or a private PEM in the module policy. | All four inputs are rejected. |
| PIN-04 | Apply the reviewed policies twice. | The profile contains both team pins and both configuration keys. The second run makes no edits. |
| PIN-05 | Run strict diagnostics against the current and previous trusted policies, then change the contract or team key. | Both trusted policies pass. The unrelated key and contract fail. |
| PIN-06 | Remove split and configuration key overlap capabilities independently from the SDK manifest. | Diagnostics require a compatible SDK and a native rebuild. |
| PIN-07 | Export a team artifact. Try to forward it under the old policy, alter its source or pass malformed JSON. | All three fail locally. Input fragments stay out of the error. The original signed artifact is accepted with the current policy. |
| PIN-08 | Use a working profile for a dry run. Then try signing with an incorrect module pin, contract, delivery mode, runtime or release key. | The dry run passes. No output is written for any mismatch. |
| PIN-09 | Restore the correct profile and export a release. | The CLI produces a signed package and leaves the release list empty. |

## Resolving across release history

`node --test tests/history.mjs` uses 98 signed release records and checks each response signature. It isolates the resolver, without downloading the package body.

| ID | Scenario | Expected result |
| --- | --- | --- |
| OFFER-01 | Resolve on a new client, the current sequence, a later sequence, the current digest and a different delivery mode. | Only a fresh compatible client receives an offer. |
| OFFER-02 | Mark v2 mandatory for premium users and keep v98 optional. | Only premium users who have yet to install v2 inherit its mandatory status on v98. |
| OFFER-03 | Supply a known intermediate package digest without a sequence. | The search for skipped mandatory releases stops at the installed package. |
| OFFER-04 | Disable the mandatory release, put it into review or invalidate its signature. | None of those conditions force the newer release. |
| OFFER-05 | Limit the 48 newest releases to a different audience. | Eligible clients receive v98. The other cohort receives v50 with the correct mandatory flag. |
| OFFER-06 | Pause v50 and try a fresh device, a device on v50 and an incompatible binary. | A fresh compatible device receives v49. There is no downgrade or offer across the binary boundary. |
| OFFER-07 | Substitute an authentic proof from another sequence and change the stored hash of the next row. | The server skips both inconsistent releases and returns the newest valid one. |

## Run history

| Date | Scope | Result |
| --- | --- | --- |
| 2026-12-23 | Hermes kit on a clean macOS arm64 installation, Node 24.24.0, npm 11.21.3, local Chrome | Verified archive entries and both npm hashes. Five installs, online and offline dependency checks, SBOM, formatting, example tsc, lint, Jest 9, SDK 59, server 47, integration 103, test:example and test:init passed. Both demos, combined and standalone sites, docs checks, MCP 11, browser 6, 1,080 demo views and 36 dialogs passed. Repeated packaging with two file creation masks and installed both archives offline in a fresh consumer. Both npm publish checks were offline dry runs against a loopback address. |
| 2026-12-23 | Hermes comparison report, Chrome on macOS arm64 | The standalone page and the portable ZIP each passed 151 layout states, 21 accessibility checks and 23 local links. No external traffic. Raw checks recalculated both timing tables, median peak growth, network timings and response sizes. |
| 2026-12-23 | Hermes final Release fixtures, iOS 18.6 Simulator and Android 15 Emulator | Confirmed six more signed updates per platform, then 36/36 first deliveries of a catalog in a new runtime. Initial proxy overlap was detected and excluded. Compared 14 original patch artifacts against direct hdiff output and checked consistency of the timing summaries. See [field log](field-checks.md#hermes). |
| 2026-12-23 | Hermes release and recovery, Node 24.24.0 and local Chrome | HBC-09 initially reused a variable name in the test. The corrected receipt ordering check passed alone, then the full run passed SDK 59, server 47, integration 103, Jest 9, TypeScript, lint, formatting, test:example and test:init with both packaged platforms. The two documentation builds cover 201 canonical pages, 400 automated cases and 200 release checks. |
| 2026-12-23 | Hermes transport selection, Node 24.24.0 | Two new SDK cases failed before the fix. An inline patch already in the proof lost to a shorter block that would still need a GET. A failed embedded read lost a valid confirmed-file candidate. Focused SDK tests passed 10/10 after prioritizing remaining bytes and retaining the known good base. |
| 2026-12-23 | Hermes release, Node 24.24.0, npm 11.21.3, macOS arm64, local Chrome | Initial SDK 46, server 47, integration 101. Extended pass SDK 57, server 47, integration 103, example tsc, lint, Jest 9 and test:example. HBC-01–04 passed against a disposable API and packaged CLI. Installed both archives with scripts disabled, checked the executable Xcode helper and ran init previews on both platforms. No publication. |
| 2026-12-23 | Hermes follow-up on the same host | HBC-07 passed with a multipart field over 4 MiB and four verified downloads. HBC-08 initially found missing patch metadata on a same-key rollback. Preserving verified descriptors for this case and excluding them across keys fixed it. The focused set passed 10/10. Repeated the isolated restricted Docker checks after correcting a stale Console navigation step and increasing the management proxy limit. See [field log](field-checks.md#hermes). |
| 2026-12-23 | Hermes site, Console, MCP, Pages | Fixed two markers in the scenario catalog. Both builds passed HBC-05. 201 canonical pages, 399 automated cases, 11 MCP tests, six Chrome tests with axe and HBC-06, 1,080 demo views, 36 dialogs, 76 commands per language and 102 Pages URLs. Registry signature checks and audits passed for five npm trees. Generated five SBOMs. |
| 2026-12-23 | Hermes native delivery on iOS 18.6 Simulator and Android 15 Emulator | After replacing the slower first decoder, 12/12 file comparisons and 3,600 native host measurements passed. Two rounds of 60 shaped network transfers and 17 confirmed releases per platform. The initial instrumented iOS crash, fallback tests, Android shrinking and startup measurements are in the [field log](field-checks.md#hermes). |
| 2026-12-23 | Release timer, Android 15 emulator and iOS 18.6 Simulator | [Both platforms](field-checks.md) passed signed v1–v6 over local HTTP with an injected push hint. The Android A/B run covered 160 cold launches, 160 offers checked, no chunks or events. Median TotalTime changed from 504.5 to 507 ms over 128 measured starts. One initial screenshot comparison timed out on a browser image document. Reading the original simulator captures into an offline viewer worked. |
| 2026-12-23 | Recovery at 100,000 synthetic installations on macOS arm64 | SQLite and PostgreSQL 18.6 returned matching totals for 371,000 events. All filters, incompatible releases and pagination passed. Median of seven reads 907.23 and 316.93 ms respectively. Chrome verified 1,380 expanded recovery layouts across 46 widths, three languages, five outcomes and both themes. Offline evidence page verified at four widths with six images, keyboard controls, all 128 CSV samples and no external traffic. |
| 2026-12-23 | Clean recovery kit on Node 24.24.0, local Chrome | 1,392 files. Fresh installs, audits, registry signatures, five SBOMs, format, verify, example, test:example, test:init, CLI demos, both docs builds, MCP, browsers, repacking under two umasks, archived bundle recovery help and package imports passed. Both npm publish dry runs used offline mode against a disabled loopback endpoint. No publication. |
| 2026-12-23 | Recovery validation after review, local Chrome, macOS arm64, Node 24.24.0 | Format, SDK 46, server 47, integration 101, example 9, test:example, test:init, SHA-256, 201 pages, 391 cases, MCP 11, six Chrome tests with axe, 1,080 demo views, 36 dialogs and 102 Pages URLs passed. site:dev made no API requests. A fresh MCP probe first treated SSE as JSON, then read 9 localized sections and bundle help successfully. Offline demo first expected v2→v3 despite different runtimes. Corrected the example, checked v1→v2, no v2→v3, 42 guide layouts, keyboard and zero external requests. |
| 2026-12-23 | Local native journal adapters and SDK mock overhead | Foundation checks with a stub React bridge on iOS and JVM checks with a test AtomicFile on Android passed. Android RN 0.87.1 AAR verified with SHA-256 and SHA-512. Two JS comparisons of 80,000 empty and 16,000 fast mock launches per version kept all request and store counts unchanged. See METRICS.md. |
| 2026-12-23 | Recovery review with local SDK stores and mock notification sinks | Reproduced cross-profile carryover, reordered offline attempts and a stale HTTP 400 blocking confirmations. After fixing them, SDK 46/46 including ordered replay. REC-06 initially lacked the subscription choice. Scoped alert E2E passed after opt-in was added, with no external sends. |
| 2026-12-23 | Recovery, full local rerun after OTA-16 | Format, SDK 43/43, server 47/47, integration 101/101, sample tsc, lint, Jest 9 and test:example passed. Release packaging and digests, test:init with LOCAL-13 on both Metro profiles, 390 cases, 11 MCP and six live browser scenarios with axe passed. Static demo at 1,080 combinations and 36 dialogs, 76 commands per locale, 102 Pages URLs. Five dependency trees with verified registry signatures, zero audit findings and SBOMs. |
| 2026-12-23 | Recovery full test pass, local Node 24 and Chrome | Format, 42 SDK, 47 server tests, both docs builds, 201 pages, 389 cases and MCP 11/11 passed. Integration 100/101. OTA-16 detected a diagnostic write on an untrusted hint. Moved all persistence behind authentication. Original OTA-16, REC-01–05 and the 43-test SDK pass including a delayed signature rejection now pass. |
| 2026-12-23 | Recovery development on macOS arm64, Node 24.24.0, local API and Chrome | Baseline 34 SDK, 47 server and 100 integration tests passed. Four new tests failed on the original SDK. Kept cancellation silent and reran 38 then 42 SDK tests. REC-01–05 initially exposed an earlier binary masking the confirmed label. Corrected that output, the fixture's sequence and legacy rejection count. Signed SDK, CLI-42 and API then passed. UI-34 passed with axe and real local reports. Static demo checks at 320, 390 and 1250 px verified the keyboard and no requests after fixing filter focus. |
| 2026-12-23 | Recovery query development, local SQLite and PostgreSQL 18.6 | The first Postgres harness mixed Prisma clients. Built the server for PostgreSQL separately. Stopped the original nested query after 20 s for 1,000 installations and replaced it with a single event scan. At 10,000 synthetic installations (37,100 events), all result checks passed. Median of seven requests with four filters was 84.8 ms on SQLite and 33.54 ms on PostgreSQL. Maximum JSON response 8,226 bytes in this dataset. Local fixtures only. |
| 2026-12-23 | Packaged CLI and local API, two fresh npm installs after review | Compared two signed 5% releases with 42 synthetic device events. Missing, low sample and regression paths passed, including repeated events, 19/20, 20/20 and reverse order. Then 13 releases on each platform, 36 comparisons, 6 missing baselines and three periods. The read-only checks preserved all revisions. Two interactive sign-offs, six live sections, flag edit, local port isolation, shutdown and undo passed for both installations. |
| 2026-12-23 | Final local Chrome layout and side-by-side checks on macOS arm64 | Replayed 4,692 screen variants and 1,104 dialogs with no horizontal overflow. Compared both packaged versions on 18 empty profiles each, plus 63 original and current form views. The full-page capture of an old fixed-height panel repeated pixels, so the baseline was captured again at the actual content height. All measurements used the original viewport. Both archives passed SHA-256, installation and the platform checks. |
| 2026-12-23 | Local review files only, Chrome with axe | The first static check mistook the seeded audit path for a client. Verified the sample source, no fetch client and no network traffic. Updated the file test to use the actual localized document title. Local demo passed 1,020 screen and 36 dialog combinations, keyboard flows, promotion, flags, module approval, rollback and reset. The visual comparison passed 108 combinations. The guide passed 36 article views and 39 local links. After adding archive links, the ambiguous test selector for the guide was narrowed to its destination and the checks were rerun successfully. |
| 2026-12-23 | Clean product-loop kit after site dependency fixes on Node 24.24.0, macOS arm64 | Verified 1,378 entries and ran the kit from a fresh extraction. Zero npm audit findings across five trees, registry signatures checked, five SBOMs produced. Prettier, example checks and 9 tests, 34 SDK, 47 server, 100 integration, example and local init, both terminal demos, two docs builds, 11 MCP and six live browser tests passed. Repacked with both umasks, checked imports and both offline publish dry runs against a disabled loopback endpoint. No publication. |
| 2026-12-23 | Site rebuild, Docs MCP and local Pages after updating the selector dependencies | Replayed 51 SVGs with single and multiple passes and 1,385 selectors. Matching output. All 376 combined files matched, one standalone Pagefind JSON differed in field order only. DOC-22, 201 pages, 382 case references, MCP 11/11, live Chrome 6/6 with axe, demo 1,020 screen and 36 dialog combinations, 102 Pages URLs passed. Fresh MCP served two help topics and six translated guides. Dev demo made no external or API requests in 18 section visits. Repeated the six-tab comparison in English and Russian at two widths with 48 captures and no new page overflow. |
| 2026-12-23 | Full local app and site pass with bundle comparison, followed by kit verification | Prettier, 34 SDK, 47 server, 100 integration tests, example, Metro v1 and v2 on both platforms, checksums, both builds, 201 pages, 381 case references, MCP, all six live Chrome tests, demo and Pages passed. Corrected the old kit assertion for module help. All 1,378 kit entries verified. Fresh audit then found two affected dependency chains in site, stopping the clean install before its test phase. |
| 2026-12-23 | Bundle comparison development, local API, Node 24.24.0 | The baseline probe was restarted asynchronously to keep the temporary API responsive. Legacy comparison printed 47 lines with and without data. CLI-40 and CLI-41 failed before implementation, then passed. Both 40-test CLI and comparison subsets passed after separating the fixtures and commands. The packaged CLI passed LOCAL-12 for both platforms. |
| 2026-12-23 | Two more installations of the candidate in disposable homes | Two platforms and three languages at 1360, 390 and 320 px produced 18/18 correct initial commands. The expanded run checked 2,256 combinations of platform, language, theme, width and mode. No overflow or overlapping controls. Both runs also checked the CLI prompt, conflict, scoped Console assets and saved flag. |
| 2026-12-23 | First release candidate, local macOS arm64, Node 24.24.0, Chrome | 34 SDK, 47 server and 98 integrated tests passed. Example, release packaging, SHA-256, full install with CLI command copy and both Metro previews, docs builds, 201 pages, 378 test references, 11 MCP tests, six live browser tests with axe, localized demo and 102 local Pages URLs passed. No CLI example mismatch in the first full browser run. |
| 2026-12-23 | First release development, temporary app, Chrome and Node 24.24.0 | CLI-39 rejected the missing app option before implementation and passed with the new guard. The live release flow with axe, packaged CLI with initial examples, two-process edit check and the revised packaged LOCAL-11 copy, preview and init passed. |
| 2026-12-23 | Two more offline installations of the archive on macOS arm64 | Verified two concurrent CLI processes in an interactive terminal. In a separate app with 13 releases per platform, the oldest match was found at limit 1. Eight previews, eight edits and eight repeat requests preserved the release hashes and isolated histories. Stopped the local services and undid both connections. |
| 2026-12-23 | CLI release controls with the temporary API and packaged Console | Prettier, 34 SDK, 47 server and 97 integration tests, the example, both tarball digests, packaged init, 11 MCP and six live browser tests passed. Browser copy assertions first detected a third command on the landing page. Placed history search before preview. Rechecked both site builds, all 201 pages, 374 case references, MCP, browser with axe, three locales, isolated demo and 102 local Pages URLs successfully. |
| 2026-12-23 | CLI preview and revision guards on a temporary API, followed by packaged init on both platforms | CLI-36 and CLI-37 reproduced missing commands before implementation. Six focused tests passed after adding CLI-38. The CLI tarball served both Metro releases, rejected stale Console links and passed the pause and resume check for each SDK client. |
| 2026-12-23 | Product Loop editors, macOS arm64, Node 24.24.0, local Chrome | Formatting, Console, both documentation builds, 201 pages, 370 test references, 11 MCP tests, all six live browser tests with axe, 1,020 screen and 36 dialog combinations, Pages and 102 local URLs passed. An expanded run covered 1,104 dialogs without horizontal overflow. All 828 editor views fit vertically at 840 px height. See METRICS.md for remaining review scroll. Package checksums passed. |
| 2026-12-23 | Product Loop responsive screens and editor development on local Chrome | 4,692/4,692 screen, width, locale and theme combinations passed. During dialog development, corrected a duplicate test variable and changed the boolean field locator to its accessible role. The focused live scenarios, all six Console tests with axe and 36 localized dialog combinations passed on the revised build. The release reviewer compared the package hash and the ZIP digest independently. |
| 2026-12-23 | Product Loop Console sections, local macOS arm64, Node 24.24.0, Chrome | After splitting scripts, both six-test API passes succeeded with optional axe. UI-28 recovered from interrupted analytics. The full browser pass, 1,020 demo combinations, 11 MCP tests, both builds, the Pages prefix and 102 local URLs passed. Packaged init served signed Metro bundles on both platforms. Verified all 1,350 source kit checksums and exclusion of local Product Loop state. |
| 2026-12-22 | Product Loop Console, local macOS arm64, Node 24, Chrome | Updated selectors for the two history views and corrected a demo runtime fixture expectation. An early matrix found 408 narrow layout failures and eight English accessible-name failures in 1,020 cases. Removed the clipped banner and split the row title from its description. Repeat and automated matrices passed, as did six live API browser tests, the isolated demo, both documentation builds, 11 MCP tests and local Pages. Review flagged the initial bundle size and keyboard focus for follow-up. |
| 2026-12-22 | Product Loop local CLI on macOS arm64, Node 24.24.0, Chrome | A clean baseline and the moved source and test trees both passed 34 SDK, 47 server, 91 integration and six Console tests. Sample rollback passed on the baseline. The new CLI and its revised preview each passed 34 SDK, 47 server, 94 integration, sample rollback, packaging and local init. Both site builds, 11 MCP tests, six Console tests, the isolated demo, three languages and 102 local Pages URLs passed with the new commands. Sample tsc, lint, nine unit tests, both CLI demos and the kit passed on the revised build. No publish. |
| 2026-12-22 | [Kivri 0.1.3 live Pages](https://github.com/madreir/kivri/actions/runs/51072178382), macOS arm64, Node 24, Chrome | Passed all 102 public canonical URLs, language alternates, search, isolated Console demo, npm links and 0.1.3 installation examples in English, Russian and German. |
| 2026-12-22 | [v0.1.3 attempt 2](https://github.com/madreir/kivri/actions/runs/51063903592/attempts/2), Ubuntu and macOS arm64, Node 24 | GitHub Actions published both packages after adding madreir/kivri to each npm publisher list. Verified version, links, signatures, provenance and exact archive contents. SDK downloads returned 404 for about five minutes after the metadata appeared. Clean npm install, SDK import and global CLI passed. Tested the new download check against both public archives and simulated delays, changed bytes, unexpected URLs and timeout. |
| 2026-12-22 | [v0.1.3 attempt 1](https://github.com/madreir/kivri/actions/runs/51063903592/attempts/1), Ubuntu and macOS arm64, Node 24 | Verify and GitHub Release passed. Anonymous downloads matched the local archives and checksums. CLI and SDK installed offline. The npm step failed with ENEEDAUTH before either package was published. Both npm publisher configurations still listed the previous owner. |
| 2026-12-22 | Kivri 0.1.3 release candidate, Node 24.24.0, macOS arm64, Chrome | Passed 34 SDK, 47 server, 91 integration and 9 sample tests, both CLI demos, sample rollback, packaged init, offline installation, npm dry runs and release workflow checks with stubbed external calls. Both docs builds, 11 MCP tests, six Console tests, three locales, isolated demo and 102 local Pages URLs passed. |
| 2026-12-22 | [Verify](https://github.com/madreir/kivri/actions/runs/51059499734) and [Pages](https://github.com/madreir/kivri/actions/runs/51059499675) on Ubuntu, live site on macOS arm64 with Node 24 and Chrome | Both workflows passed. DOC-21 passed against the deployed site, including search in three languages and the isolated demo. All 102 sitemap URLs returned 200 with matching canonical URLs, language and alternate links. All 14 distinct Pages links from the README and release descriptions passed, including their anchors. |
| 2026-12-22 | GitHub owner rename, macOS arm64, Node 24.24.0, Chrome | Passed 34 SDK, 47 server, 91 integration and 9 sample tests, both CLI demos, sample rollback, packaged init, both docs builds, 11 MCP tests, six Console tests and 102 local Pages URLs. Checked all three locales and the isolated demo. With external calls stubbed, release checks accepted the new repository path, rejected the old path on a tag and passed retry and conflict cases. No npm publish. |
| 2026-12-22 | [v0.1.2 release](https://github.com/madreir/kivri/actions/runs/50949635066), Ubuntu, macOS arm64, Node 24, Chrome | A tag push triggered the full workflow. Verify, GitHub Release, npm OIDC and Pages passed. Both latest tags reached 0.1.2. Anonymous downloads matched GitHub byte for byte and the local SHA256SUMS. Both provenance statements identified the release workflow, tag and commit 128b66b. Clean project and isolated global CLI installs passed with six verified registry signatures, four attestations and no known vulnerabilities in the consumer project. Verified 102 live Pages URLs and the demo. |
| 2026-12-22 | Kivri 0.1.2 release candidate, Node 24, macOS arm64, Chrome | Passed 34 SDK, 47 server, 91 integration and 9 sample tests, both demos, sample rollback, packaged init, offline install, dry runs, both docs builds, MCP, Console and Pages. Tested the workflow shell steps with real archives and simulated GitHub and npm endpoints. Confirmed first publish, safe retry, skip, corrupt archives, tag mismatch, conflicting content, stale version and registry outage. No physical devices. |
| 2026-12-22 | Public npm release 0.1.1, macOS arm64, Node 24.24.0, npm 10.9.7 and Chrome | After transient 404s both latest tags resolved to 0.1.1. Each anonymous download matched the npm integrity value and GitHub archive. Installed both packages in a new project with an empty home and cache. Checked the SDK export, React entry path, embedded SDK, CLI help and version, and a separate global install in a temporary prefix. Six registry signatures verified and npm audit found no known vulnerabilities in the consumer project. The three locales passed both docs builds, MCP, Console and Pages checks with the new npm links and commands. |
| 2026-12-22 | [GitHub Release v0.1.1](https://github.com/madreir/kivri/actions/runs/50942466632) and [Pages](https://github.com/madreir/kivri/actions/runs/50942466455), Ubuntu, macOS arm64, Node 24, Chrome | Both downloads matched GitHub, SHA256SUMS and the local build. Installed offline in an empty project, checked CLI 0.1.1, SDK import and the embedded SDK archive. `npm run test:pages -- --live` passed under /kivri/ with 102 canonical URLs, search, language changes and isolated demo flows. All six corrected links in the v0.1.0 release notes resolved. The former /rovi/ Pages URL returned 404. |
| 2026-12-22 | Kivri 0.1.1, macOS arm64, Node 24.24.0 and Chrome | Passed 34 SDK, 47 server, 91 integration and 9 sample tests, both terminal demos, sample rollback and LOCAL-01–05. The old SDK blocked a duplicate native install, and both generations of CLI files were excluded from release input. Fresh offline installation, SDK import, CLI version, checksums and dry runs passed for both scoped packages. Both docs builds, MCP, Console and Pages passed twice. The Russian actor label at 320 px was clipped initially. After adjusting spacing, keyboard focus and the Kivri wordmark were visible in all three locales at 320, 390 and 1360 px. No physical devices. |
| 2026-12-22 | [v0.1.0 on GitHub Actions](https://github.com/madreir/kivri/actions/runs/50938344022), Ubuntu and macOS arm64, Node 24 | Verify and release passed. Downloaded the two public archives and SHA256SUMS. The checksum URL briefly returned 404 during publication and then worked without a query string. Both digests matched GitHub and the clean build. All six release links worked. Offline installation in a new directory passed, the CLI reported 0.1.0 and the SDK exported createClient. The SDK inside the CLI was byte-identical to the podspec download. |
| 2026-12-22 | GitHub release candidate, macOS arm64, Node 24.24.0, Chrome | A clean checkout passed 34 SDK, 47 server, 91 integration and 9 sample tests, both CLI demos, the Metro sample, LOCAL-04–05, archive checksums and offline npm publish dry runs. Both Astro builds, 11 MCP tests, six Console tests, DOC-21 and UI-19–22 passed before and after the download links were added. Simulated native launches only. |
| 2026-12-21 | LOCAL-04–05, Node 24, Debian arm64 with Chromium and macOS with Chrome | After the third failure on Ubuntu, blocking the test process for 8.5 s after a push reproduced UND_ERR_SOCKET in Debian. Delaying each npx push by 8.5 s in a temporary wrapper failed with synchronous commands and passed with asynchronous commands on the same host. The unmodified macOS environment also passed. |
| 2026-12-21 | Ubuntu Actions and a disposable Debian arm64 container, Node 24.24.0, npm 11.21.3 | The packaged init step failed twice on Ubuntu after successful Pages deployments. On Debian a run before auditing missed cached dependency metadata. After the five installs and audit, test:example and test:init passed with Chromium. A deliberately empty cache reproduced ENOTCACHED and confirmed the reporter identified only the fixture location and error category. |
| 2026-12-21 | [GitHub Pages](https://github.com/madreir/kivri/actions/runs/50856990465), main a07058f, Chrome | After the local and Actions builds passed, ran `npm run test:pages -- --live`. Language navigation, search results and Console UI-19–22 passed on the published project site. The initial local release checks also passed both terminal demos, both Astro builds, 11 MCP tests, six live Console tests, packaged CLI init and SHA256SUMS verification. |
| 2026-12-21 | Project Pages build and source-only checkout on macOS, Node 24, Chrome | DOC-21 and UI-19–22 passed on loopback under /rovi/ with all three languages, 102 canonical URLs, search, reviewer switches, promotion, rollback and module approvals. Fixed a duplicated case ID caught by the catalog check. Clean installation in five directories, audit, SBOM, sample lint, types and nine tests, 34 SDK, 47 server and 91 integration tests and the Metro sample passed. |
| 2026-12-21 | Rovi 0.1.0, Node 24.24.0, macOS arm64, Chrome | A local install message initially broke LOCAL-07. With the message corrected, verify passed 34 SDK, 47 server and 91 integration tests. The sample passed its nine tests, lint, type checks and Metro rollback. Packaged init connected a temporary React Native app. Both Astro builds, 11 MCP tests, six live Console tests and UI-19–22 passed. Repeated the browser suite with a width check for Production. Simulated actions caused no API requests. |
| 2026-12-20 | Clean installation after adding notification rule tests | The delivered zip passed the full kit script. Verified 1,279 files plus CONTENTS.sha256, 351 catalog IDs and 197 field checks. Both npm archives were byte-identical after rebuilding with each umask. Rechecked the extracted offline talk in Chrome with timer, synchronized windows and 130 slide and width combinations. The presentation archive is separate from the install kit. |
| 2026-12-20 | Local arm64 Nginx, Prometheus and Grafana | The edge check, config check and synthetic tests for seven rules passed. The added cases cover backlog time, failed delivery, labels and clearing. A trial network with Docker's internal flag exposed no host ports. Retested with the shipped loopback bindings. All dashboard queries passed, and the availability alert fired and cleared. See RECHECK-09 and RECHECK-10 in [field checks](field-checks.md#review-of-010-on-2026-12-20). |
| 2026-12-20 | Full CLI after packaging, two fresh native Release builds and working copy | See RECHECK-08 in [field checks](field-checks.md#review-of-010-on-2026-12-20). Both targets reported v1 and v2, reopened offline and survived console restart. Undo preserved App.tsx. The workspace passed formatting, both documentation checks, 11 MCP tests and Chrome checks. Nine pages on the existing local preview matched the rebuilt files. Reinstalling the SDK in the test example passed tsc, lint and nine tests. |
| 2026-12-20 | Clean installation of the review kit, macOS arm64, Node 24.24.0, Chrome | The first two clean-copy runs completed. The second zip contained 1,279 files plus CONTENTS.sha256. Verified npm checksums, five clean installs and audits, SBOM, formatting, 9 example tests, 34 SDK, 47 server, 91 integration tests, the two full Metro fixtures, both demos, 351 catalog IDs, 194 recorded field checks, both sites, 11 MCP and six admin tests, fresh consumer imports and identical tarballs after two rebuilds. Only offline dry-run publishing on loopback. No publication. |
| 2026-12-20 | Automatic delivery, local install, modules, release checks, Chrome | The stale automatic receipt and late port conflict failed before the fixes. Retest passed 34 SDK, 47 server and 91 integration tests. LOCAL-07 includes an interrupted provisioning state. Both Metro fixtures passed, as did the four JS and Hermes composition runs, the example type check, lint, nine unit tests, both documentation builds, 11 MCP tests, six admin tests and multilingual browser checks. See [native, Docker, demo and history exercises](field-checks.md#review-of-010-on-2026-12-20). |
| 2026-12-20 | macOS arm64, Node 24.24.0, local SQLite, Chrome | Baseline 31 SDK, 47 server and 88 integration tests passed. Six added regressions reproduced failures before fixes. Retest passed 32 SDK, 47 server and 90 integration tests. LOCAL-01–06, PROJECT-06, SAFE-04, CTRL-10, CLI-09, both demos, 9 sample tests, test:example, test:init and native journals passed. The first docs check found five uncatalogued IDs. After registration and new cases, 350 automated IDs match. Both sites, 11 MCP tests, six admin tests, the translated preview, keyboard navigation and 75 API examples passed. The browser fixtures were also reused for Russian screenshots. No live providers. |
| 2026-12-18 | React Native timer, Node 24.24.0, macOS, loopback and Chrome | SAMPLE-01–02 and DEP-06 passed along with 30 SDK, 47 server, 86 integration and nine app tests. The sample test took 23.4 s after priming npm. DOC-17 covered all four examples in three languages with and without JavaScript. Both static targets, six console tests and 11 MCP tests passed after adding the new cases to this catalog. A clean install of the sample kit passed the same checks, both terminal demos and offline package tests. The split site also passed with independent installs. See [the simulator and emulator runs](field-checks.md#react-native-timer). |
| 2026-12-18 | Short CLI workflow, Node 24.24.0 on macOS, isolated SQLite and Chrome | CLI-11–32, DOC-17, DOC-20 and MCP-06 passed. Reproduced ignored arguments, unsafe profile changes, a redirected preview and a corrupt stored rollout. Fixed these and updated the test that supplied a duplicate sequence. The clean run passed 30 SDK, 47 server and 86 integration tests, the two demos, six console tests and 11 MCP tests. Both host layouts passed in Chrome. See [the Metro runs](field-checks.md#one-command-signed-updates). |
| 2026-12-18 | Localized guides and CLI examples on macOS, Node 24.24.0, Chrome and isolated SQLite | Both layouts passed discovery, browser checks and 11 Docs MCP tests. Each language lists 33 guides. A run of PIN-01 failed when a generated key began with a dash. Examples and fixtures now use `--deployment-key=value`. CLI-03 checks that the leading dash is preserved. The next run passed 30 SDK, 47 server, 65 integration and six console browser tests. Both local CLI demos passed. See [SITE-09–12](field-checks.md#localized-guides). |
| 2026-12-18 | Configurable delivery on macOS, Node 24, isolated SQLite | All 30 SDK, 47 server and 65 integration tests passed. OTA-16 used signed local downloads. CLI-09–10, PRE-09, FP-14 and PUSH-01–03 passed. The FCM transport was simulated. The first documentation check missed the inline OTA-16 marker. Moving it onto a separate line restored the match. Both static targets, 11 Docs MCP tests, six console tests and the three-language Chrome checks then passed. See [native checks](field-checks.md#delivery-before-the-first-screen) for the separate Release and JVM exercises. |
| 2026-12-18 | Site discovery and console spacing, macOS, Node 24, Chrome | UI-18, DOC-18 and DOC-19 passed. The first crawl exposed a repeated language alternate and missing HTML links to translated docs. A split build revealed a test expecting the combined URL. After fixes, both host layouts passed the crawl and all 11 MCP tests. The isolated suite passed 17 SDK, 47 server, 60 integration and 6 console browser tests. See [the local checks](field-checks.md#local-device-api-and-site-checks). |
| 2026-12-18 | Compact landing page and documentation on macOS, Node 24, Chrome | DOC-16 and DOC-17 passed with local and separate documentation origins. Both builds passed link checks and 11 Docs MCP tests. The clean checkout passed 17 SDK, 47 server and 60 integration tests. All six console browser tests also passed. See [the layout and snippet checks](field-checks.md#local-device-api-and-site-checks). |
| 2026-12-18 | Device API, SDK capabilities and local website, Node 24, SQLite and Chrome | Passed 17 SDK, 47 server, 60 integration and 6 console tests. Both builds passed link checks and 11 Docs MCP tests after fixing a stale anchor and a search ranking conflict. DOC-16 covered the rollout demo, reduced motion and contact links. |
| 2026-12-18 | Licensing, Node 24, SQLite and Chrome on macOS | LIC-01 and DOC-15 passed. An inherited `RUST_LOG` filter prevented six fixtures from creating fresh SQLite databases on the first run. With the filter unset, all 60 integration tests, 16 SDK tests, 47 server tests, six admin browser tests and 11 Docs MCP tests passed. Both documentation targets and the [clean installation](field-checks.md#license-files) passed. |
| 2026-12-17 | Projects, Node 24.24.0, fresh SQLite, PostgreSQL 17.12 and Chrome | PROJECT-01 through PROJECT-06 passed. The first browser fixture lost its selected Chrome channel and read options before they loaded. After fixes, the project case passed at 1360, 390 and 320 px, including scoped key issuance. Verification passed 16 SDK, 47 server and 59 integration tests. Six admin tests, 11 Docs MCP tests and both documentation targets passed with 75 examples in three languages. See the [dashboard measurements](field-checks.md#projects-on-fresh-databases). |
| 2026-12-17 | After review, Node 24.24.0, local fixtures and Chrome | Updated a metrics test fixture after a missing delivery mock caused one server failure. Repeat runs passed 47 server, 16 SDK and 57 integration tests including SAFE-01–03. Five console tests including ALERT-01, 11 Docs MCP tests and both browser builds passed with 69 API examples in three languages. Tests simulated external receivers, checked a recovered Sentry backlog and verified that adding an event filter did not replay its history. See [field checks](field-checks.md#post-review-checks) for native and container coverage. |
| 2026-12-17 | Review, Node 24.24.0, local SQLite and Chrome | The first verification passed 49 of 54 integration tests. Four module CLI scenarios failed and one restricted deployment check timed out. An unchanged rerun passed all 54, plus 47 server and 14 SDK tests. The admin build, five admin browser tests, 11 Docs MCP tests and browser checks for both documentation builds passed. |
| 2026-12-17 | Docs MCP, Node 24, Chrome and local HTTPS | MCP-01 through MCP-12, DEP-05 and DOC-11 through DOC-14 passed for both builds, both protocol revisions and all five client options. One repeated browser run timed out on Enter. Two unchanged reruns and the clean kit passed. See [field checks](field-checks.md#docs-mcp) for the actual client, proxy, accessibility and load runs. |
| 2026-12-17 | Module delivery, Node 24, SQLite, PostgreSQL and Chrome | Signed module adoption, scoped ownership, locking, offline signing, review and recovery passed. The browser test now uses a fresh ZIP for every version to exercise the CLI overwrite guard. Both documentation targets and all 66 example commands passed in three languages. The [field checks](field-checks.md) include native launches, upgrade, storage and production containers. |
| 2026-12-17 | English, Russian and German interfaces on Node 24, SQLite and Chrome 159 | UI-16, UI-17, DOC-06 and DOC-07 passed along with the existing sign-in, review, rollout and documentation flows. The first run exposed English-only selectors under a Russian browser locale. The corrected tests pin the original locale and exercise all three languages separately. Both static builds passed again with separate example origins. All 52 default cURL previews matched byte for byte. A clean local verification passed 42 server, 10 SDK and 39 integration tests. No production service was contacted. |
| 2026-12-17 | Console viewer demo on loopback, Node 24, SQLite and Chrome 159 | The viewer saw signed release v1 and used Tab and Enter to open Flags & config and Analytics. The quickPay flag and download data loaded at 1280 and 390 px without horizontal overflow. Upload and edit controls were absent. This run used simulated device activity. |
| 2026-12-17 | Regression guard, Node 24, SQLite and Chrome | Regression holds, fingerprint checks, lifecycle and conversion reporting, production checks, console and both documentation targets. |
| 2026-12-17 | Release preview, Node 24, SQLite and Chrome | All automated scenarios passed. Signed preview decisions matched all 26 synthetic offers. Initial upload checks changed a signature error and a parser change affected unrelated routes. After fixing both, signature rejection and per-route payload limits passed. The browser exercised sign-in over HTTPS with a loopback issuer. AWS KMS used a local CLI substitute. See [field checks](field-checks.md#release-preview-verification) for deployment checks. |
| 2026-12-16 | Access controls, Node 24, SQLite and local Chrome | CLI, OTA, control, admin and docs checks passed after corrections. The first clean run exposed a delayed initial Sentry delivery. Immediate scheduling fixed it and three repeated notification runs passed. |
| 2026-12-16 | [Release checks](field-checks.md) | Simulator, emulator, packaging, operator and Docker checks completed. SQLite initially exceeded the latency budget. See the [measurements](field-checks.md#infrastructure). |
