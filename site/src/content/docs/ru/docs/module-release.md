---
title: Выпуск одного модуля
description: Подпишите модуль команды, согласуйте набор и откатите одну версию.
---

В примере [раздельной доставки](/ru/docs/modules/) используется новый runtime. Выдайте [отдельные учётные записи](/ru/docs/access/) авторам, владельцам и финальному ревьюеру. Разделите ключи команд, приложения и конфигурации.

## 1. Регистрация ключей [#1-register-trusted-keys]

От имени администратора сохраните `policy.json` с проверенным открытым PEM команды. Храните согласованную копию в CI. Платформа, режим и контракт фиксируются для runtime.

```json
{
  "platform": "ios",
  "mode": "split",
  "contract": "1.0.0",
  "hostTeam": "platform",
  "modules": {
    "training": { "team": "practice", "publicKey": "TEAM_PUBLIC_PEM" }
  }
}
```

```sh
kivri module policy Wallet-iOS Staging --runtime ios-split-1 \
  --policy @policy.json --revision 0
kivri module ls Wallet-iOS Staging
kivri module status Wallet-iOS Staging --runtime ios-split-1
```

## 2. Подпись модуля командой [#2-sign-the-team-artifact]

Подготовьте `training.js` в формате CommonJS. Подпишите его в задании команды и загрузите ключом с ограниченными правами. Версия и подпись неизменны. Укажите диапазоны зависимостей в `--requires`.

```sh
kivri module publish Wallet-iOS Staging training --runtime ios-split-1 \
  --policy @policy.json --file training.js --version 1.0.0 \
  --requires '{"host":"^1"}' -k "$PRACTICE_PRIVATE_PEM" --out training.json
kivri module upload Wallet-iOS Staging --runtime ios-split-1 \
  --policy @policy.json --artifact @training.json
```

## 3. Проверка и подпись набора [#3-check-and-sign-the-complete-set]

```sh
kivri module plan Wallet-iOS Staging --runtime ios-split-1 \
  --set '{"training":"1.0.0"}' --out lock.json
```

В `lock.json` сверьте одобренную основу, хеш политики, точные версии и хеши подписей. Соберите хост в чистом каталоге. Укажите номер выше всех предыдущих выпусков, включая отклонённые.

```sh
kivri module release Wallet-iOS Staging --runtime ios-split-1 \
  --policy @policy.json --lock @lock.json --input build/host \
  -t 2.0.0 --sequence 1 --rollout 5 -k "$KEY_FILE" --out update.zip
```

Для `bundle` публикуйте подписанные хеши исходников. Сохраните точные исходники в CI. Передайте итоговый бандл и `--sources @paths.json` с путём к исходному файлу каждого модуля.

## 4. Согласование и раскатка [#4-review-and-roll-out]

Выполните `kivri upload Wallet-iOS Staging update.zip` с файлом метаданных рядом. Нужны голоса всех затронутых владельцев, включая команду хоста при первом выпуске. Последним голосует отдельный ревьюер. В примере три разных участника. Перед каждым голосом уточняйте ревизию релиза.

```sh
kivri module approve Wallet-iOS Staging v1 --runtime ios-split-1 \
  --team practice --revision 1
kivri module approve Wallet-iOS Staging v1 --runtime ios-split-1 \
  --team platform --revision 2
kivri review Wallet-iOS Staging v1 approve --revision 3
```

## 5. Откат одного модуля [#5-roll-back-one-module]

Завершите или приостановите раскатку. Для отката возьмите из v1 только `training`. Остальные версии останутся из последнего одобренного набора.

```sh
kivri module plan Wallet-iOS Staging --runtime ios-split-1 \
  --name training --label v1 --out rollback.json
```

Для локального экрана используйте `--set '{"training":null}'`, если позволяют зависимости. Повторите подпись с `--lock @rollback.json` и большим номером, затем заново соберите одобрения. Для каждого окружения нужен свой план.
