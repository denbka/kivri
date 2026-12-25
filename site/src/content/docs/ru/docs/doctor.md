---
title: Диагностика CLI и AWS KMS
description: Проверьте нативный загрузчик, runtime и открытые ключи до подписи.
---

Выполните из корня приложения. Укажите пути к открытым ключам PEM. С `--strict` предупреждения считаются ошибками. Нестандартные загрузчики и подстановку версий при сборке проверьте вручную.

```sh
kivri doctor
kivri doctor Wallet-iOS Staging -p ios -t 1.0.0 --runtime ios-42 \
  --public-key "$RELEASE_PUBLIC_PEM" --config-public-key "$CONFIG_PUBLIC_PEM" \
  --strict --json
```

При неоднозначной версии сравните [готовое приложение](/ru/docs/fingerprint/#built-version) с профилем. `doctor` не запускает сборочные скрипты или [установленный загрузчик](/ru/docs/sdk/#installed-version).

## Локальная проверка пакета [#validate-a-package-locally]

Положите `main.jsbundle` или `index.android.bundle` и ресурсы в `prepared`. Используйте [ключ подписи приложения](/ru/docs/cli/#signing-keys) за пределами проекта. Проверьте `packageHash`, `signingKeyId` и предупреждения. Временный ZIP удалится.

```sh
kivri push Wallet-iOS 1.0.0 --input ./prepared --offline --json
```

## Проверка аудитории [#preview-a-rollout]

До загрузки проверьте аудиторию через [предпросмотр на сервере](/ru/docs/preview/).

## Подпись через AWS KMS [#sign-with-aws-kms]

Используйте AWS CLI v2 с правами `kms:GetPublicKey` и `kms:Sign` на отдельный ключ подписи RSA. Зарегистрируйте открытый ключ и закрепите его в приложении. В `KEY_ARN` укажите полный ARN ключа. Уберите `CODEPUSH_PRIVATE_KEY_PATH` и `-k`.

**`--allow-kms-sign` выполняет реальную подпись даже при пробном запуске.** Параметр несовместим с `--offline`.

```sh
kivri push Wallet-iOS 1.0.0 --input ./prepared --kms-key-id "$KEY_ARN" --dry-run --allow-kms-sign
```

Для подготовки файла отката замените `v41` на проверенную метку. Для подписи требуется доступ к KMS.

Здесь форматы указаны в подписи и совместимы. Если они неизвестны, [проверьте данные](/ru/docs/signed-ota/#saved-data) до добавления `--data-compatible`. Оператору нужен доступ к текущей истории.

```sh
kivri rollback Wallet-iOS Staging --target v41 --kms-key-id "$KEY_ARN" --out rollback.jwt
```
