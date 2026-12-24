---
title: Согласование флагов и настроек
description: Одобрите ревизию, восстановите состояние или включите резервное значение.
---

## Предложение и решение [#propose-and-decide]

По умолчанию `REQUIRE_SETTING_REVIEW=true` действует для всех окружений. Если общее правило явно отключено, администратор может включить согласование для одного окружения. Релизы согласуются отдельно.

```sh
kivri setting-review Wallet-iOS Staging --set true
```

От имени оператора отправьте предложение. Флаг `--require-review` не даст применить правку сразу, если защиту сняли.

```sh
kivri settings Wallet-iOS Staging quickPay --revision 0 --require-review \
  --set '{"kind":"flag","value":true,"fallback":false,"rollout":5,"owner":"payments"}'
kivri setting-history Wallet-iOS Staging quickPay --status pending
```

Другой сотрудник указывает ID предложения в `CHANGE_ID` и проверяет изменения.

```sh
kivri setting-history Wallet-iOS Staging --id "$CHANGE_ID"
```

Одобрите только проверенную ревизию. При HTTP 409 заново запросите и проверьте состояние.

```sh
kivri setting-decide Wallet-iOS Staging "$CHANGE_ID" approve --revision 0
```

## Экстренное отключение [#emergency-fallback]

Отключите текущую ревизию. Это отменит ожидающие правки. При следующем обновлении настроек устройства получат одобренное резервное значение.

```sh
kivri setting-disable Wallet-iOS Staging quickPay --revision 1
kivri setting-history Wallet-iOS Staging quickPay --status disabled --json
```

Для восстановления возьмите из истории ID нужного отключения, укажите его в `DISABLE_ID` и подставьте новую ревизию. Предложение нужно одобрить.

```sh
kivri setting-restore Wallet-iOS Staging quickPay "$DISABLE_ID" \
  --side before --revision 2 --require-review
```

## Обновление в активном приложении [#refresh-on-active-devices]

Подключите хук один раз у корня React. `AppState` приостанавливает опрос в фоне. Интервал по умолчанию — три минуты. Повторные запросы не продлевают [подписанный ответ](/ru/docs/access/#pin-configuration-responses). После истечения срока действуют локальные значения по умолчанию.

```tsx
import { AppState } from 'react-native'
import { useConfigRefresh } from '@kivri/react-native-sdk/react'

useConfigRefresh(client, { appState: AppState, intervalMs: 120000 })
```
