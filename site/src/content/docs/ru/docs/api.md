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
- `GET /device/chunks/{hash}` возвращает блок или неизменяемый бинарный патч. До установки проверьте подпись релиза, область действия, срок, номер и хеши всех файлов и блоков.
- У подписанного бандла Hermes поля `files[].sizes` и `patchHashes` помогают выбрать способ загрузки. Доверяйте только `ota.bsdiff` из проверенной подписи. В каждой из четырёх возможных записей есть `base` (SHA-256 базы), `size` и либо `hash` (SHA-256 патча), либо `inline` (один патч до 192 байт в Base64). Проверяйте базу, патч и итоговый файл. Если патч применить нельзя, используйте `chunks`.
- При загрузке релиза сохраните `packageInfo.bsdiff` с патчами в Base64 в порядке подписи, пропуская встроенный патч. Лимит каждого внешнего патча — 1 МиБ, всего поля JSON — 6 МиБ. На прокси управления предусмотрите 257 МиБ для ZIP до 250 МиБ, поля JSON и служебных данных multipart.
- `POST /device/events` принимает события запуска, загрузки и эксперимента. Отчёт не подтверждает личность.

## Подписанный ответ [#signed-resolve]

Для подписанных настроек добавляйте новый случайный `nonce` длиной 16–128 символов из букв латиницы, цифр и `._-`. Проверьте `configProof.signature` закреплённым ключом RSA (RS256) по байтам UTF-8 строки ниже. Сохраните порядок ключей. Отклоняйте просроченные подписи и сроки свыше 330 секунд с учётом расхождения часов.

```js
const meta = update && [update.label, update.proof, update.isMandatory, update.description];
const message = JSON.stringify(['now-config-v1', expires, request, values, meta])
  .replace(/[^\x20-\x7e]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
```

## API управления [#management-api]

`GET /management/me` возвращает `deviceServer` и открытый ключ конфигурации. `POST /management/projects/{projectId}/signing` принимает ревизию проекта `revision` и массив `keys` с одной или двумя парами `appId` и `publicKey`. Только администратор может зарегистрировать первые ключи для приложений со Staging без подписи и релизов. Запись проходит одной транзакцией. При конфликте запросите новый план.

Для закрытых маршрутов `/management/` передайте [ключ с ограниченными правами](/ru/docs/access/) в `Authorization: Bearer <token>`. Путь окружения начинается с `/management/apps/{app}/deployments/{deployment}`. При конфликте ревизий (409) перечитайте состояние. Для `/metrics` нужен отдельный `METRICS_TOKEN`.

Для подписанного релиза используйте `GET /management/apps/{app}/deployments/{deployment}/recovery?label=v1&days=7&group=affected&page=1`. Обязательная метка определяет область действия коротких кодов. Отчёт о [восстановлении](/ru/docs/admin/#recovery-after-a-failure) объединяет сообщения одной установки до разбивки по страницам. Счётчики относятся ко всему периоду. Одна установка может попасть в `delivery` и `launch`. Значение `recovered` равно сумме `same` и `newer`.

При автоматической доставке SDK добавляет к событию `rejected` поля `delivery` (`waiting` или `exhausted`) и `reason` из фиксированного списка. С `once: true` сервер учитывает сообщение каждого типа один раз на установку и релиз. Без этих полей этап отклонённой попытки неизвестен.
