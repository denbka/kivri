---
title: Одобрение и поэтапная раскатка
description: Начните с 1 %, проверьте стабильность запуска и при необходимости остановите доставку.
---

Для `Production` и `Prod` по умолчанию требуется независимое одобрение. Для своего окружения включите защиту через `kivri protection Wallet-iOS Live --set true`. Для [модулей](/ru/docs/module-release/) также нужны голоса владельцев.

## Пробный выпуск [#ship-a-canary]

[Подпишите пакет для обоих окружений](/ru/docs/signed-ota/#release-and-rollback). В `STAGED_HASH` укажите проверенный `packageHash`. Замените `v1` новой меткой Production.

```sh
kivri promote Wallet-iOS Staging Production --expected-hash "$STAGED_HASH" --rollout 1
kivri rollout Wallet-iOS Production v1 --set \
  '{"enabled":true,"intervalMinutes":30,"minDevices":50,"failurePercent":2}'
kivri ls Wallet-iOS Production --json
```

Другой сотрудник проверяет хеш, область действия подписи, охват и текущую ревизию. Вместо `2` укажите эту ревизию. При HTTP 409 заново откройте релиз перед решением.

```sh
kivri review Wallet-iOS Production v1 approve --revision 2
kivri analytics Wallet-iOS Production --days 7 --json
```

## Этапы раскатки [#read-the-stages]

По умолчанию охват растёт от **1 до 5, 25, 50 и 100 %**. В примере для перехода нужны 30 минут и отчёты от 50 установок. Один сбой из 50 достигает порога 2 %, и обработчик остановит доставку при следующей проверке. Мониторинг продолжается при 100 %. Изменение плана возвращает на первый этап.

## Ограничение автоматической раскатки [#limit-automatic-expansion]

Добавьте `"autoLimit":5` в план. Перед **каждым** переходом выше 5 % независимый ревьюер сверяет внешний мониторинг и подтверждает текущую ревизию. Подтверждение действует 15 минут. [Защита от регрессий](/ru/docs/regression/) остаётся активной.

```sh
kivri ls Wallet-iOS Production --json
kivri rollout Wallet-iOS Production v1 confirm --revision 4
```

## Остановка и откат [#stop-or-recover]

`kivri patch Wallet-iOS Production v1 --disabled` сразу прекратит новые предложения. Уже загруженный код может запуститься. [Подписанный откат](/ru/docs/signed-ota/#release-and-rollback) в Production требует нового одобрения. Сверяйте отчёты устройств с независимым мониторингом.
