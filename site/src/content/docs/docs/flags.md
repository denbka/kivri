---
title: Feature flags and experiments
description: Test a new home screen and measure how often users complete a goal.
---

Create `newHome` for half the eligible installations. Revision `0` creates a new key. Use the current revision for edits. If [review](/docs/settings-review/) is enabled, wait for approval.

In [Console](/docs/admin/), choose **Flags & config → + Flag**. Start with **Values**, set 50% and the experiment under **Delivery**, then add the owner under **Details**. These panels share one draft. Check the audience before saving. An empty audience applies to all eligible devices.

```sh
kivri settings Wallet-iOS Production newHome --revision 0 --set \
  '{"kind":"flag","owner":"Mobile","value":true,"fallback":false,"rollout":50,"experiment":{"goal":"finish","minDevices":20}}'
kivri settings Wallet-iOS Production --due-soon
kivri settings Wallet-iOS Production --stale
```

## Read a flag and report the outcome

Use a stable random installation ID. Read the flag when displaying the screen to record an exposure. Call `onFinished` in both groups. `convert` requires a matching exposure.

```ts
await client.refresh({ tier: 'pro' });
const screen = client.flag('newHome', false) ? 'new' : 'classic';

async function onFinished() {
  const reported = await client.convert('newHome', 'finish');
  return reported;
}
```

## Compare results

```sh
kivri experiment Wallet-iOS Production newHome --json
```

Each installation counts once per group with at most one conversion. Until each group reaches 20 installations in this example, the status is `collecting` and rates are hidden. `deltaPp` is the difference in percentage points. Samples expire after 30 days. Changing targeting, values, goal or minimum resets the comparison.

Disabled, archived or expired settings return their fallback. Set `trackSettings: false` to disable exposure and conversion reports. Keep access and payment decisions on the backend.
