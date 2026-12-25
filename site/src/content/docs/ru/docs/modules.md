---
title: Переход от бандла к модулям
description: Решите, когда командам нужны отдельные версии и права на согласование.
---

Если приложением занимается одна команда, достаточно [подписанных OTA](/ru/docs/signed-ota/). С модулями команды подписывают свои части, а сборщик приложения — проверенный набор целиком. Раскатка, запуск и восстановление действуют на весь набор. Модули получают права приложения.

## Выборочный откат [#try-a-selective-rollback]

После [локальной установки](/ru/docs/signed-ota/#run-the-local-demo) запустите `npm run demo:console`. Откройте адрес из терминала и войдите по ключу `operator` из временного файла. Сравните v3 и v4 в разделе **Аналитика → Модули**. Training вернулся к 1.0.0, а Progress остался на 1.1.0. Для завершения нажмите Ctrl+C. Вариант без браузера — `npm run demo:modules`.

## Существующий runtime [#adopt-an-existing-runtime]

Выберите `bundle`, чтобы сохранить совместимую подписанную сборку. Завершите или приостановите раскатку, закройте ожидающие проверки и зарегистрируйте runtime с ключами команд в Staging. CI собирает бандл из точных версий подписанных исходников. Сохраните данные для воспроизведения сборки. **После регистрации согласование модулей обязательно** для новых релизов этого runtime.

## Раздельная доставка [#opt-into-separate-delivery]

Для `split` выпустите новую сборку с отдельным runtime и версией контракта хоста. Используйте обычный JS из Metro, модули CommonJS и встроенные резервные экраны. Оставьте нативные зависимости в хосте. Закрепите доверенные ключи через [проверенную политику](/ru/docs/module-release/#1-register-trusted-keys).

Используйте [CLI](/ru/docs/cli/#install-and-log-in) и SDK версии 1.0.0. После установки пересоберите нативное приложение.

```sh
npm install --ignore-scripts --save-exact @kivri/react-native-sdk@1.0.0
kivri init Wallet-iOS Staging -p ios -t 2.0.0 --runtime ios-split-1 \
  --policy @policy.json \
  --server https://updates.example.org --deployment-key="$IOS_STAGE_KEY" \
  --public-key "$RELEASE_PUBLIC_PEM" --config-public-key "$CONFIG_PUBLIC_PEM"
```

Зарегистрируйте маршруты один раз через [клиент SDK](/ru/docs/sdk/). Подтверждайте запуск только после проверки критичных экранов.

```tsx
import React from 'react';
import { Text, View } from 'react-native';
import { moduleScreen } from '@kivri/react-native-sdk/react';
import { LocalTraining } from './LocalTraining';

const host = client?.modules({ react: React, 'react-native': { Text, View } });
const Training = host ? moduleScreen(host, 'training', LocalTraining) : LocalTraining;
```

## Ограничения [#operating-limits]

До 32 модулей по 8 МиБ, до 32 МиБ для входного файла хоста, 48 МиБ для собранного файла и 512 КиБ для подписанного графа. [Выпуск и откат модуля](/ru/docs/module-release/).
