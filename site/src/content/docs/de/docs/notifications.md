---
title: Benachrichtigungen
description: Senden Sie Release-Ereignisse an Webhooks, Chats oder Sentry.
---

## Team benachrichtigen [#route-alerts-to-a-team]

Hinterlegen Sie `ALERT_DESTINATIONS` im Secrets-Manager des Servers und starten Sie die API neu. Jedes der maximal 12 Ziele gehört zu einer App und einem Deployment. Verwenden Sie einen eindeutigen Namen und mindestens 32 zufällige druckbare ASCII-Zeichen ohne Leerzeichen als Geheimnis.

```dotenv
ALERT_DESTINATIONS='[{"name":"oncall","type":"webhook","app":"Wallet-iOS","deployment":"Production","url":"https://alerts.example.org/ota","secret":"REPLACE_ME"}]'
```

Lesen Sie die aktuellen Einstellungen mit `kivri integrations Wallet-iOS Production --json`. Das Beispiel deaktiviert beide gemeinsamen Kanäle. Behalten Sie benötigte Kanäle und Filter bei. Der Test sendet eine echte Nachricht.

```sh
kivri integrations Wallet-iOS Production --set '{"webhook":false,"sentry":false,"filters":{"oncall":["autoStop","Rollback"]}}'
kivri integrations Wallet-iOS Production test oncall
kivri deliveries Wallet-iOS Production --json
```

Wählen Sie `deliveryFailed` für eine Meldung bei einem [erneut fehlgeschlagenen Download](/de/docs/sdk/#delivery-outcomes). Der Filter ist standardmäßig deaktiviert. Eine Wartezeit löst keine Meldung aus. Der Grund steht beim Webhook in `variant`, bei Sentry in `extra.reason`.

Wählen Sie `runtimeFailure` für kritische Fehler, die [die App nach ready() meldet](/de/docs/sdk/#after-ready). Webhook und Sentry können schon vor einem Stopp benachrichtigen. Der Filter ist standardmäßig deaktiviert. Fehlermeldung und Stacktrace werden nicht übertragen.

Bei einem signierten Label können Webhooks und Sentry für `autoStop`, `crash`, `rejected`, `deliveryFailed` und `runtimeFailure` die Tags `kivri.label`, `kivri.package`, `kivri.sequence`, `kivri.runtime`, `kivri.platform` und `kivri.revision` erhalten. Die Revision gilt beim Einreihen der Meldung. So lässt sich ein [externer Bericht zuordnen](/de/docs/signed-ota/#incident). Diese Meldung belegt weder die Geräteidentität noch einen nativen Absturz.

Um eine fehlgeschlagene Zustellung zu wiederholen, wählen Sie ihre ID aus der Liste.

```sh
kivri deliveries Wallet-iOS Production retry "$FAILED_DELIVERY_ID"
```

Verwenden Sie für Slack und Mattermost eine HTTPS-Webhook-URL, für Telegram `token` und `chatId`. Gemeinsame Kanäle nutzen `WEBHOOK_URL` mit `WEBHOOK_SECRET` oder `SENTRY_DSN`. Prüfen Sie, welche Daten das Netzwerk verlassen dürfen.

## Webhook prüfen [#verify-the-webhook]

Prüfen Sie die Rohdaten vor dem Einlesen des JSON. Erkennen Sie Duplikate über `eventId` und antworten Sie innerhalb von fünf Sekunden mit 2xx. Es gibt bis zu fünf Versuche.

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

## Stille Update-Hinweise [#silent-update-hints]

Verbinden Sie einen eigenen Webhook mit Ihrem Push-Dienst oder `infra/push/fcm.mjs`. Abonnieren Sie für geprüfte Releases `approved` und `stageAdvanced`. Senden Sie nur `{"type":"nowpush.update"}`. Das [SDK](/de/docs/sdk/#connect-a-silent-push) fragt ein passendes Update ab und prüft es. Die Annahme durch den Anbieter bestätigt keine Zustellung.
