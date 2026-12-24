# @kivri/react-native-sdk

SDK распространяется по [лицензии MIT](LICENSE). Его можно включать в закрытые приложения с сохранением уведомлений из файла `LICENSE`.

Один клиент на среду JS. Для флагов и JSON достаточно `fetch`. Для установки OTA в React Native нужен нативный модуль из этого пакета.

SDK работает с New Architecture через слой совместимости нативных модулей React Native. Локально проверяли RN 0.87.1 с Hermes на симуляторе iOS и эмуляторе Android. Проверяйте Release-сборку с вашим загрузчиком на целевых устройствах.

## Автонастройка и React 18+

Установите [CLI](https://madreir.github.io/kivri/ru/docs/cli/#install-and-log-in), подготовьте [ключи окружения](https://madreir.github.io/kivri/ru/docs/sdk/#connect-a-native-project) и подключите [SDK из npm](https://www.npmjs.com/package/@kivri/react-native-sdk) в корне приложения.

```sh
npm install --ignore-scripts @kivri/react-native-sdk@0.3.0
kivri init Wallet-iOS Stage -p ios -t 1.0.0 --runtime ios-stage-42 \
  --server https://updates.example.org \
  --deployment-key="$IOS_STAGE_KEY" --public-key "$RELEASE_PUBLIC_PEM" \
  --config-public-key "$CONFIG_PUBLIC_PEM"
(cd ios && pod install)
```

Команда настраивает Swift или Kotlin и сохраняет публичные параметры в `nowpush.config.json`. Для Android повторите с его ключом, приложением, версией, `-p android` и новым runtime. После установки SDK можно опустить `--sdk`. Предпросмотр через `--dry-run`, отключение через `init -p ios --disabled`. Пересоберите приложение.

```tsx
import { createNativeClient, useOTA, useFeatureFlag, useRemoteConfig } from '@kivri/react-native-sdk/react'
import config from './nowpush.config.json'

// Один раз на процесс. В Debug и без профиля вернёт null.
const client = await createNativeClient(config, {
  platform: Platform.OS, debug: __DEV__, module: NativeModules.NowPush,
  installationId: getOrCreateRandomInstallationId,
})

// В компоненте, после открытия локальных данных и первого рабочего экрана
const updates = useOTA(client, healthy)
const show = useFeatureFlag(client, 'newHome', false)
const title = useRemoteConfig(client, 'welcome', 'Привет')
```

В режиме по умолчанию, пока клиент загружается, передавайте `null`. Хук `useOTA` (также `useUpdates`) подтверждает запуск, затем вызывает `sync()`. Доступны `status`, `result`, `error` и повторный запрос `sync()`. Хуки настроек отмечают показы после отрисовки. Для подписки без React есть `subscribe` и `getSnapshot`. Опция `configPublicKey` требует подписанного ответа сервера с `CONFIG_SIGNING_KEY_FILE`. При истечении срока действуют локальные значения.

## Доставка до первого экрана

Добавьте `--delivery push,startup,foreground` к `init` с новым runtime для каждой платформы. Пересоберите приложение. Сочетание можно менять в секции платформы в `nowpush.config.json` и доставлять вместе с JS.

```json
{ "delivery": { "push": true, "startup": true, "foreground": true } }
```

- `push` разрешает подготовку по сигналу `{ "type": "nowpush.update" }`. Передайте `message.data` в `await client.handlePush(message.data)` в существующем фоновом обработчике и при открытом приложении. Ошибки обрабатывайте локально. Не вызывайте из фоновой задачи `ready()` или `launch()`.
- Перед первым видимым экраном загрузчик проверяет локальный патч. Если его нет, `startup` даёт сети две секунды на подготовку. Проверенный бандл может начать работу в том же процессе под штатной заставкой. Загрузка React Native и локальная проверка добавляют время.
- `foreground` продолжает медленную загрузку и проверяет обновления в активной сессии, при возврате и каждые три минуты. После появления экрана новый патч останется до следующего запуска процесса. Сессия сохраняется и при обязательном обновлении.

Автоматические проверки с `startup` различают ожидание загрузки, готовый патч и сбой после повторной попытки на следующем холодном старте. Две секунды ограничивают ожидание на первом экране. Для нового предложения счёт начинается заново. Запуск подтверждает `ready()`. SDK повторяет до шести недоставленных отчётов по порядку после готовности экрана. Очередь привязана к профилю и установке. См. [результат доставки](../site/src/content/docs/ru/docs/sdk.md#delivery-outcomes).

Пропущенные параметры выключены. `--delivery none` отключает все три источника, сохраняя запуск подготовленного патча. Без поля `delivery` действует прежний режим.

```tsx
// useLaunch и useOTA импортируются из @kivri/react-native-sdk/react, AppState из react-native.
// Передайте undefined до создания клиента и null для отключённой сборки.
const opened = useLaunch(client, AppState)
useOTA(client, opened && healthy, AppState)
if (!opened) return null
return <App />
```

Создавайте один клиент на среду JS и используйте его в обработчике push и в корне приложения. Отложите навигацию и аналитику до `opened`. Сигнал `healthy` подавайте после первого рабочего экрана. После подтверждения `useOTA` возвращает `ready`, пока нет подготовленного обновления.

Когда тот же клиент JavaScript завершает автоматическую загрузку, `useOTA` возвращает `staged`. Покажите метку релиза в `result.label`, объём загрузки в `result.bytes` и число сэкономленных байтов в `result.saved`. Текущий экран остаётся открытым. Вне React подпишитесь через `const stop = client.onStaged(listener)`. Обработчик сразу получит последний результат, если этот клиент уже подготовил обновление автоматически. Для отписки вызовите `stop()`. Событие подтверждает только подготовку пакета. Ручной `sync()` возвращает собственный результат. Для обновления флагов отдельно используйте `useConfigRefresh`. Ручной `sync()` доступен при любом сочетании.

Если настраиваете вручную, в Release на iOS используйте `NowPush.prepareBundleURL("ios-42")` с тем же запасным путём, что и ниже. Для штатного экрана запуска нужен `UILaunchStoryboardName`. На Android с Hermes и новой архитектурой передайте `dev.nowpush.NowPushReactHost.create(applicationContext, packages, "android-42")` в Release, оставив `getDefaultReactHost` для Debug. При своей заставке выводите совпадающую статичную заглушку, пока `opened` равен false. Полный пример и ограничения в [руководстве SDK](../site/src/content/docs/docs/sdk.md#delivery-timing).

## Возврат после неподтверждённого запуска

Вызывайте `ready()` только после успешного запуска первого рабочего экрана. Если пробный запуск не подтвердился, при следующем старте нативный загрузчик выберет рабочий бандл или встроенную версию. После подтверждения этого экрана SDK передаст прежнюю метку в `fallbackLabel` вместе с отчётом о сбое. Для этого обновлённый SDK должен быть в версии, на которую возвращается приложение. Для прежних клиентов сервер может увидеть возврат по последующему отчёту о запуске.

Автостоп прекращает новые выдачи. Для уже подтвердивших проблемную версию нужен исправленный выпуск или подписанный откат. [Проверка с таймером](../site/src/content/docs/ru/docs/sdk.md#failed-launch-drill).

## Сбой после ready()

Если подтверждённый OTA-релиз позже перестал работать, вызовите `void client.reportRuntimeFailure()` в обработчике критической ошибки. Для `withNowPush` получите функцию через `useReportRuntimeFailure()` из `@kivri/react-native-sdk/react` внутри дерева приложения. Передавать ошибку или метку не нужно.

Метод возвращает `Promise<boolean>`. Значение `true` означает, что отчёт сохранён локально. Отправка может произойти позже. До `ready()`, на встроенной версии и при повторном вызове для той же версии на этом клиенте результат равен `false`. На сервере установка учитывается один раз на релиз.

Приложение само выбирает критические ошибки. Завершение процесса не создаёт отчёт. Для нативных падений сверяйте внешнюю телеметрию. Автостоп сохраняет подтверждённую версию на устройстве до подписанного исправления или отката. См. [проверку на таймере](../site/src/content/docs/ru/docs/sdk.md#after-ready).

## Бинарные патчи Hermes

Один раз подключите SDK через `init` с новым runtime и пересоберите приложение. Стандартная Release-сборка сохраняет встроенный байткод в `~/.kivri/bundles` на машине сборки. Согласуйте версию сервера, CLI и SDK. При создании релиза CLI может использовать эту базу и три последних бандла. Подробности для [сборок и CI](../site/src/content/docs/ru/docs/cli.md#hermes-patches).

Приложение сравнивает размер патча с объёмом недостающих блоков. Доступны встроенная и последняя подтверждённая версии. SDK проверяет подпись релиза, хеш базы, патча и итогового бандла. Если патч не подходит, загрузка продолжается блоками в той же попытке. Ресурсы передаются блоками. Режим `split` сохраняет обычный JavaScript.

В этой сборке метода `client.getConfirmedLabel()` достаточно, чтобы показать метку подтверждённого OTA-релиза. Вызывайте его после успешного `ready()`. До подтверждения на этом клиенте и для встроенного бандла результат равен `undefined`. Загрузка следующего релиза метку не меняет.

При быстрой загрузке на старте новый экземпляр приложения отправляет отчёт после перезапуска JS. Установку подтверждает `ready()` после исправного запуска. В `bytes` учитываются данные патча и блоков, в `saved` — разница с полным размером файлов, минимум ноль. Служебный трафик считается отдельно от полезных данных.

На iOS используется системная `libbz2`. На Android распаковка использует Apache Commons Compress 1.28.0 и Commons IO 2.20.0. SDK включает лицензии и уведомления в `assets/kivri-sdk/NOTICE.txt`. Сохраните этот файл при упаковке приложения и проверьте уведомления для фактических версий Gradle. Для Release с R8 проверьте установку патча в оптимизированной сборке. [Локальные измерения](../VERIFICATION.md#hermes).

## Модули и обновление настроек

С режимом `bundle` приложение по-прежнему запускает один файл. Независимые версии исходников и права команд остаются на сервере и в CI.

Для `split` добавьте к `init` параметр `--policy @policy.json`. Выберите отдельный runtime и выпустите сборку с нативным загрузчиком модулей. Файл политики задаёт версию контракта, владельцев и открытые ключи команд. Для переходного периода укажите `--previous-policy @previous.json` и при смене ключа конфигурации `--previous-config-public-key previous.pub`.

```tsx
import React from 'react'
import { AppState, Text, View } from 'react-native'
import { moduleScreen, useConfigRefresh } from '@kivri/react-native-sdk/react'
import LocalTraining from './LocalTraining'

// Создайте один раз, когда клиент инициализирован.
const host = client?.modules({ react: React, 'react-native': { Text, View } })
const Training = host
  ? moduleScreen(host, 'training', LocalTraining)
  : LocalTraining

// В корневом компоненте, если нужны периодические обновления настроек
useConfigRefresh(client, { appState: AppState, intervalMs: 120000 })
```

Модуль экспортирует компонент через CommonJS. Если его нет, используется встроенный экран. Для обязательного экрана проверьте `host.versions` и вызовите `host.preload('training')` до подтверждения здоровья. Подтверждайте запуск после первой работоспособной отрисовки. Незавершённый пробный запуск вернёт предыдущий набор при следующем старте. Ошибки событий и асинхронных операций обрабатывайте в самом приложении.

Для раздельной доставки используйте текстовый JS Metro, в том числе на Hermes. Хост и модули работают в одной среде с правами приложения. Поставляйте только доверенный код. Для выключения событий модулей передайте `trackModules: false`.

Без React вызовите `const stop = client.startConfigRefresh({ appState: AppState })` и `stop()` при завершении. Подписанный ответ проверяется заново при обновлении. Сбой сети не продлевает срок его действия.

## Ручное подключение

Для установки из исходников выполните в каталоге SDK `npm ci --ignore-scripts && npm pack` и установите полученный `.tgz` в приложение. На iOS выполните `pod install`. Включите автолинковку и соберите новый нативный релиз. Используйте один загрузчик JS на сборку.

**iOS** — добавьте `import NowPush` в AppDelegate. В Release-ветке `bundleURL()` верните

```swift
return NowPush.bundleURL("ios-42")
  ?? Bundle.main.url(forResource: "main", withExtension: "jsbundle")
```

**Android** — добавьте `import dev.nowpush.NowPush` в MainApplication и аргумент в `getDefaultReactHost(...)`

```kotlin
jsBundleFilePath = if (BuildConfig.DEBUG) null else NowPush.bundlePath(this, "android-42"),
```

Runtime выбирает каталог установки. Используйте отдельный ID для каждой платформы, сборки, среды и ключа подписи. При смене любого из них задайте новый ID в нативном коде, JS и CLI. В Debug с Metro пропускайте OTA.

## Запуск

```ts
import { NativeModules, Platform } from 'react-native'
import { createClient, nativeStore } from '@kivri/react-native-sdk'

const platform = Platform.OS === 'ios' ? 'ios' : 'android'
const runtime = platform + '-42'
const ota = createClient({
  server: 'https://updates.example.org',
  app: platform === 'ios' ? 'Wallet-iOS' : 'Wallet-Android',
  deployment: 'Production',
  deploymentKey,                  // из конфигурации конкретной сборки
  clientUniqueId: installationId,  // постоянный случайный ID без персональных данных
  appVersion: '1.0.0', platform, runtime,
  publicKey: publicKeyPem,         // SPKI PEM из доверенной сборки
  store: nativeStore(NativeModules.NowPush, runtime),
  attributes: { tier: 'pro' },
})

// После первого рабочего экрана и успешной инициализации критичных сервисов
await ota.ready()
const result = await ota.sync()   // current | staged | pending
const visible = ota.flag('newHome', false)
const theme = ota.config('theme', 'light', x => x === 'light' || x === 'dark')
```

Вызывайте `ready()` и на встроенной версии. При ошибке сети оставляйте текущий экран доступным, перехватывайте исключение `sync()` и повторяйте позже. `staged` применяется при следующем запуске процесса. `isMandatory` позволяет показать запрос на перезапуск. SDK самостоятельно не прерывает открытую сессию.

Если первый запуск завершится до `ready()`, следующий старт вернёт последнюю подтверждённую версию или встроенную. Принудительное закрытие до подтверждения считается неудачным запуском. Сбои после подтверждения требуют мониторинга приложения.

## Только флаги

```ts
const client = createClient({ server, deploymentKey, clientUniqueId, appVersion })
await client.refresh({ country: 'IT' })
const show = client.flag('newHome')
const options = client.config('banner', { title: '' }, isBanner)
await client.flush() // дождаться отправки событий, например в тесте
```

`refresh()` запрашивает только настройки. `sync()` обновляет их вместе с OTA. Первое чтение ключа отправляет событие для конкретной ревизии и варианта. Без ответа сервера действует последнее значение в памяти или локальный fallback. Для объектов передавайте валидатор. Флаги и конфиг не подходят для авторизации, платёжных лимитов и секретов.

## Эксперименты

В обеих группах вызови `client.flag('newHome', false)` при показе экрана. После достижения цели вызови `await client.convert('newHome', 'finish')`. Возвращается `false`, если показ не подтверждён или цель не соответствует текущему правилу. Для отключения событий настроек передай `trackSettings: false`. Отчёты о запуске OTA управляются отдельно.

У правила с истёкшим `expiresAt` действует запасное значение сервера. После истечения подписанного ответа SDK использует локальное значение до следующего `refresh()`. Если загрузка вышла за срок подписи, повтори `sync()`. Уже проверенные блоки будут использованы повторно.

## Другие клиенты

Типы `Options` и `Store` экспортируются. Можно подставить `fetch`, `timeoutMs`, `concurrency` (1–8 одновременных запросов, по умолчанию 4), `onError`, собственное хранилище и нативную проверку RSA. Для своего загрузчика сохраните атомарную запись журнала и обработку пробного запуска. `minSequence` исключает старые выпуски на свежих установках. `allowLocalHttp` открывает HTTP только для локального теста.
