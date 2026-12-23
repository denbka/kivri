# Kivri

**Ship React Native fixes without a rebuild.** Deliver signed JavaScript and asset updates to iOS and Android from your own server. Self-host every feature for free.

> [!NOTE]
> Kivri is still in very early development. We're actively improving it, so features and APIs may change between releases.

[**Try the Console demo**](https://madreir.github.io/kivri/demo/?lang=en) · [Documentation](https://madreir.github.io/kivri/docs/) · [Website](https://madreir.github.io/kivri/) · [React Native SDK](https://www.npmjs.com/package/@kivri/react-native-sdk) · [CLI](https://www.npmjs.com/package/@kivri/cli) · [Releases](https://github.com/madreir/kivri/releases)

In this checkout, [preview a signed update](site/src/content/docs/docs/cli.md#deploy-from-the-app) from a configured app with `kivri deploy -p ios --preview`. Inspect the target first with `kivri deploy --plan`. For npm 0.1.3 use [push](cli/README.md#push-a-signed-update).

- [**Staged rollouts**](https://madreir.github.io/kivri/docs/rollout/) — start with 1% of devices and pause automatically if launch failures rise.
- [**Launch recovery**](https://madreir.github.io/kivri/docs/sdk/#launch-recovery) — roll back on the device if an update fails to start.
- [**Hermes patches**](site/src/content/docs/docs/cli.md#hermes-patches) — the source build can send a signed binary patch from the first OTA. The app can fall back to verified blocks.
- [**Module releases**](https://madreir.github.io/kivri/docs/modules/) — roll back the cart while keeping the new catalog.
- [**Feature flags and A/B tests**](https://madreir.github.io/kivri/docs/flags/) — target audiences and compare conversions.
- [**Kivri Console and CLI**](https://madreir.github.io/kivri/docs/admin/) — review releases, check which installations recovered after a failure and automate delivery in CI. The recovery report is available in the source build.
