---
title: SDK для React Native
description: Установите нативный загрузчик, подтвердите успешный старт и выберите время загрузки обновлений.
---

## Первый бандл из Console [#first-bundle-from-console]

Подготовьте Node 24, CocoaPods и инструменты Android. Возьмите Console, сервер, CLI и SDK из одной копии репозитория. Используйте временные симулятор и эмулятор. Для одной платформы добавьте к последней команде `-- ios` или `-- android`.

```sh
npm ci --ignore-scripts
npm ci --ignore-scripts --prefix sdk
npm ci --ignore-scripts --prefix example
npm run demo:project
```

Откройте напечатанный адрес Console. Возьмите ключ из указанного файла. Создайте **Timer** с iOS и Android. Во втором терминале перейдите в каталог **Release project**. Временный CLI уже авторизован. В обзоре проекта скопируйте и выполните команды **План**, затем **Подключить SDK**. Оставьте проверку при запуске включённой.

Введите `build` в терминале демо. Нужны по одному запущенному симулятору iOS и эмулятору Android без установленного таймера. Если целей несколько, перед запуском демо задайте `KIVRI_IOS_SIMULATOR` с UDID симулятора и `ANDROID_SERIAL` с серийным номером эмулятора. Стенд соберёт и откроет Release-приложения и перенаправит локальный порт Android. Для ручной сборки раскройте инструкции рядом с каждой платформой.

Дождитесь **25:00** на каждом устройстве и обеих проверок SDK в обзоре. Введите `update` в терминале демо. Изменится только временная копия `src/session.json`. В каталоге **Release project** выполните обе команды выпуска из обзора и подтвердите Staging для каждой платформы.

После публикации введите `open` в терминале демо. При ручной сборке полностью закройте и снова откройте приложения сами. Проверьте зелёный таймер **15:00** и метку `v1`. Если загрузка заняла больше двух секунд, откройте приложения ещё раз. Сверьте оба подтверждения запуска через `stats`.

