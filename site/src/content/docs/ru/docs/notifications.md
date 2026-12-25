---
title: Оповещения
description: Отправляйте события релизов в вебхук, чат или Sentry.
---

## Оповещения команды [#route-alerts-to-a-team]

Задайте `ALERT_DESTINATIONS` в хранилище секретов сервера и перезапустите API. Каждый из 12 возможных адресатов привязан к приложению и окружению. Задайте уникальное имя и замените секрет минимум на 32 случайных печатных ASCII-символа без пробелов.

```dotenv
ALERT_DESTINATIONS='[{"name":"oncall","type":"webhook","app":"Wallet-iOS","deployment":"Production","url":"https://alerts.example.org/ota","secret":"REPLACE_ME"}]'
```

Запросите текущие настройки командой `kivri integrations Wallet-iOS Production --json`. В примере оба общих канала отключены. Сохраните нужные каналы и фильтры. Тест отправляет настоящее уведомление.

```sh
kivri integrations Wallet-iOS Production --set '{"webhook":false,"sentry":false,"filters":{"oncall":["autoStop","Rollback"]}}'
kivri integrations Wallet-iOS Production test oncall
kivri deliveries Wallet-iOS Production --json
```

Для оповещения о [сбое загрузки после повтора](/ru/docs/sdk/#delivery-outcomes) выберите `deliveryFailed`. По умолчанию фильтр выключен. Ожидание оповещений не вызывает. Вебхук передаёт код причины в `variant`, Sentry в `extra.reason`.

Для критических ошибок, о которых [приложение сообщает после ready()](/ru/docs/sdk/#after-ready), выберите `runtimeFailure`. Вебхук и Sentry могут оповестить команду ещё до автостопа. По умолчанию фильтр выключен. Текст исключения и стек не передаются.

Для подписанной метки webhook и Sentry могут получить `kivri.label`, `kivri.package`, `kivri.sequence`, `kivri.runtime`, `kivri.platform` и `kivri.revision` в событиях `autoStop`, `crash`, `rejected`, `deliveryFailed` и `runtimeFailure`. Ревизия считывается при постановке в очередь. По этим полям можно [найти внешний отчёт](/ru/docs/signed-ota/#incident). Уведомление не доказывает личность устройства или факт нативного падения.

Для повтора одной неудачной отправки выберите её ID из списка.

```sh
kivri deliveries Wallet-iOS Production retry "$FAILED_DELIVERY_ID"
```

Для Slack и Mattermost укажите HTTPS-адрес вебхука. Telegram использует `token` и `chatId`. Для общих каналов задайте `WEBHOOK_URL` с `WEBHOOK_SECRET` или `SENTRY_DSN`. Проверьте, какие данные могут покидать сеть.

## Проверка вебхука [#verify-the-webhook]

Проверьте исходные байты до разбора JSON. Удаляйте дубли по `eventId` и отвечайте кодом 2xx за пять секунд. Для доставки даётся до пяти попыток.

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

## Тихие уведомления об обновлении [#silent-update-hints]

Подключите отдельный вебхук к своему push-сервису или `infra/push/fcm.mjs`. Для согласованных релизов выберите `approved` и `stageAdvanced`. Передавайте только `{"type":"nowpush.update"}`. [SDK](/ru/docs/sdk/#connect-a-silent-push) запросит доступное обновление и проверит его. Приём провайдером не подтверждает доставку.
