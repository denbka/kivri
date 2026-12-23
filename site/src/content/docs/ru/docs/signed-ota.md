---
title: Подписанные OTA-обновления
description: Запустите демо, затем подпишите и доставьте обновление JavaScript в приложение React Native.
---

## Локальный запуск [#run-the-local-demo]

В чистой копии проекта с Node 24 выполните команды ниже. Демо само создаст временные ключи и базу. Телефон и Docker не нужны.

```sh
git clone https://github.com/madreir/kivri.git
cd kivri
npm ci --ignore-scripts
npm ci --ignore-scripts --prefix sdk
npm run demo
```

SDK сразу получит флаг, а бандл скачает только после одобрения. Демо имитирует перезапуск и подтверждает успешный старт. Для [локального демо Console](/ru/docs/modules/#try-a-selective-rollback) запустите `npm run demo:console`. Чтобы проверить обновление на iOS или Android, запустите [пример приложения](/ru/docs/sdk/#sample-app).

## Сервер и ключи [#server-and-keys]

[Запустите сервер](/ru/docs/server/) с `STRICT_DELIVERY=true`. [Подключите CLI](/ru/docs/cli/) от имени администратора. Создайте по приложению для каждой платформы и отдельное окружение для каждого этапа выпуска.

```sh
kivri keygen Wallet-iOS
kivri app add Wallet-iOS
kivri app signing Wallet-iOS --public-key ~/.kivri/keys/Wallet-iOS/codepush-public.pem
kivri deployment add Wallet-iOS Staging
kivri deployment add Wallet-iOS Production
```

[Настройте SDK](/ru/docs/sdk/) с ключом окружения Staging, открытым ключом PEM и runtime `ios-42`. Для конфигурации нужен [отдельный ключ](/ru/docs/access/#pin-configuration-responses). Перед первой доставкой установите нативную сборку Release.

В текущей версии из исходников штатная нативная сборка также сохраняет [локальную базу Hermes](/ru/docs/cli/#hermes-patches) для первого обновления.

## Выпуск и откат [#release-and-rollback]

В корне приложения один раз привяжите проект. CLI найдёт ключ, созданный для `Wallet-iOS`. Если ключ уже был, [укажите путь к нему при привязке](/ru/docs/cli/#push-a-signed-update).

```sh
kivri link Wallet -p ios
```

Измените JavaScript и отправьте обновление с [ключом CI для этого окружения](/ru/docs/access/). Укажите версию установленного приложения или опустите её, чтобы взять версию из профиля. Для проверки без загрузки ZIP добавьте `--preview`.

```sh
kivri push Wallet 1.0.0
kivri ls Wallet-iOS Staging --json
```

Если вы не меняли режим доставки, откройте приложение, дождитесь загрузки и перезапустите его. Проверьте метку релиза в [аналитике](/ru/docs/admin/). Если приложение не подтвердит пробный запуск, при следующем старте вернётся рабочая версия.

Для остановки доставки используйте ключ оператора. В `LABEL` укажите метку проблемного релиза. Подписанный откат создаёт новый релиз с большим номером `sequence`. При том же ключе CLI сохраняет проверенное описание патчей целевого выпуска. С `--source-public-key` для смены ключа SDK использует блоки.

```sh
kivri patch Wallet-iOS Staging "$LABEL" --disabled
```

Например, после неудачного v2 подставьте в `TRUSTED_HASH` сохранённый хеш v1.

```sh
kivri rollback Wallet-iOS Staging --target v1 \
  --expected-hash "$TRUSTED_HASH"
```

Для [раскатки в Production](/ru/docs/rollout/) добавляйте при подписи `--allow-deployments Production` только при общем runtime, общей зоне доверия и совместимых настройках приложения. Иначе подпишите отдельную сборку.

## Аудитория и флаги [#targeting-and-flags]

Ограничьте аудиторию по атрибутам установки или поменяйте [флаг](/ru/docs/flags/) независимо от релиза. Должны совпасть все атрибуты, для каждого достаточно одного значения. Не используйте их для авторизации.

Укажите в `LABEL` метку активного релиза.

```sh
kivri patch Wallet-iOS Staging "$LABEL" --audience '{"country":["FR","IT"]}'
```
