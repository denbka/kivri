# Optional FCM relay

Mount one handler per platform and deployment on your private HTTPS service. Node 24 provides the Web Request and Response APIs. Pass the unmodified request to the handler before parsing JSON. Set a short read deadline and rate limit at the ingress.

```js
import { createFcmRelay } from './infra/push/fcm.mjs';

export const POST = createFcmRelay({
  app: 'Wallet-iOS',
  deployment: 'Production',
  secret: process.env.OTA_WEBHOOK_SECRET,
  projectId: 'example-project',
  topic: 'wallet-ios-production',
  getAccessToken: (signal) => credentials.getMessagingToken(signal),
});
```

1. Supply a host credential provider that returns a short-lived [FCM HTTP v1 OAuth token](https://firebase.google.com/docs/cloud-messaging/send/v1-api) as a string. Honor the four-second abort signal. Keep credentials and request logs private.
2. Add a scoped [webhook](../../site/src/content/docs/docs/notifications.md) in `ALERT_DESTINATIONS`. Match the app, deployment and a dedicated random secret of at least 32 printable ASCII characters without spaces. In **Integrations** select `approved` and `stageAdvanced` for reviewed releases. For direct releases select `Upload`, `Promote`, `Rollback`, `releaseEdited` and `stageAdvanced`. A test event checks the webhook without sending to FCM.
3. Subscribe opted-in installations to that [public topic](https://firebase.google.com/docs/cloud-messaging/topic-messaging). Keep sensitive identifiers out of topic names. Pass the received data object to `client.handlePush(data)`. The fixed hint contains only `{"type":"nowpush.update"}`. The SDK still checks eligibility and verifies the signed release.

The relay checks the raw body (16 KiB limit), HMAC and timestamp (five-minute tolerance). It deduplicates up to 2,048 event IDs for 15 minutes within one process. Use shared durable deduplication for multiple replicas. A 503 lets the server retry. Duplicate delivery remains possible after timeouts or restarts.

FCM acceptance does not prove delivery. Hints expire after an hour and can collapse. [Android normal priority](https://firebase.google.com/docs/cloud-messaging/android-message-priority) can delay delivery. The [React Native Firebase background handler](https://rnfirebase.io/messaging/usage#data-only-messages) can miss data-only messages. [Apple silent notifications](https://firebase.google.com/docs/cloud-messaging/ios/receive-messages) may be dropped. Keep startup checks enabled for missed pushes.

Run `node --test tests/push-relay.mjs` from the repository root to exercise the handler with a simulated FCM transport.
