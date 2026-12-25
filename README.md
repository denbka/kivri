# Kivri

**Ship signed React Native fixes from your own server.** Check compatibility, release to a small group and see which installations report a healthy launch. Self-host every feature for free. Native changes require a new binary.

> [!NOTE]
> Use [Kivri 1.0.0](releases/v1.0.0.md) across the CLI, Console and server. Upgrading the native SDK requires a new runtime and binary. Read the [compatibility guide](server/COMPATIBILITY.md) and [validation limits](VERIFICATION.md#local-one) before a pilot.

[**Try the Console demo**](https://madreir.github.io/kivri/demo/?lang=en) · [Documentation](https://madreir.github.io/kivri/docs/) · [Website](https://madreir.github.io/kivri/) · [React Native SDK](https://www.npmjs.com/package/@kivri/react-native-sdk) · [CLI](https://www.npmjs.com/package/@kivri/cli) · [Releases](https://github.com/madreir/kivri/releases)

### Try a signed update

Use Node 24 in a disposable copy of your React Native app.

```sh
npm install -g --ignore-scripts @kivri/cli@1.0.0
kivri init --dry-run
```

[Start from a temporary app](site/src/content/docs/docs/cli.md) or [prepare a new server](site/src/content/docs/docs/production.md#new-host). For an existing installation, [rehearse a restore](site/src/content/docs/docs/operations.md#restore-state) before switching.

From this checkout, [try the first bundle](example/README.md#from-an-empty-console) with `npm run demo:project`. Create a project in an empty Console and turn the blue 25-minute timer green on iOS and Android. This walkthrough uses the CLI, SDK and server from the same checkout.

In a [connected app](site/src/content/docs/docs/cli.md#deploy-from-the-app), run `kivri deploy --plan`, preview with `kivri deploy -p ios --preview` and submit with `kivri deploy -p ios`. Use `kivri status` for the next action. For [CI](infra/ci/README.md), review a prepared bundle against a trusted native baseline before signing.

### Operate a release

- [**Staged rollouts**](site/src/content/docs/docs/rollout.md) — start with 1% of devices and pause automatically if launch failures rise.
- [**Version coverage**](site/src/content/docs/docs/projects.md) — compare confirmed launches across runtimes and environments with `kivri project coverage Wallet`.
- [**Launch recovery**](site/src/content/docs/docs/sdk.md#launch-recovery) — roll back on the device if an update fails to start.
- [**Hermes patches**](site/src/content/docs/docs/cli.md#hermes-patches) — send a signed binary patch from the first OTA. The app can fall back to verified blocks.
- [**Module releases**](site/src/content/docs/docs/modules.md) — release a new signed set that restores the cart while keeping the new catalog.
- [**Feature flags and A/B tests**](site/src/content/docs/docs/flags.md) — target audiences and compare conversions.
- [**Kivri Console and CLI**](site/src/content/docs/docs/admin.mdx) — review releases, check which installations recovered after a failure and automate delivery in CI.

[Report a security issue privately](SECURITY.md) · [Check release evidence and limits](VERIFICATION.md#local-one)

The server and Console are [source-available](LICENSE) under FSL 1.1 with Apache 2.0 after two years for each version. The [SDK](sdk/LICENSE), [CLI](cli/LICENSE) and [example](example/LICENSE) use MIT.
