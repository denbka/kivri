---
title: HTTP API
description: Выберите адрес и способ авторизации для каждого запроса.
---

[Соберите запрос cURL](/ru/docs/explorer/) или [скачайте OpenAPI](/openapi.json) со списком операций и схемами. Конструктор работает локально и ничего не отправляет.

## Запросы устройств [#device-api]

Используйте [SDK](/ru/docs/sdk/) через HTTPS. Ключ окружения служит идентификатором. Не передавайте токен управления. Пример JSON для `POST /device/resolve` до добавления одноразового значения nonce.

```json
{
  "deploymentKey": "public-deployment-key",
  "clientUniqueId": "random-installation-id",
  "appVersion": "1.0.0",
  "platform": "ios",
  "runtime": "ios-42",
  "sequence": 0,
  "attributes": {"tier": "pro"},
  "settingsOnly": false
}
```

- `values` содержит настройки. Если подходящего релиза нет, `update` равен `null`. Для раздельной доставки передайте также `moduleContract`.
- `GET /device/chunks/{hash}` возвращает блок. До установки проверьте подпись релиза, область действия, срок, номер и хеши всех файлов и блоков.
- `POST /device/events` принимает события запуска, загрузки и эксперимента. Отчёт не подтверждает личность.

## Подписанный ответ [#signed-resolve]

Для подписанных настроек добавляйте новый случайный `nonce` длиной 16–128 символов из букв латиницы, цифр и `._-`. Проверьте `configProof.signature` закреплённым ключом RSA (RS256) по байтам UTF-8 строки ниже. Сохраните порядок ключей. Отклоняйте просроченные подписи и сроки свыше 330 секунд с учётом расхождения часов.

```js
const meta = update && [update.label, update.proof, update.isMandatory, update.description];
const message = JSON.stringify(['now-config-v1', expires, request, values, meta])
  .replace(/[^\x20-\x7e]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
```

## API управления [#management-api]

Для закрытых маршрутов `/management/` передайте [ключ с ограниченными правами](/ru/docs/access/) в `Authorization: Bearer <token>`. Путь окружения начинается с `/management/apps/{app}/deployments/{deployment}`. При конфликте ревизий (409) перечитайте состояние. Для `/metrics` нужен отдельный `METRICS_TOKEN`.
