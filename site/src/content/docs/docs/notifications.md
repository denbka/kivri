---
title: Notifications
description: Send release events to a webhook, chat or Sentry.
---

## Route alerts to a team

Set `ALERT_DESTINATIONS` in the server’s secret manager and restart the API. Each of up to 12 destinations belongs to one app and deployment. Use a unique name and replace the example secret with at least 32 random printable ASCII characters without spaces.

```dotenv
ALERT_DESTINATIONS='[{"name":"oncall","type":"webhook","app":"Wallet-iOS","deployment":"Production","url":"https://alerts.example.org/ota","secret":"REPLACE_ME"}]'
```

Read the current configuration with `kivri integrations Wallet-iOS Production --json`. This example disables both shared channels. Keep any existing channels and filters you need. The test sends a real notification.

```sh
kivri integrations Wallet-iOS Production --set '{"webhook":false,"sentry":false,"filters":{"oncall":["autoStop","Rollback"]}}'
kivri integrations Wallet-iOS Production test oncall
kivri deliveries Wallet-iOS Production --json
```

Subscribe to `deliveryFailed` for a [download failure after the retry](/docs/sdk/#delivery-outcomes). This filter is off by default. Waiting never triggers an alert. The webhook carries a reason code in `variant`, Sentry in `extra.reason`.

Opt in to `runtimeFailure` for a critical error [reported by the app after ready](/docs/sdk/#after-ready). Webhooks and Sentry can notify the team before a stop. The filter is off by default. The report carries no exception text or stack.

For a signed label, webhooks and Sentry can include `kivri.label`, `kivri.package`, `kivri.sequence`, `kivri.runtime`, `kivri.platform` and `kivri.revision` on `autoStop`, `crash`, `rejected`, `deliveryFailed` and `runtimeFailure`. The revision is read at queue time. These tags help [match an external report](/docs/signed-ota/#incident). A notification is not proof of device identity or of a native crash.

To retry one failed delivery, select its ID from the list.

```sh
kivri deliveries Wallet-iOS Production retry "$FAILED_DELIVERY_ID"
```

For Slack and Mattermost supply an HTTPS webhook URL. Telegram uses `token` and `chatId`. Shared channels use `WEBHOOK_URL` with `WEBHOOK_SECRET` or `SENTRY_DSN`. Check what data may leave your network.

## Verify the webhook

Check the raw body before parsing JSON. Deduplicate by `eventId` and return 2xx within five seconds. Failed deliveries get up to five attempts.

```js
import { createHmac, timingSafeEqual } from 'node:crypto';

export function verify(headers, bytes, secret) {
  const ts = headers['x-now-timestamp'];
  if (!/^\d+$/.test(ts) || Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
  const digest = createHmac('sha256', secret).update(ts + '.').update(bytes).digest('hex');
  const expected = Buffer.from('sha256=' + digest);
  const actual = Buffer.from(headers['x-now-signature'] || '');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
```

## Silent update hints

Connect a dedicated webhook to your push service or `infra/push/fcm.mjs`. For reviewed releases subscribe to `approved` and `stageAdvanced`. Send only `{"type":"nowpush.update"}`. The [SDK](/docs/sdk/#connect-a-silent-push) decides eligibility and verifies the update. Provider acceptance does not confirm delivery.
