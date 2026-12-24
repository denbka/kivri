# Kivri Console

For the public demo, run `npm run site:dev` from the repository root and open **Try the Console demo**. The build in `vite.demo.config.ts` pairs the same screens with a simulated client from `src/demo/`. It has no login or API connection. Select v4 in the Wallet review queue. Switch reviewers, approve a release, advance a rollout and roll back. Reload to reset data on the same screen. **Reset demo** returns to the Wallet overview.

## Live Console

Run `npm run demo:console` in the repository root to try an isolated API with four signed releases, a selective rollback and a pending flag change. Press Ctrl+C to remove the temporary data. For UI development use `npm run console:dev` with a local server. The default `/api` proxy targets `http://localhost:3000`. Set `CODEPUSH_SERVER_URL` to change the dev target. Set `VITE_DOCS_URL` at build time to add a Docs link. Serve production behind authenticated HTTPS. Personal keys stay in tab-scoped session storage. When the server advertises OIDC, **Continue with SSO** uses an HTTP-only cookie on the same origin. Sign out after use. Disable callback query logging at any upstream proxy.

Deploy the complete `dist` directory together. Modules, flags, analytics and safety load their scripts the first time you open them. If a browser with an older build cannot load a section after an upgrade, use **Reload Console** to reopen the same location.

To create a flag, enter the key under **Values**. Check **Delivery** for rollout, version, audience and experiment. Set the owner or expiry in **Details**. Each panel edits the same draft. When reviewing an upload, compare the visible package hash and scope before approval. **Archive details** contains the ZIP digest.

## Projects

Sign-in without a deep link opens **Projects**. Find a project by app name, filter for incidents or reviews, or create one. Standalone apps remain available. On desktop use Ctrl+K or ⌘K and arrow keys to switch projects. Expand the icon rail with the button beside the breadcrumbs. Sort projects by name, device count, active releases or bundle size. Switch between the table and cards. Select a metric to open its chart and use the caption below to collapse it. **Project overview** shows device reports by platform and deployment. Use the pulse icon for recovery and the review queue for a specific revision. **General settings** contains platform links, the SDK command, signing status, approval policies and automatic stops. **Team** is for administrators.

