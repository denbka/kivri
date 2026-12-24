# Kivri

**Ship React Native fixes without a rebuild.** Deliver signed JavaScript and asset updates to iOS and Android from your own server. Self-host every feature for free.

> [!NOTE]
> Kivri is still in very early development. We're actively improving it, so features and APIs may change between releases.

[**Try the Console demo**](https://madreir.github.io/kivri/demo/?lang=en) · [Documentation](https://madreir.github.io/kivri/docs/) · [Website](https://madreir.github.io/kivri/) · [React Native SDK](https://www.npmjs.com/package/@kivri/react-native-sdk) · [CLI](https://www.npmjs.com/package/@kivri/cli) · [Releases](https://github.com/madreir/kivri/releases)

[Kivri 0.3.0](releases/v0.3.0.md) adds project setup with `kivri connect`, rollout controls for both platforms and opt-in failure reports after `ready()`. Review the upgrade steps before replacing a server.

From this checkout, [try the first bundle](example/README.md#from-an-empty-console) with `npm run demo:project`. Create a project in an empty Console and turn the blue 25-minute timer green on iOS and Android. This walkthrough uses the CLI, SDK and server from the same checkout.

In a [connected app](https://madreir.github.io/kivri/docs/cli/#deploy-from-the-app), check your target with `kivri deploy --plan`. Preview a signed update with `kivri deploy -p ios --preview`, then submit it with `kivri deploy -p ios`.

- [**Staged rollouts**](https://madreir.github.io/kivri/docs/rollout/) — start with 1% of devices and pause automatically if launch failures rise.
- [**Launch recovery**](https://madreir.github.io/kivri/docs/sdk/#launch-recovery) — roll back on the device if an update fails to start.
- [**Hermes patches**](https://madreir.github.io/kivri/docs/cli/#hermes-patches) — send a signed binary patch from the first OTA. The app can fall back to verified blocks.
- [**Module releases**](https://madreir.github.io/kivri/docs/modules/) — roll back the cart while keeping the new catalog.
- [**Feature flags and A/B tests**](https://madreir.github.io/kivri/docs/flags/) — target audiences and compare conversions.
- [**Kivri Console and CLI**](https://madreir.github.io/kivri/docs/admin/) — review releases, check which installations recovered after a failure and automate delivery in CI.