После подтверждения v1 на обеих платформах введите `second`. Через [Новый бандл](/ru/docs/rollout/#manual-rollout-in-console) отправьте v2 на 5 % в Staging для каждой платформы. После каждого изменения вводите `open` и `stats`. В обзоре расширьте долю до 25 %, 50 %, 75 % и 100 %. Вне выборки останется **15:00**. При 100 % проверьте **45:00** и `v2` на обоих устройствах. В релизах откатите каждое приложение до v1. Повторите `open` и проверьте **15:00** под меткой `v3`.

Команда `quit` удалит стенд и настроенный им проброс порта Android. Тестовые приложения удалите отдельно.

После `ready()` метод `client.getConfirmedLabel()` возвращает метку подтверждённого OTA-релиза. До подтверждения и для встроенного бандла результат равен `undefined`. Загрузка следующего обновления метку не меняет.

## Проверка сбоя запуска [#failed-launch-drill]

Создайте новый локальный проект этой командой. Повторите подключение, `build` и `update` из инструкции выше.

```sh
npm run demo:project -- both --recovery
```

Временная копия таймера подбирает новые тестовые идентификаторы для первых 5 % обоих релизов. Загрузите v1 на паузе, выберите **Запустить по плану** в каждом Staging и введите `open`. Проверьте **15:00**. Через минуту дождитесь 100 % на обеих платформах. Вместо `second` введите `broken`. Загрузите оба бандла v2 на паузе и запустите их планы. Введите `open` для тестового экрана без `ready()`, затем ещё раз `open` для возврата к v1. Сверьте `stats`, [автостоп](/ru/docs/rollout/#start-paused-and-monitor-a-stage) на 5 % и отчёт **Восстановление**. Завершите через `quit`. Порог в одно устройство предназначен только для этого стенда.

## Сбой после ready() [#after-ready]

Подтверждённый бандл остаётся на устройстве после перезапуска. Если позже перестал работать важный сценарий, вызовите `void client.reportRuntimeFailure()` в обработчике ошибки. При подключении через `withNowPush` получите функцию в компоненте приложения и передайте её обработчику.

```tsx
import { useReportRuntimeFailure } from '@kivri/react-native-sdk/react';

function Checkout() {
  const reportFailure = useReportRuntimeFailure();
  return <CheckoutBoundary onError={reportFailure}><PaymentScreen /></CheckoutBoundary>;
}
```

Метод вызывается без аргументов. SDK передаёт метку подтверждённого OTA-релиза без сообщения об ошибке и стека. Значение `true` означает, что отчёт сохранён для отправки. При потере сети возможен повтор при следующем запуске или синхронизации. До `ready()`, для встроенной версии и при повторном вызове на этом клиенте результат равен `false`. Если процесс завершился до отправки и сохранения отчёта, такого сигнала нет. Оставьте внешний мониторинг падений и сообщайте только о критических сбоях.

```sh
npm run demo:project -- both --after-ready
```

Запустите [сценарий с таймером](#failed-launch-drill) для нового проекта командой выше. После `broken` откройте v2 и проверьте **45:00**. Через 15 секунд после подтверждения произойдёт ошибка отрисовки. Каждая платформа отправит отчёт, и сработает [автостоп](/ru/docs/rollout/#start-paused-and-monitor-a-stage). При перезапуске останется v2. Подпишите откат до v1 в каждом Staging, затем введите `open` и проверьте **15:00 · v3**. Откройте **Восстановление для v2**.

## Новая архитектура React Native [#react-native-new-architecture]

SDK `@kivri/react-native-sdk` работает на iOS и Android через слой совместимости нативных модулей. Используйте сборку Release. В Debug обновления отключены. [Старые клиенты CodePush](/ru/docs/quick-start/) используют отдельный протокол.

## Пример приложения [#sample-app]

В `example/` есть таймер на React Native 0.87.1. На нём можно проверить подписанное обновление и откат. Подготовьте Node 24 и среду сборки React Native. В корне проекта выберите `ios`, `android` или `both`.

```sh
npm ci --ignore-scripts
npm ci --ignore-scripts --prefix sdk
npm ci --ignore-scripts --prefix example
npm run demo:example -- both
```

Команда создаст временную копию приложения, локальный сервер со строгой доставкой и отдельные ключи подписи. Оставьте процесс запущенным. Во втором терминале перейдите в каталог из строки **Release project**. Используйте тестовый симулятор или эмулятор.

- **iOS** — выполните `(cd ios && pod install) && npm run ios:release`.
- **Android** — выполните напечатанную команду `adb reverse`, затем `npm run android:release`.

Когда увидите **25:00**, введите `ios` или `android` в первом терминале. Нажмите **Проверить обновления**. После проверки подписи полностью закройте и снова откройте приложение. Таймер станет зелёным и покажет **15:00**. Повторите для **45:00**, затем для подписанного отката к **15:00**. Команда `stats` покажет отчёты о запусках. На Android закройте проброс командой `adb reverse --remove tcp:PORT`, подставив напечатанный порт. Введите `quit`, чтобы удалить временные данные сервера, ключи и копию проекта.

У исходного примера пустой профиль, таймер работает без сети. Для своего сервера выполните шаги ниже. Если SDK уже установлен, пропустите `--sdk`.

## Подключение проекта [#connect-a-native-project]

[Создайте окружение](/ru/docs/signed-ota/#server-and-keys). Установите [CLI](/ru/docs/cli/#install-and-log-in) и перейдите в корень приложения React Native. Задайте публичный идентификатор окружения в `IOS_STAGE_KEY` и путь к открытому ключу конфигурации в `CONFIG_PUBLIC_PEM`. Подставьте адрес для устройств.

Для подписанных настроек сначала [задайте ключ на сервере](/ru/docs/access/#pin-configuration-responses). Если запустили минимальный локальный сервер, уберите `--config-public-key "$CONFIG_PUBLIC_PEM"`. Тогда настройки защищает только HTTPS.

На машине, где запускали `kivri keygen Wallet-iOS`, команда `init` найдёт открытый ключ релиза. В остальных случаях добавьте `--public-key "$RELEASE_PUBLIC_PEM"` с путём к открытому ключу.

Установите [`@kivri/react-native-sdk`](https://www.npmjs.com/package/@kivri/react-native-sdk) из npm. Если используете [архив с GitHub](https://github.com/madreir/kivri/releases/tag/v0.3.0), сверьте контрольную сумму `kivri-react-native-sdk-0.3.0.tgz` с `SHA256SUMS` и укажите в команде установки путь к архиву вместо имени и версии пакета.

При обновлении с 0.1.0 удалите прежнюю зависимость SDK перед установкой `@kivri/react-native-sdk`. Обновите импорты, включая точку входа `/react`, переустановите pods для iOS и пересоберите нативные приложения. Сохраните ключи окружения и подписи.

```sh
npm install --ignore-scripts @kivri/react-native-sdk@0.3.0
kivri init Wallet-iOS Staging -p ios -t 1.0.0 --runtime ios-42 \
  --server https://updates.example.org --deployment-key="$IOS_STAGE_KEY" \
  --config-public-key "$CONFIG_PUBLIC_PEM"
(cd ios && pod install)
```

С `--dry-run` проверьте изменения в `nowpush.config.json` и загрузчике Swift или Kotlin. Для Android повторите `init` с `-p android`, своим приложением, ключами и runtime. Проверьте нестандартный загрузчик вручную, запустите [doctor](/ru/docs/doctor/) и пересоберите приложение. Изменения нативного кода требуют нового runtime и сборки.

## Подключение React 18+ [#connect-react-18]

Создайте один клиент на среду JS. В `getInstallationId` возвращайте сохранённый случайный ID установки. Подставьте свой `Screen` и задайте `healthy` только после того, как первый рабочий экран загрузит локальные данные.

```tsx
import { useEffect, useState } from 'react'
import { NativeModules, Platform } from 'react-native'
import {
  createNativeClient, useOTA, useFeatureFlag, useRemoteConfig,
} from '@kivri/react-native-sdk/react'
import config from './nowpush.config.json'

const startup = createNativeClient(config, {
  platform: Platform.OS,
  debug: __DEV__,
  module: NativeModules.NowPush,
  installationId: getInstallationId,
}).catch(() => null)

function Home({ healthy }: { healthy: boolean }) {
  const [client, setClient] = useState<Awaited<typeof startup>>(null)
  useEffect(() => { void startup.then(setClient) }, [])
  const updates = useOTA(client, healthy)
  const enabled = useFeatureFlag(client, 'newHome', false)
  const title = useRemoteConfig(client, 'welcome', 'Welcome',
    value => typeof value === 'string' && value.length <= 80)

  return <Screen title={title} enabled={enabled} retry={updates.sync} />
}
```

## Восстановление при запуске [#launch-recovery]

По умолчанию `useOTA` вызывает `ready()`, затем `sync()`. Следующий холодный старт запускает проверенное обновление. Если процесс завершится до подтверждения, при следующем запуске загрузится последний рабочий или встроенный бандл. Принудительное закрытие тоже считается сбоем. Нижняя граница `sequence` сохраняется.

## Когда загружать обновления [#delivery-timing]

Для доставки при первом открытии добавьте `--delivery push,startup,foreground` к `init` с новым runtime, пересоберите приложение и используйте корневой компонент ниже во всех бандлах. Можно выбрать часть параметров. Для сгенерированного загрузчика Android нужны Hermes и новая архитектура React Native.

- `push` готовит проверенное обновление в фоне. Сигнал может не прийти.
- `startup` проверяет кеш и даёт сети до **двух секунд**, включая одновременную загрузку по push. Инициализация и перезапуск JS занимают дополнительное время.
- `foreground` завершает долгую загрузку и проверяет обновления при активации и каждые три минуты работы. Поздний патч дождётся перезапуска. Без этой опции запрос при старте прервётся по тайм-ауту.

```tsx
import { useEffect, useState } from 'react'
import { AppState, NativeModules, Platform } from 'react-native'
import { createNativeClient, useLaunch, useOTA } from '@kivri/react-native-sdk/react'
import config from './nowpush.config.json'

const startup = createNativeClient(config, {
  platform: Platform.OS,
  debug: __DEV__,
  module: NativeModules.NowPush,
  installationId: getInstallationId,
  onError: recordLocalError,
}).catch(error => {
  recordLocalError(error)
  return null
})

export function Root() {
  const [client, setClient] = useState<Awaited<typeof startup>>()
  const [healthy, setHealthy] = useState(false)
  useEffect(() => { void startup.then(setClient) }, [])

  const opened = useLaunch(client, AppState)
  useOTA(client, opened && healthy, AppState)
  if (!opened) return null
  return <App onUsable={() => setHealthy(true)} />
}

export async function onPushData(data: unknown) {
  const client = await startup
  await client?.handlePush(data)
}
```

Разместите навигацию в `App`. Реализуйте локальный обработчик `recordLocalError`. Вызывайте `onUsable` после готовности экрана. С `delivery` хук `useOTA` подтверждает запуск без обязательной загрузки. `--delivery none` отключает автоматические запросы и сохраняет загрузчик. Пропуск параметра сохраняет текущие настройки.

Когда тот же клиент JavaScript завершает автоматическую загрузку, `useOTA` возвращает `staged`. Покажите метку релиза в `result.label`, объём загрузки в `result.bytes` и число сэкономленных байтов в `result.saved`. Текущий экран остаётся открытым. Вне React подпишитесь через `const stop = client.onStaged(listener)`. Обработчик сразу получит последний результат, если этот клиент уже подготовил обновление автоматически. Для отписки вызовите `stop()`. Событие подтверждает только подготовку пакета. Ручной `sync()` возвращает собственный результат.

### Тихие push-уведомления [#connect-a-silent-push]

В [обработчике push](/ru/docs/notifications/#silent-update-hints) дождитесь `onPushData(message.data)`. Передавайте только `{"type":"nowpush.update"}`. В фоне нельзя начинать пробный запуск и вызывать `ready()`. Проверьте старт без сети, медленную загрузку и прерывание запуска на обеих платформах.

### Результат доставки [#delivery-outcomes]

SDK учитывает автоматические попытки при включённом `startup`. Если push не пришёл, дополнительного ожидания нет. SDK использует уже начатую загрузку патча или блоков. После двух секунд приложение может открыться, пока загрузка продолжается. Если проверенный патч готов позже, он запустится при следующем видимом холодном старте.

Сбой доставки возможен, когда известен релиз и две попытки при разных открытиях не дали готового патча. Повторный push, фоновый опрос, истечение двух секунд или молчание устройства сами по себе сбоем не считаются. Для нового предложения отсчёт начинается заново. Неудачный пробный запуск учитывается отдельно и по-прежнему приводит к откату.

С `delivery` SDK повторяет отправку до шести сообщений по порядку после готовности экрана. Очередь привязана к профилю и установке. Если процесс остановился до записи, закончилось место или устройство не вернулось в сеть, в истории возможны пропуски. Текст исключения не отправляется. См. [восстановление](/ru/docs/admin/#recovery-after-a-failure).

## Подписанные настройки без React [#signed-settings-without-react]

Используйте [закреплённый ключ конфигурации](/ru/docs/access/#pin-configuration-responses) и постоянный случайный ID установки. Этому примеру для Node не нужно нативное хранилище. [Обновляйте настройки](/ru/docs/settings-review/#refresh-on-active-devices) отдельно от кода.

```js
import { verify } from 'node:crypto'
import { createClient } from '@kivri/react-native-sdk'

const client = createClient({
  server: 'https://updates.example.org',
  deploymentKey,
  clientUniqueId: installationId,
  appVersion: '1.0.0',
  configPublicKey: pinnedPem,
  verifyConfig: async (key, message, signature) =>
    verify('sha256', Buffer.from(message), key, Buffer.from(signature, 'base64')),
})

await client.refresh({ tier: 'pro' })
const showPreview = client.flag('routePreview', false)
await client.flush()
```

## Hermes и холодный старт [#hermes-and-cold-starts]

Новая нативная сборка с [CLI и SDK одной версии](/ru/docs/cli/#hermes-patches) может получить бинарный патч уже при первом OTA. Встроенный или последний подтверждённый бандл подходит только при совпадении SHA-256. Для [хоста с раздельными модулями](/ru/docs/modules/) нужен обычный JavaScript из Metro.

## Повторное использование блоков [#block-reuse]

SDK сравнивает размер патча с объёмом блоков, которых нет в кеше. Если патч недоступен, повреждён или несовместим, SDK скачивает проверенные блоки в рамках той же попытки. Ресурсы по-прежнему передаются блоками. Если переиспользовать нечего, может потребоваться весь пакет.

При быстром обновлении на старте отчёт о загрузке отправляет новый экземпляр приложения после перезапуска JS. Успешный запуск подтверждает только `ready`. В `bytes` попадают данные патча и блоков, включая патч внутри подписанного ответа. `saved` равен размеру собранных файлов за вычетом этих байтов, минимум ноль. Служебный трафик в счётчики не входит.

В локальном тесте первого обновления мы изменили таймер примера с 25 до 26 минут. На симуляторе iOS **патч в 6 035 байт** восстановил бандл Hermes размером 1 468 892 байта. На эмуляторе Android понадобилось **4 866 байт** при размере бандла 1 175 260 байт. Ответ проверки обновления занял ещё 3 696 и 3 354 байт соответственно. Размеры зависят от приложения и сборки.
