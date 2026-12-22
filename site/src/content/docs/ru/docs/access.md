---
title: Доступ и ротация ключей
description: Разделите доступ оператора, ревьюера и CI. Закрепите открытые ключи и настройте их ротацию.
---

## Личные ключи [#personal-keys]

Используйте начальный ключ только для настройки доступа. Выдайте отдельный ключ каждому сотруднику и сервису. Сохраните полученные секреты в защищённом месте. Те же роли можно назначать через [корпоративный вход](/ru/docs/identity/).

| Роль | Доступ |
| --- | --- |
| `viewer` | Просмотр окружений и аналитики |
| `operator` | Выпуск, настройки и раскатка |
| `approver` | Проверка чужих изменений |
| `ci` | Выпуск в заданной области без одобрения и управления ключами |
| `admin` | Управление всем сервером |

```sh
kivri keys create operator --role operator \
  --scope '{"app":"Wallet-iOS","deployments":["Staging","Production"]}'
kivri keys create reviewer --role approver \
  --scope '{"app":"Wallet-iOS","deployments":["Staging","Production"]}'
kivri keys create build --role ci \
  --scope '{"app":"Wallet-iOS","deployments":["Staging","Production"]}'
```

Добавьте `teams` для ограничения публикации модулей или голосования владельцев. Финальному ревьюеру нужен доступ ко всему окружению. Команда `keys rotate` сразу отзывает старый ключ.

### Экспорт журнала аудита [#export-audit-records]

Используйте учётную запись без ограничений по приложениям и независимое хранилище. Прерванный экспорт продолжается в сторону старых записей. Удаляйте дубли по ID.

```sh
kivri audit --limit 500 --export audit.ndjson
kivri audit --export audit.ndjson --resume
kivri audit --after "$PREVIOUS_NEWEST_ID" --export recent.ndjson
```

## Проверка подписи настроек [#pin-configuration-responses]

Создайте отдельную пару ключей RSA вне приложения через `kivri keygen --out ~/.config-keys`. Подключите закрытый PEM только для чтения по пути `CONFIG_SIGNING_KEY_FILE` или передайте `CONFIG_SIGNING_KEY_BASE64`. Сверьте отпечаток открытого ключа по независимому каналу и передайте путь к открытому PEM через `init --config-public-key`.

После обновления клиентов включите `REQUIRE_SIGNED_CONFIG=true`. Для каждого запроса нужен новый nonce. Подпись настроек действует пять минут. [Обновляйте значения](/ru/docs/settings-review/#refresh-on-active-devices) заранее.

## Ротация ключа релизов [#rotate-a-release-key]

До переключения выпустите сборку с обоими ключами. Для плановой ротации используйте `--keep-previous`. После перехода отзовите старый ключ и уберите из следующей сборки. При утечке исключите пересечение, выпустите сборку с новым доверенным ключом и runtime. Сервер не может отозвать встроенный ключ.

```sh
kivri app signing Wallet-iOS --public-key next.pem --keep-previous
```

Только после перехода клиентов на новый ключ отзовите предыдущий.

```sh
kivri app signing Wallet-iOS --retire-previous
```

Для настроек передайте `init --previous-config-public-key old.pem` вместе с новым основным ключом. После перехода смените ключ подписи на сервере и удалите старый из следующей сборки.