Run `npm run demo:project` to start with an empty Console and a temporary timer app. Create Timer and follow the Staging commands in **Project overview**. Use `build`, `update` and `open` in the demo terminal. Run the SDK and deploy commands in the temporary app folder. Regular projects show CocoaPods and Android loopback instructions as appropriate. For the first day of a full v1 rollout the overview distinguishes SDK checks, downloads and confirmed launches on each platform. A pending review, failure, hold or stop takes precedence. See the [timer walkthrough](../example/README.md#from-an-empty-console).

In the local API demo use the temporary admin login to inspect both platforms in Wallet Mobile. The scoped operator sees Wallet / Prod only. See [project access, statistics and settings](../site/src/content/docs/docs/projects.md).

## Language

Choose **English**, **Русский** or **Deutsch** on the sign-in page, using the globe in the top bar or in the mobile header. The first supported browser language is used until you choose one. English is the fallback. The console stores the explicit choice in `kivri.locale` on this origin. The browser also stores the sidebar width choice, directory view, chart visibility and theme under `kivri.sidebar`, `kivri.directory`, `kivri.deviceChart` and `kivri.colorScheme`. Search text stays in memory. If storage is unavailable, preferences last for the current page.

The dictionaries in `src/i18n/` share the English type. Keep request fields, role identifiers, app data, CLI snippets and exports independent of translated labels. Known API diagnostics are translated at display time. Unrecognized errors stay verbatim.

## Access

Use a same-origin API path such as `/api`. Personal keys stay in page memory until reload. SSO uses a cookie for up to five minutes. Start with the bootstrap key. After verifying an independent admin, remove `ADMIN_ACCESS_KEY`, set `DISABLE_BOOTSTRAP_KEY=true` and restart. New keys default to 30 days and are limited to 90 days. In **Access keys**, issue a separate expiring key per teammate and store the one-time token in a secret manager. Rotation immediately invalidates the old token. Use another admin key to rotate your own. Keep scoped CI credentials in your pipeline.

| Role | Capabilities |
| --- | --- |
| Viewer | Inspect releases, flags, analytics, delivery attempts and audit history in pages of 100 |
| Operator | Upload, promote, edit, pause and roll back releases. Manage flags, config, integrations and automatic stop |
| Approver | Review another identity’s release or settings proposal, or endorse a module when scoped to a team |
| Admin | Manage apps, deployments, trust, review protection and access keys. Owner votes require a scoped approver. |
| CI | Use a scoped key in a pipeline. No interactive administration or approval. |

Select an app and deployments for each scoped user. A team restriction limits changes to that team’s artifacts or owner votes. Team credentials can still read deployment metadata. Global audit pages and NDJSON export require an unscoped identity.

## Release flow

In **Project overview → New bundle** or an empty deployment, pick **Plan**, **Preview**, **Submit** or **ZIP**. Copy one command for the [Kivri CLI](../site/src/content/docs/docs/cli.md#deploy-from-the-app). A project supplies the platform. For a standalone app, choose it manually. Submit asks for confirmation in the terminal. Use **Edit JSON** only to enter or correct metadata.

**New bundle** applies the initial percentage to all four commands. A ZIP must agree with an explicit selection. Use **Expand rollout** in the project or the latest release to check downloads, installs and failures for that label in the last 24 hours. Select a higher percentage and confirm. The request keeps the revision and approval rules. Run `second` in the [timer demo](../example/README.md#from-an-empty-console) to try it.

1. Choose an app and deployment. In **Safety → Keys & signing → Code signing**, register the offline signer's public key. For a planned rotation, ship updated app trust first, retain the previous key during migration and retire it when old packages can leave service. **Keys & signing** also shows the separate configuration signing public key for the SDK.
2. Choose the CLI-generated ZIP and matching JSON. **Preview release** checks metadata before upload or promotion. Fix blockers and preview again. The reach estimate uses seven days of observed devices. Targeted releases can have no estimate. For immediate delivery, confirm the destination and rollout. In **Manage release → Edit release**, choose an audience and a manual share or 2–20 increasing automatic stages ending at 100%. Changing the plan restarts at the first stage. Turning automation off preserves the current share.
3. **Safety → Approvals** controls independent review. New deployments start protected except Stage and Staging. An omitted automatic limit means the first stage. With a separate key, open the pending release, check the hash, signed scope, target, audience and rollout, then confirm the review before approving. You can also reject that revision.
4. The ruler shows the configured share of eligible devices. Deployment totals include earlier releases. **Analytics → Comparison** compares compatible releases over the selected period. Check reporting devices and percentage-point changes against the baseline. Health deltas require the minimum sample on both sides. Release data and analytics refresh every 30 seconds.
5. **Analytics → Recovery** tracks affected installations over 7 days by default. Choose a signed release, filter waiting or staged patches and expand a row for the reports. Only a confirmed launch counts as recovery. The [delivery windows](../site/src/content/docs/docs/sdk.md#delivery-outcomes) are independent of launch failure thresholds.
6. **Pause** stops new offers. Staged updates can still run. For a signed rollback, copy the command for a linked app and confirm the source hash and current label locally, or sign offline and attach the JWT. Console never needs the private key. The previous code receives a new mandatory label at 100% after any required approval. **Integrations** lists delivery attempts and retries. Open **Destinations** to select channels and events.

**Release history** searches labels, binary versions, descriptions, runtimes and package hashes. Combine a search with a status filter. The current release stays fixed when you filter. Use **Latest release** to return. The URL remembers the section, leaving out searches, flag values and module drafts.

### Stop on sustained regression

Select this option under **Automatic rollout**. The rollout waits for an eligible earlier release and the stage minimum on both sides. By default, a failure increase of 2 percentage points over the baseline holds the stage. If it persists for 15 minutes with fresh outcomes in the 24-hour window, the worker stops new installs. The absolute failure limit still applies independently. Check the ruler for state, baseline, samples and time. Search **Audit log** for `regression` to see the reason.

## Automatic rollout

Choose **Prepare automatic rollout** in **New bundle**. Submit the paused release separately for each platform. In **Start with a plan** review the steps, sample minimum, interval, failure rate and automatic limit. Starting the plan and enabling delivery share a single revision. Protected releases keep their review requirement.

Open a platform from **Project overview** to check reports for the current stage. A stop blocks new offers. **Recovery** distinguishes a return to the previous version after an unconfirmed trial from a subsequent fix. Devices already running a confirmed bad version need a signed rollback or fix. [Run the timer drill](../example/README.md#failed-launch-drill).

Expansion waits for at least the minimum number of distinct installations to have reported for the full interval. A stop can occur earlier. The release card separates these counts. Check external monitoring before confirming a stage above the limit.

[Late failures](../example/README.md#failure-after-ready) appear on the project and release after the SDK reports them. The stop applies to new offers. For a confirmed release, use the signed rollback action or publish a fix. Open **Recovery for v2** to keep the original incident selected across later releases. The progress bar counts newer signed confirmations among affected installations in the selected window.

The overview keeps the most recent earlier incident in the selected period. **Analytics → Health** shows the failure rate per reporting installation alongside the raw counts. The count under **Failure after ready()** opens Recovery for the same release and period. Changing the period can change both the affected and recovered totals.

In the offline demo, open **Projects → Transit** or `/demo/?lang=en#projects/transit`. iOS has confirmed v3. For Android, roll back to v1, approve v3 as Sam and choose **Simulate launch**. Only this last action changes 0 of 1 to 1 of 1. Reset restores the stopped v2.

## Modules

Register a runtime in **Modules** after configuring release and configuration keys. Start with **One bundle** to keep an existing signed runtime. Use a fresh binary and runtime for separate delivery. Open **Runtime settings** to download the policy, manage owners or add another runtime. Choose a module to inspect dependencies and versions or upload a signed team artifact. **All modules** returns to the list with your choices. Validate the selected set and export its lock for the trusted signing job.

Use the regular upload preview for the signed ZIP and JSON sidecar. Inspect each changed module and required owner in the release details. Compare versions and ownership against the recorded base. An affected owner can reject the candidate. Otherwise collect owner approvals, then finalize with an independent reviewer. To roll back one module, select its earlier version, preserve the other pins, and sign a fresh set. **Analytics → Modules** groups module loads and errors by release and version.

## Flags & config

Use **Copy review link** to share a release revision or a setting change. The recipient signs in with their own role. Stale release links require reopening the history. **Analytics → Events** links review activity back to the corresponding settings diff.

Enable **Settings review** in **Safety → Approvals**. Under **Change history** compare before and after, approve or reject as another identity, or restore a previous value as a new change. **Use fallback now** immediately disables the live rule and cancels pending edits. Devices receive the change on their next refresh.

Select a key to inspect its value, fallback and exposures. Set the owner and local expiry. Search by key, owner or goal. Filter for expiry within seven days or 30 days without edits or exposures. **Archive** keeps the fallback available. **Restore** respects expiry, targeting and enabled state. If another editor changes the revision, reopen the setting before retrying.

For **Track experiment**, choose distinct flag values and 1–99% rollout. Set a goal and a minimum of 5–1,000,000 devices per variant (default 20). In the app, report exposure before conversion. Open **Experiment** for the last 30 days. Both variants must reach the minimum before rates appear. Changing the split, targeting, values, goal or minimum resets the comparison. The owner can change without losing the sample.

## Browser verification

Run from the repository root with Node 24, installed workspaces, Chrome and OpenSSL with `req -addext` support. Tests serve the production build on loopback with temporary SQLite databases, encrypted storage and generated keys. They exercise signed releases, review, comparison, regression stops, flag revisions, experiments, mobile layouts and a local SSO provider.

```sh
npm run build && npm run sdk:build && npm run console:build
npm ci --ignore-scripts --prefix site
NODE_PATH=./site/node_modules PLAYWRIGHT_CHANNEL=chrome node --test tests/console/*.cjs
```

After both documentation builds, `npm run test:browser` checks the six entry screens for crowding, 18 deployment screens and four project views at ten widths in both themes and the three languages, plus key workflows in the API and static demos. See [measurements](../METRICS.md). For an accessibility pass, set `ADMIN_TEST_AXE` to an absolute path to a trusted local `axe.min.js` before running the browser tests. Set `ADMIN_TEST_SCREENSHOTS` and `NOW_ADMIN_SHOTS` to empty temporary directories for the release and module screenshots respectively. To verify the production image in both Docker recovery profiles, run `node infra/qa/production.mjs --console`. The shipped Nginx configuration uses [header inheritance](https://nginx.org/en/docs/http/ngx_http_headers_module.html#add_header_inherit) to preserve headers on static assets.

[Design notes](DESIGN.md)
