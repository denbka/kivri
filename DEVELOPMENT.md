# Как доработать Kivri

## Карта проекта и CLI

Связка [API](server/src/management/coverage.ts), [CLI](cli/src/management.mjs) и [Console](admin/src/ProjectCoverage.tsx) даёт `kivri project coverage Wallet --json`. Контракт проверяют PROJECT-18–20, в том числе по клавиатуре и на ширине 320 пикселей. `kivri whoami --json` сравнивает версии, неизвестный сервер требует ручной сверки. См. [поддерживаемые сочетания](server/COMPATIBILITY.md).

В `infra/qa/workload.mjs` после восстановления проверяй доступ к сводке на обеих СУБД. Метрики `codepush_device_response_bytes` и `codepush_device_unmeasured_responses_total` относятся к завершённым ответам устройства. Сопоставляй их с клиентской выборкой, см. [счётчики](site/src/content/docs/ru/docs/operations.md). Для хоста сверяй текущую копию по `--backup-report` до переключения и реальные ресурсы через `--running` после запуска.

`server/src/infra/config-key.js` используют API и `scripts/production-check.mjs`. Форматы закрытого ключа и смену файла проверяет PROD-25. Приватность `.env` и монтируемого ключа проверяет `scripts/profile-input.mjs` при `--restricted`. Перед заменой сервиса сверьте открытый ключ отдельно.

Начни с [назначения Kivri](PRODUCT.md), [карты пакетов и тестов](ARCHITECTURE.md) и [состояния Product Loop](STATE.md). Переходы хранятся локально. В Git остаются воспроизводимые измерения и выводы без пользовательских данных.

`cli/src/checkout.mjs` выбирает профиль, `deploy.mjs` готовит план и подтверждение, `push.mjs` разделяет с ним настройки сборки и публикацию, `bundle.mjs` отбирает подписанные релизы, `bundle-edit.mjs` проверяет ревизию и подтверждение перед записью. Локальная ссылка открывает точную ревизию в Console. Обе формы сравнения используют `comparison.mjs`. Смотри `tests/push.mjs`, `tests/deploy.mjs`, `tests/bundle.mjs`, общую временную копию в `tests/fixtures/app-project.mjs`, `tests/local-init.mjs` и `infra/qa/mobile/init.test.mjs`. Обновляя темы помощи, синхронизируй `site/scripts/build-mcp.mjs` и схему в `site/mcp/`.

## От проекта до первого запуска

`cli/src/native-version.mjs` читает ограниченное подмножество plist, pbxproj и Gradle, без запуска сборочных скриптов. Для версий из готовой сборки см. [задачу CI](infra/ci/README.md#эталон-нативного-релиза). `sdk/src/verification.ts` сверяет нативное значение с профилем до обращения к installationId. Журнал в `sdk/src/index.ts`, iOS `NowPush.m` и Android `LaunchJournal.kt` привязан к точному значению из ОС. Проверьте `sh infra/qa/mobile/journal.sh` и `sh infra/qa/mobile/android-journal.sh`, затем [замену бинарника](infra/qa/mobile/README.md#device-upgrade) на каждой платформе. Переход на новый нативный SDK требует отдельного runtime даже при неизменной версии.

Проверка без запуска проекта находится в `cli/src/integration.mjs`, план изменений в `cli/src/local/plan.mjs`, сверка при отмене в `cli/src/local/mobile.mjs` и `cli/src/xcode.mjs`. Системные библиотеки для iOS указаны в `sdk/Package.swift` и `sdk/NowPush.podspec`. В SwiftPM модуль экспортирует только публичный заголовок через `sdk/ios/module.modulemap`. Проверяй содержимое установленного архива, в том числе `Package.swift`. Проверку терминала и Console повтори по LOCAL-15–17 и PROJECT-13.

Команда `kivri status` в `cli/src/status.mjs` читает историю и сводку восстановления, без сборки и подписи. Для проверки используй `node --test tests/status.mjs tests/recovery.mjs`. Для выборки нескольких платформ не объединяй авторизацию. Поле `ok` указывает на успешное чтение. Результат по выпуску находится в `targets[].state`, подтверждения в `targets[].reports`.

`admin/src/ProjectStart.tsx` формирует команды в обзоре, настройках и диалоге выпуска. `cli/src/connect.mjs` читает состав проекта и публичные параметры, использует общий план и применение из `cli/src/local/{plan,mobile}.mjs`. `cli/src/links.mjs` связывает профиль с сервером управления. Регистрация первых ключей находится в `server/src/management/projects.controller.ts`. Таймер читает `getConfirmedLabel()` после успешного `ready()`.

Для проверки с нуля запусти [demo:project](example/README.md#from-an-empty-console). В `infra/qa/mobile/project.mjs` расположен цикл команд, в `timer-devices.mjs` — выбор симулятора и эмулятора, сборка и повторный запуск. Только этот стенд передаёт в HTML метку таймера через `src/sandbox.mjs`. Обзор использует `firstReleaseAt` из `server/src/management/projects.ts` и состояния в `admin/src/ProjectStart.tsx`. Сценарии PROJECT-11…13 в `tests/local-init.mjs`, `tests/projects.mjs` и `tests/console/projects.cjs` проверяют план и подключение, отказ в регистрации и обзор с одной подключённой платформой. Сверяй [журнал](infra/qa/field-checks.md#project-walk) после изменения доставки.

## Разбор инцидента

`sdk/src/release-context.ts` собирает локальный контекст, `cli/src/release-metadata.mjs` добавляет к подписи хеш карты и версию данных, `cli/src/trace.mjs` сопоставляет кадр локально. `cli/src/rollback-proof.mjs` сверяет предыдущие подписи, `server/src/device/saved-data.ts` восстанавливает диапазон известных записей и проверяет решение при создании отката. Ревизию тревоги добавляет `server/src/control/notifications.ts`. При `changes=1` в отчёте `server/src/control/recovery.ts` доступен короткий список изменений. В Console см. `Recovery.tsx` и `Controls.tsx`, в CLI — `bundle recovery --changes` и `trace`. Сверяйте `tests/incident.mjs`, `tests/recovery.mjs`, `tests/release-controls.mjs` и `tests/console/projects.cjs`. Обновляйте CLI и Console вместе с сервером. Старые разрешения на откат пересоздайте.

## От второго бандла до отката

Команда `second` в стенде таймера меняет только временную копию после подтверждения v1. `ProjectBundle.tsx` и `FirstRelease.tsx` передают долю в CLI. `server/src/management/projects.ts` добавляет ревизию к активному ручному выпуску в существующей выборке проекта. `ManualRollout.tsx` запрашивает сравнение только при открытии и использует обычный PATCH релиза. `Controls.tsx` проверяет долю ZIP и предлагает два способа подписать откат. В `cli/src/commands.mjs` подтверждение предшествует подписи, в `management.service.ts` проверка `expectedLabel` входит в транзакцию записи. См. [стенд](infra/qa/mobile/README.md) и [результаты](infra/qa/field-checks.md#timer-rollout).

## План и остановка автоматической раскатки

В [режиме сбоя таймера](example/README.md#failed-launch-drill) `infra/qa/mobile/project.mjs` подключает тестовые установки из первой когорты и подменяет только временную копию `App.tsx` после команды `broken`. `src/sandbox.mjs` добавляет маркер тестового сценария и запускает штатную проверку каждые две секунды. В `admin/src/timer.ts` маркер включает подсказки для примера. На серверные права он не влияет.

`ProjectBundle` и `FirstRelease` готовят подписанную загрузку на паузе. Из `ProjectOverview` можно перейти к остановленному или ожидающему выпуску. `AutomaticRollout.tsx` и команда `rollout … start` задают план и включают выдачу с одной ревизией. Параметр `stage=1` в истории добавляет сводку только к последней версии. При расчёте используются `outcomes` из `server/src/control/comparison.ts` и время остановки. Переводы RU и DE загружаются при выборе языка.

В `sdk/src/index.ts` успешный запуск после неудачной пробы дополняет отчёт о сбое полем `fallbackLabel`. Повторную отправку ведёт `sdk/src/recovery.ts`. Обработка на сервере находится в `device/receipts.ts` и `control/recovery.ts`. Проверь [сценарии](infra/qa/e2e.md) PROJECT-15, SAFE-02, REC-04 и REC-07, затем [обе платформы](infra/qa/field-checks.md#timer-auto).

## Сбой после ready()

- [Стенд](example/README.md#failure-after-ready) запускается через `npm run demo:project -- both --after-ready`. Только в копию v2 попадает `infra/qa/mobile/LateFailure.tsx`. Контролы обновления остаются вне границы ошибки.
- `sdk/src/index.ts` привязывает отчёт к подтверждённой версии, `sdk/src/recovery.ts` повторяет отправку из журнала, `sdk/src/react.ts` предоставляет хук для `withNowPush`. В `server/src/device/receipts.ts` событие и результат для защиты сохраняются вместе.
- `server/src/control/comparison.ts` считает установки за полный интервал в том же запросе, что и все сбои этапа. `rollout.ts` использует это число только для расширения. Сверяй `history?stage=1`, `projects.ts` и `control/recovery.ts` на одном наборе устройств.
- `admin/src/RuntimeIncident.tsx` показывает действие и прогресс после выпуска. `routes.ts` привязывает `#/app/deployment/recovery/v2` к исходному релизу. Подробный отчёт и CLI используют тот же API. Для проверки см. REC-08, REC-09 и PROJECT-16 в [каталоге](infra/qa/e2e.md).

## Маршруты и проверки Console

В `admin/src/Shell.tsx` собраны ссылки с учётом роли. `WorkspaceBar.tsx` содержит поиск по доступным проектам и приложениям, переключение темы, профиль и локальные предпочтения. Каталог в `Projects.tsx` сортирует уже загруженные данные. `ProjectChart.tsx` и `Monitor.tsx` используют общие стили показателей. Проверь в `tests/console/qa/projects.cjs` переключение вида, сортировку, клавиатуру и пустой проект Studio. UI-18 в `tests/console/demo.cjs` проверяет свёрнутую панель, раскрытие и мобильное меню.

В `admin/src/routes.ts` задан список экранов окружения. `AppView.tsx` отвечает за выбор приложения, окружения и данные для релизов. `Safety.tsx` отделяет правила от ключей и удаления. `useItemView.ts` возвращает фокус к выбранной строке модуля или флага. Названия и маршруты сверяй с [картой задач](site/src/content/docs/ru/docs/admin.mdx#find-a-task).

Сборка Console загружает код флагов, модулей, аналитики и безопасности при первом открытии. Размещай целиком `admin/dist` и обновляй индекс вместе с ресурсами. При несовпадении версии файлов остаётся переход в другие разделы и перезагрузка с сохранением адреса. UI-28 измеряет исходный размер стартовых скриптов и проверяет восстановление при ошибке загрузки.

В пустом окружении `FirstRelease.tsx` берёт платформу из связи с проектом. Скопированные примеры проверяются в LOCAL-11 на полном архиве с `npx --no-install`. Сверяй и запускай проверенные аргументы отдельно от текста страницы. У `deploy` и `bundle` необязательный `--app` останавливает команду при несовпадении профиля. В `Controls.tsx` редактор метаданных сохраняет введённый текст и открывается при локальной ошибке.

В `SettingForm.tsx` действуют один черновик и общая проверка полей, включая скрытые. При изменении формы убедись, что ошибка возвращает фокус к нужному полю. `ReviewFacts.tsx` отображает условия и хеш, решение по конкретной ревизии остаётся в `Releases.tsx`. Общие правила статуса и перекрытия раскаток находятся в `releaseStatus.ts`. UI-29–31 проверяют согласование, ошибки и размер форм в Chrome.

В `npm run test:browser` входят проверки с временным API и с изолированным демо. Для UI-23 и UI-27 в `tests/console/qa/` ожидай данные конкретной страницы и загрузку шрифтов. Список экранов и пороги сверяй с [метриками](METRICS.md). Для дополнительного прохода доступности укажи в `ADMIN_TEST_AXE` абсолютный путь к локальному проверенному `axe.min.js`. Рабочая сборка его не включает.

## GitHub и проверка сайта

В существующем Verify проверяются переход с опубликованной 0.3.0 и распаковка локального комплекта. Для прежнего CLI берём из реестра npm только версию 0.3.0 с отключёнными скриптами и сверяем закреплённый SHA-256 перед установкой. Затем `test:upgrade` работает с прогретым кешем на одноразовых данных. `pack:kit` и `kit.sh --inspect` работают на этом же агенте сборки. Его собственный хеш позволяет обнаружить изменение файла при передаче между шагами. Для внешней проверки нужен отдельный доверенный источник. В существующем выпуске наружу по-прежнему уходят два пакета и суммы, без ZIP и контейнеров.

Основная ветка — `main`. Для новой функции объединяй реализацию, тесты и переводы в одном смысловом коммите. В сообщении укажи тип, область и результат, например `feat(console): add a rollout preview`. Для PR и изменений в main запускаются [Verify](.github/workflows/verify.yml) и [GitHub Pages](.github/workflows/pages.yml). У PR только сборка и проверки. В main публикация сайта зависит от проверок статической сборки, полный Verify идёт отдельно.

Для [GitHub Pages](https://madreir.github.io/kivri/) установи зависимости корня и `site/`, затем выполни `npm run site:pages` и `PLAYWRIGHT_CHANNEL=chrome npm run test:pages`. Сборка `site/scripts/build-pages.mjs` создаёт временную копию с префиксом проекта из `site/src/origins.mjs`. Публикуется только `site/dist-pages/`. Тест DOC-21 проверяет ссылки и поиск под префиксом, затем прогоняет сценарии демо. Для проверки опубликованного сайта добавь `-- --live` к команде теста. Вернуть предыдущую версию сайта можно откатом изменения в main после проверки.

По поручению владельца создай тег `vX.Y.Z` на проверенном коммите. Сверь версии корня, SDK, CLI, остальных компонентов, podspec и примеров. Для [описания выпуска](releases/v1.0.0.md) подготовь `releases/vX.Y.Z.md`. Без файла GitHub сгенерирует описание.

[Release Kivri](.github/workflows/publish.yml) запускается по тегу и при публикации стабильного GitHub Release. Он вызывает [Verify](.github/workflows/verify.yml), проверяет имена и версии пакетов, сверяет встроенный SDK и создаёт GitHub Release с двумя архивами и SHA256SUMS. Если релиз уже есть, процесс добавляет только отсутствующие файлы и сверяет загруженные архивы побайтно. Черновики и предварительные версии не публикуются в npm.

Для выпуска из `madreir/kivri` workflow проверяет ID репозитория и владельца, а также совпадение `repository.url` в корне и архивах с адресом GitHub на теге. В [настройках SDK](https://www.npmjs.com/package/@kivri/react-native-sdk/access) и [настройках CLI](https://www.npmjs.com/package/@kivri/cli/access) отдельно сверь [Trusted Publisher](https://docs.npmjs.com/trusted-publishers/). Для GitHub Actions укажи владельца `madreir`, репозиторий `kivri`, файл `publish.yml` и окружение `npm-production`. Нужен флажок **Allow npm publish**. Доступ к управлению dist-tag не требуется.

После смены логина старая запись в npm сохраняла статус Valid, но первый запуск с новым путём получил `ENEEDAUTH`. Поле владельца в существующей записи изменить нельзя. При смене пути добавь привязку с актуальными данными для каждого пакета перед выпуском. Проверь происхождение обеих версий и убери устаревшие привязки после проверки новых.

[Окружение](https://github.com/madreir/kivri/settings/environments/31668093545/edit) принимает только теги `v*.*.*`. [Правило Kivri releases](https://github.com/madreir/kivri/settings/rules/30176032) разрешает создавать, обновлять и удалять такие теги только администраторам репозитория. Только задание `publish` получает право `id-token: write`. Оно проверяет суммы и отправляет SDK и CLI в npm с автоматическим подтверждением происхождения. Не добавляй постоянные токены.

Метаданные в npm могут появиться раньше архивов. После публикации задание сверяет `latest`, SHA-512 и адрес архива, скачивает каждый пакет без авторизации и побайтно сравнивает его с релизом. На ожидание обоих пакетов отведено 12 минут. При несовпадении содержимого проверка завершается сразу.

Для восстановления открой [запуск](https://github.com/madreir/kivri/actions/workflows/publish.yml) и выбери **Re-run failed jobs**. Можно запустить процесс вручную на теге с существующим стабильным релизом. Уже опубликованная идентичная версия пропускается. При расхождении содержимого или попытке вернуть `latest` назад процесс останавливается. Не перемещай старый тег. После публикации сверь установку без авторизации в чистом каталоге и адрес SDK в `sdk/NowPush.podspec`.

## Демо Console на лендинге

Для быстрого просмотра на Node 24 выполни в корне `npm ci --ignore-scripts`, `npm ci --prefix site --ignore-scripts` и `npm run site:dev`. На лендинге выбери **Открыть демо Console**. В обзоре Wallet выбери **Ждут проверки → Релиз v4**. Одобри v4, увеличь охват, посмотри аналитику, приостанови раскатку и запроси откат к v3. Переключись с Alex на Sam для согласования. Кнопка сброса и перезагрузка страницы возвращают исходные данные.

- Общая навигация находится в `admin/src/Shell.tsx`. Рабочий вход через `App.tsx` использует HTTP. Вход `demo/index.html` подставляет типизированный клиент из `src/demo/client.ts`. Примеры файлов и подсказки подключает `Samples.ts`. В `seed.ts` меняй данные, в `messages.ts` — переводы демо.
- `admin/vite.demo.config.ts` проверяет состав сборки и пишет результат в игнорируемый каталог `site/public/demo/`. Для обновления уже запущенного сайта после правок в Console выполни `npm --prefix site run console:demo`. В публикацию попадает `site/dist/demo/`. Поддомен документации ссылается на него через `SITE_URL`.
- Сценарии UI-19–22 в `site/scripts/demo-check.cjs` входят в `npm run test:browser`. Тесты рабочей Console лежат отдельно в `tests/console/`.

## Локальный Staging

- `cli/src/local/upgrade.mjs` обновляет только локальную Console и API. Для перехода с опубликованной 0.3.0 передай абсолютный путь к архиву CLI в `KIVRI_PREVIOUS_CLI` и выполни `npm run test:upgrade` после упаковки новых пакетов. Тест сверяет SHA-256 исходного CLI и поднимает две версии в изолированном HOME. За ключи отвечает временный Staging. Клиенты используют память вместо нативного загрузчика. Подключение устройства проверяй отдельно.

- `cli/src/options.mjs` отделяет локальную установку от ручного подключения к серверу. `cli/src/local/plan.mjs` определяет версии, точку входа и список изменений. `service.mjs` проверяет явно выбранные порты до записи файлов. `init.mjs` управляет запуском, `mobile.mjs` сохраняет оригиналы и проверяет их перед отменой. `verify.mjs` проверяет профиль, область ключа и ответ с подписью.
- `scripts/prepare-local.mjs` собирает файлы для полного пакета. `src/local-service.mjs` запускает отдельные обработчики на двух портах 127.0.0.1. При конфликте порта до создания проекта `provisioning: "awaiting-ports"` разрешает повторить запуск без повторной инициализации базы. Перед запуском процесс сохраняет `starting`. При неизвестном результате повторное создание ключей блокируется. Проверки в `tests/local-init.mjs` занимают порт до установки и во время неё. Команда `npm pack` в папке CLI не заменяет `npm run pack:release`. Последняя добавляет в пакет архив SDK, сервер, Console, lock-файл и отдельные лицензии.
- После пяти установок выполни `npm run verify`, `npm run test:example`, `npm run pack:release` и `PLAYWRIGHT_CHANNEL=chrome npm run test:init`. Для автономного теста нужны бинарники Prisma и тот же `npm_config_cache`, который использовался при установке всех пяти деревьев. Кеш одной команды `npm pack` даст ENOTCACHED в локальной установке. См. [E2E](infra/qa/e2e.md#local-staging).
- При изменении истории синхронизируй `historyFields` и `releaseView` в `server/src/management/release-view.ts`. Не включай манифесты блоков в список. Для сравнения выборок запусти `node infra/qa/management-history.mjs` после сборки сервера. Скрипт проверяет совпадение ответов перед замером и работает на временной SQLite. В `projects.ts` проверяй переход через страницу просроченных версий в пределах доступного окружения.

При старте прочитай [правила](AGENTS.md). Состояние релиза и границы проверок записаны в [VERIFICATION.md](VERIFICATION.md). Проект использует Node 24 и npm. Сервер, Console и CLI живут в корневом workspace. У SDK, сайта, Docs MCP и примера отдельные lock-файлы.

## Лицензии

Корневой `LICENSE` задаёт FSL 1.1. В `sdk/`, `cli/` и `example/` лежат тексты MIT. Сверяй их вместе с метаданными через `node --test tests/licenses.mjs`. Обозначение `FSL-1.1-Apache-2.0` в тексте соответствует `FSL-1.1-ALv2` в SPDX. Условия будущей Apache 2.0 лежат в `LICENSES/`.

Статика получает тексты при сборке из исходников через `admin/vite.config.ts` и `site/src/pages/licenses/[name].txt.ts`. Vite добавляет уведомления включённых библиотек в `third-party-licenses.txt`. Команды `pack:release`, `pack:kit` и `docs:check` используют `scripts/check-licenses.mjs`. После смены подписи пересобери админку, обе версии сайта, пакеты и комплект из чистой копии. Сохрани предыдущие архивы отдельно.

## Сайт и подключение

Руководства находятся в `site/src/content/docs/` в папках `docs/`, `ru/docs/` и `de/docs/`. Обновляй все три статьи вместе. В переводах укажи исходный идентификатор после заголовка, например `## Выбор времени [#delivery-timing]`. При сборке он станет атрибутом `id`. Проверка `npm run docs:check` сверяет набор страниц, разделы, блоки кода и ссылки. Журналы проверок остаются в `infra/qa/`.

Лендинг и ссылки на возможности — `site/src/components/Landing.astro`, переключатель примеров — `Examples.astro`, общие данные для HTML и Markdown — `site/src/landing-content.ts`, тексты — `site/src/i18n/landing.ts`. При изменении замеров обнови [пример в SDK](site/src/content/docs/docs/sdk.md#block-reuse) и DOC-17. Копирование в примерах и установщике MCP использует `site/src/copy-code.ts`. Блок услуг `Support.astro` и контакты `site/src/contact.ts` временно отключены на лендинге и в документации. Проверки обеих сборок — `site/scripts/check-docs.mjs` и `site/scripts/browser-check.cjs`.

Адреса лендинга и документации задают `site/src/origins.mjs` и `site/src/docs.ts`. Обратные ссылки — в `DocsTitle.astro`, метаданные — в `DocsHead.astro` и `layouts/Base.astro`. Для карты сайта `site/astro.config.mjs` сверяет адреса готовых HTML-страниц с canonical. В `site/src/pages/` указатель по задачам формирует `llms.txt.ts`, текст для каждого языка — `[...locale]/llms-full.txt.ts`. Содержимое статей для Markdown и Docs MCP готовит `site/src/public-docs.ts`. При добавлении раздела проверь его группу в `llms.txt.ts` и преобразование новых компонентов. Обход по ссылкам запускается в `npm run docs:check` через `site/scripts/check-discovery.mjs`. Для обеих сборок используй одни и те же [публичные адреса](site/README.md#discovery-without-mcp).

Внешний вид рабочей области и мобильного меню — в `admin/src/styles.css`, навигации по платформам — в `admin/src/projects.css`. Клавиатуру и возврат фокуса проверяет UI-18 в `tests/console/demo.cjs`. Ширину правого оглавления статьи и отступы документации задаёт `site/src/styles/docs.css`.

Обновляй клиент, сервер и разрешённые маршруты `infra/edge/nginx.conf` вместе. Для профиля SDK сверяй `sdk/package.json`, `cli/src/doctor.mjs` и нативный запрос `capabilities` из `sdk/src/react.ts`. Внешние клиенты совместимого CodePush используют собственные адреса.

## Пример React Native

Для [холодного запуска](infra/qa/mobile/README.md#startup) используй архив 0.3.0 с проверенной суммой и архив текущей версии. Отделяй накладные расходы от обычной сетевой активности приложения. Политика запросов SDK в `sdk/src/index.ts` исключает сессионные данные, проверяет адрес ответа и передаёт сигнал отмены. Отдельно проверяй [перенаправления на прокси](infra/edge/README.md) и пользовательские сетевые перехватчики.

`sdk/src/index.ts` сообщает о завершении автоматической загрузки через `onStaged`. Событие отделено от ревизий флагов и от подтверждения запуска. `sdk/src/react.ts` подключает одну подписку на клиента и освобождает её вместе с последним активным `useOTA`. Проверь скрытый и открытый экран в `sdk/tests/delivery.mjs`.

[Таймер](example/README.md) использует локальный SDK. После изменения SDK повтори `npm ci --ignore-scripts --prefix example`. Настройка в `example/.npmrc` заставляет npm установить копию пакета вместе с зависимостями приложения. В комплект попадает только эта настройка. `npm --prefix example run tsc` собирает декларации из локальной копии и проверяет приложение.

- `example/src/appConfig.ts` создаёт клиент по профилю платформы. `AppDelegate.swift` и `MainActivity.kt` передают локальный UUID установки. Загрузчики Swift и Kotlin и пустой `example/nowpush.config.json` обслуживает `init`. Для своего тестового сервера см. [подключение](example/CODEPUSH_SETUP.md).
- `example/App.tsx` подтверждает запуск на активном экране после разметки таймера. `src/Timer.tsx` использует длительность и номер примера из `src/session.json`. Номер отделён от серверной метки. При откате на v3 содержимое совпадает с v1.
- `infra/qa/mobile/prepare.mjs` устанавливает проверенные пакеты в тестовый проект, `start.mjs` ведёт сеанс. `example.mjs` готовит CLI, отдельные точки входа Metro и выпуск с подтверждением. `scenario.mjs` и `App.tsx` рядом с ним отвечают за независимый пример модулей. Проверки в `example/__tests__/` и `infra/qa/mobile/example.test.mjs`.

## Проекты

`ProjectPlatform` связывает проект и приложение по ID, одна платформа на проект. Схема в `server/prisma/schema.prisma`. Создание, привязка, переименование и удаление в `management/projects.controller.ts`, сводка в `management/projects.ts`. Область ключа применяется до агрегации. Размер ZIP считается по уникальным объектам каждого приложения. Сведения о томе доступны только администратору с локальным хранилищем.

`Shell.tsx` открывает каталог `#projects` при входе без ссылки. `Projects.tsx` загружает сводку и открывает `#projects/<id>`. `ProjectOverview.tsx` и `ProjectChart.tsx` показывают окружения, очередь и почасовые либо суточные отчёты UTC. `ProjectNavigation.tsx` переключает платформы с сохранением раздела. В `ProjectTools` передавай только подходящие под фильтр цели. Если осталась одна, переход выполняется сразу. В `ProjectSettings.tsx` находятся `/settings` и форма создания. Для `/team` используется редактор ключей из `Workspace.tsx`. `ProjectBundle.tsx` собирает команду `init`, использует `FirstRelease.tsx` для `deploy` и `Controls.tsx` для ZIP. CLI в `cli/src/management.mjs`. Сценарии PROJECT-01–10 в `tests/projects.mjs`, `tests/console/projects.cjs` и `tests/console/qa/projects.cjs`. Используй временную пустую БД. Миграции до выхода в продакшен не выполняем.

Для границ времени в сырых запросах используй `sqlTimestamp` из `server/src/prisma/timestamp.ts`. Prisma хранит время UTC в `timestamp(3)` PostgreSQL, а дату в параметре передаёт с часовым поясом. Приведение параметра к UTC сохраняет индекс и границы выборки. В SQLite остаются миллисекунды Unix. Сценарий `checkReportWindow(db, name)` из `tests/fixtures/report-window.mjs` добавляет тестовые строки. Повторяй его только на изолированной схеме, задавая новое имя приложения для каждой зоны. См. [проверку PostgreSQL](infra/qa/field-checks.md#console-projects).

## Выпуск из CLI

- `cli/src/push.mjs` выбирает одну платформу по локальной привязке, имени приложения или проекту сервера. `profiles.mjs` сверяет общедоступный `nowpush.config.json`, версию, область подписи и открытые ключи. Команды `push` и `release` используют один `releaseReact`. Проверка, экспорт и отправка собирают пакет через `preflight.mjs`.
- `links.mjs` хранит локальные цели в `~/.kivri/projects.json`. `local-files.mjs` проверяет права и находит именованные пары. `signing.mjs` выбирает PEM или KMS. Для `module publish` ключ команды передаётся отдельно. После проверки `management/me` в `~/.kivri.json` остаётся только адрес управления. В `config.mjs` запрос ключа привязан к адресу на время одной команды. Для автоматизации передай обе переменные CODEPUSH. Для тестов используй временный HOME.
- Перед защищённой подписью используй [порядок CI](infra/ci/README.md). `cli/src/review.mjs` сверяет независимый эталон и решение. `cli/src/prepared.mjs` копирует разрешённые файлы в одноразовый каталог, `preflight.mjs` проверяет ZIP и приватность карт. `release.mjs` сверяет экспорт перед передачей. См. CLI-29, CLI-45–49 и SIM-08. Проверяй эти сценарии после изменения алгоритмов хеша и состава профиля.
- `scripts/publish.sh` с `PROJECT` запускает `push`. В CI укажи имя приложения или заранее создай привязку и передай `--input` с результатом отдельной сборки. Скрипт включает `KIVRI_REQUIRE_PREPARED=1`. При локальной сборке список передаваемых в Metro переменных задан в `release.mjs`. В `hash.mjs` до чтения файлов проверяются число записей, суммарный размер и отсутствие дополнительных жёстких ссылок. По умолчанию скрипт использует `ROLLOUT=10`. Прямой вызов CLI без настройки раскатки использует 100%. Старый вариант скрипта с `APP` требует полный набор параметров.
- После сборки сервера и SDK запусти `node --test tests/push.mjs tests/deploy.mjs tests/bundle.mjs tests/doctor.mjs tests/init.mjs tests/preview.mjs tests/module-profile.mjs`. После изменения `help.mjs` пересобери оба индекса документации и проверь `get_cli_help` для `overview`, `push`, `module` и `all`.

## Патчи Hermes

- В `sdk/scripts/capture.mjs` и `cli/src/hermes.mjs` совпадают идентификаторы профиля. При изменении полей меняй оба файла. Стандартную фазу Xcode подключает `cli/src/xcode.mjs` для нового runtime. Android отслеживает результат задачи React Native в `sdk/android/build.gradle`.
- `cli/src/release.mjs` готовит полный пакет, подписывает описания и сохраняет локальную базу после успешной отправки. Подготовленный ZIP и JSON остаются парой. Сценарий `--out` с последующим `upload` пополняет историю в каталоге подходящего профиля после локальной проверки подписи.
- В `server/src/device/patches.ts` проверяются формат и границы, в `delivery.ts` индексируются блоки и сжатые патчи. Сверка ссылок в `server/src/infra/inventory.ts` останавливает обслуживание при расхождении архива и базы.
- Загрузку выбирают `sdk/src/hermes.ts` и `native-download.ts`. Обе реализации `NowPushPatch.m` и `HermesPatch.kt` должны воспроизводить границы `blocks()` на запасном пути. Проверяй целевой SHA-256, отмену и сроки разрешения. Результат декодирования сам по себе не подтверждает запуск.
- Для запуска тестов из копии нужны `npm run build` и `npm run sdk:build`, затем `node --test tests/hermes.mjs`, `npm --prefix sdk test` и [сравнение на одинаковом байткоде](infra/qa/mobile/README.md#hermes). В `infra/qa/mobile/patch-results.mjs` проверяются пары, считаются медиана и p95. У копии после переноса проверь абсолютные пути в сгенерированном React Native autolinking. Очищай только временную сборку.

## Доставка до первого экрана

- `sdk/src/delivery.ts` управляет ожиданием, общим запросом и переключателями. Очередь записи, подписи и отмена сетевых запросов в `sdk/src/index.ts`. Таймер активной сессии в `sdk/src/refresh.ts`. `useLaunch` и `useOTA` в `sdk/src/react.ts`. Сценарии в `sdk/tests/delivery.mjs`, `sdk/tests/react.mjs` и OTA-16 в `tests/delivery.mjs`.
- Подготовленный старт на iOS в `sdk/ios/NowPush.m`, удержание storyboard в `NowPushLaunch.m`. На Android см. `sdk/android/src/main/java/dev/nowpush/`, классы `NowPushReactHost`, `LaunchJournal` и `LaunchScreen`. Во время смены бандла прежний мост теряет доступ к журналу. Проверки в [мобильном стенде](infra/qa/mobile/README.md).
- `cli/src/delivery.mjs`, `init.mjs` и `doctor.mjs` проверяют совместимость профиля и загрузчика. Подключение push через существующий подписанный webhook и [необязательный адаптер](infra/push/README.md). При изменениях проверь `node --test tests/push-relay.mjs` и обе сборки [руководства SDK](site/src/content/docs/docs/sdk.md#delivery-timing).

## Восстановление установки

В `sdk/src/recovery.ts` находятся отметка первого открытия, причины сбоя и ограниченный повтор сообщений. Очередь `enqueue` в `sdk/src/index.ts` сериализует изменения журнала. Поля диагностики не должны менять `floor`, выбор бандла или права запуска. Сохраняй бюджет в `sdk/src/delivery.ts`. При изменении порядка проверяй `sdk/tests/delivery.mjs`, включая остановку процесса, перекрытие push и потерю ответа.

`server/src/device/receipts.ts` разделяет попытки доставки и отчёты о запуске. `server/src/control/recovery.ts` строит один срез по установкам для `admin/src/Recovery.tsx` и `cli/src/recovery.mjs`. Сверяй коды причин с `site/src/contracts.mjs` и тремя словарями. Для проверки используй `node --test tests/recovery.mjs`, UI-34 и [карту действий](site/src/content/docs/ru/docs/admin.mdx#recovery-after-a-failure).

## Где менять доставку и оповещения

- `server/src/infra/alerts.js` проверяет конфигурацию адресатов при запуске API и в `production:check`. Подписки, очередь, отправка и повтор живут в `server/src/control/notifications.ts`. Интерфейс в `admin/src/Workspace.tsx`, CLI в `cli/src/management.mjs`.
- `server/src/control/rollout.ts` проверяет `autoLimit` и свежесть подтверждения. Запись решения и проверка ревизии в `management.service.ts`. Окно для политики остановки считает `control/comparison.ts`.
- После сборки запусти `node --test tests/safeguards.mjs tests/storage.mjs`. Сценарий Console есть в `tests/console/release.cjs`. На macOS отдельно запусти `sh infra/qa/mobile/journal.sh`. Для установки смотри [расчёт ресурсов](site/src/content/docs/docs/server.mdx#server-sizing).

## Первый запуск

В чистой копии выполни команды из корня. `npm ci` пересоздаёт `node_modules` выбранного проекта.

```sh
npm run deps:check -- --offline
npm ci --ignore-scripts
npm ci --prefix sdk --ignore-scripts
npm ci --prefix site --ignore-scripts
npm ci --prefix site/mcp --ignore-scripts
npm ci --prefix example --ignore-scripts
npm run deps:check
npm run demo:console
```

Эта команда запускает Console с временной базой и ключами. Заверши через Ctrl+C. Для запуска без браузера выполни `npm run demo:modules` или `npm run demo` для обычной OTA. Для работы через UI используй отдельные данные и локальные значения из `.env.example`. `docker compose up --build -d` поднимает API на 3000 и Console на 8080. При старте применяется схема Prisma. Сначала проверь путь к данным. Для разработки интерфейса запусти `npm run console:dev`, для сайта — `npm run site:dev`. Для сайта с работающим Docs MCP используй `npm run demo:mcp -- --fresh`.

## Где искать логику

| Что меняешь | Начни здесь | Как проверить |
| --- | --- | --- |
| Выдача OTA | `server/src/device/device.controller.ts`, `offer.ts`, `delivery.ts`, `rules.ts` | `tests/delivery.mjs`, `tests/preview.mjs`, `tests/history.mjs` |
| Реестр и роли команд | `server/src/modules/catalog.ts` проверяет политику, артефакты и зависимости. `keys.ts` закрепляет назначения ключей. `modules.controller.ts` обрабатывает запросы. | `tests/module-adoption.mjs`, `tests/module-lifecycle.mjs` |
| Состав релиза | `server/src/modules/composition.ts` вычисляет изменения и согласования. `server/src/management/management.service.ts` сохраняет результат. Финальное решение и отказ владельца проходят через `server/src/control/release-review.ts`. | `tests/modules.mjs` |
| Команды модулей | `cli/src/modules.mjs` вызывает API. Сборка, политика и входные файлы в `module-build.mjs`, `module-policy.mjs`, `module-inputs.mjs` | `tests/module-profile.mjs`, `tests/module-offline.mjs` |
| Проверка и запуск | `sdk/src/trust.ts`, `assembly.ts`, `modules.ts`, `native-download.ts`, нативные `NowPushAssembly.m` и `Assembly.kt` | `npm run demo:modules`, [мобильный стенд](infra/qa/mobile/README.md) |
| Проверка настроек | `server/src/control/setting-changes.ts`, `admin/src/SettingHistory.tsx`, `sdk/src/refresh.ts` | `tests/settings-review.mjs`, `tests/console/modules.cjs` |
| Реплика и архив | `server/src/packages/storage.service.ts`, `server/src/infra/inventory.ts`, `storage.ts`, `infra/backup/snapshot.mjs` | `tests/storage.mjs`, `node infra/qa/production.mjs` |
| Состав пакета и подпись | `cli/src/release.mjs`, `signing.mjs`, `preflight.mjs`, `server/src/packages/` | `tests/doctor.mjs`, `server/test/signing.spec.ts` |
| Нативная совместимость | `cli/src/init.mjs`, `fingerprint.mjs`, `doctor.mjs` | `tests/init.mjs`, `tests/fingerprint.mjs` |
| Выкатка и откат | `server/src/management/management.service.ts` меняет релиз, `release-view.ts` формирует ответ | `tests/release-controls.mjs`, `tests/delivery.mjs` |
| Остановка по ошибкам | `server/src/control/rollout.ts` запускает проверки, `guard.ts` принимает решение, `comparison.ts` строит сравнение | `tests/regression.mjs`, `tests/comparison.mjs` |
| Флаги и цели | `server/src/device/settings.ts` хранит и выбирает правило, `experiments.ts` проверяет события и считает метрики | `tests/lifecycle.mjs` |
| Права и вход | `server/src/common/auth.guard.ts`, `scope.ts`, `server/src/control/oidc.ts`, `access.controller.ts` | `tests/oidc.mjs`, `tests/release-controls.mjs`, `tests/audit-export.mjs` |
| Мобильный SDK | `sdk/src/index.ts` управляет состоянием. `types.ts`, `verification.ts`, `download.ts` содержат контракты, проверки и загрузку. Хуки в `react.ts` | `npm --prefix sdk test` |
| Холодный запуск | `sdk/ios/NowPush.m`, `sdk/android/src/main/java/dev/nowpush/NowPush.kt` | Release-сборки из [мобильных сценариев](infra/qa/field-checks.md) |
| Команды | `cli/bin/kivri.mjs` выбирает команду, `cli/src/options.mjs` разбирает аргументы, `cli/src/commands.mjs` содержит базовые команды, `management.mjs` управляет политиками. HTTP и логин в `config.mjs` | `npm run cli -- --help` и профильный E2E |
| Console | `admin/src/api.ts` задаёт HTTP-контракты. Начни с `Shell.tsx`, `Projects.tsx` и `AppView.tsx`, дальше смотри `modules/`, `delivery.ts`, `Releases`, `RolloutPlan`, `Settings`, `ExperimentResults`, `Monitor` | `npm run console:build`, затем Chrome |
| Docs MCP | `site/scripts/build-mcp.mjs` собирает публичный индекс. Поиск в `site/mcp/catalog.mjs`, инструменты в `service.mjs`, HTTP в `http.mjs`. Установка в `site/src/components/AgentInstall.astro` и `site/src/agent-config.mjs` | После сборок `npm run test:mcp` и `npm run test:browser` |
| Сайт и документация | `site/src/components/Landing.astro`, `site/src/content/docs/docs/`, `site/astro.config.mjs`. OpenAPI и интерактивные запросы используют `site/src/api.mjs` и `site/src/contracts.mjs` | Обе сборки и `npm run docs:check` |
| Языки интерфейсов | `admin/src/i18n/` хранит словари, форматы и сообщения API. `site/src/i18n/` и `LanguageSelect.astro` отвечают за лендинг и конструктор API. Меню Starlight задано в `site/astro.config.mjs` | `npm run console:build`, обе сборки сайта и `PLAYWRIGHT_CHANNEL=chrome npm run test:browser`, сценарии UI-16, UI-17, DOC-06 и DOC-07 |
| Инфраструктура | `docker-compose*.yml`, `infra/edge/`, `infra/backup/`, `infra/monitoring/`, `infra/qa/` | `tests/production.mjs`, [стенды](VERIFICATION.md) |

## Пример изменения

Допустим, у флага появляется поле. Сначала добавь проверку сохранения старого и нового формата в `tests/lifecycle.mjs`. Открой `settings.ts`, обнови проверку входа, сохранение и ответ списка. Реши, влияет ли поле на распределение участников и нужно ли обнулять эксперимент. Не отправляй служебные поля устройствам без причины.

Затем синхронизируй тип в `admin/src/api.ts`, форму и список. CLI уже передаёт JSON, отдельный параметр нужен только для частого действия. Добавь пример в `site/src/api.mjs`, обнови `flags.md` и каталог тестов. При включённой проверке протестируй предложение, одобрение другим ревьюером, отключение и восстановление. При изменении прав проверь viewer, operator, approver, admin и ограниченный CI.

## Как проверять

Если на новой SQLite команда Prisma возвращает пустую ошибку `Schema engine error`, проверь, задан ли `RUST_LOG`. В этом случае запусти `env -u RUST_LOG npm run verify`. Проверка комплекта сама снимает этот фильтр только для своего процесса.

```sh
npm run format
npm run format:check
npm run verify
npm run test:example
node src/demo.mjs && node src/demo-modules.mjs
npm --prefix example run tsc
npm --prefix example run lint
npm --prefix example test -- --runInBand
npm run site:build && npm run docs:build && npm run docs:check
npm run test:mcp
PLAYWRIGHT_CHANNEL=chrome npm run test:browser
npm run deps:sbom
npm run pack:release
```

Для короткого цикла собери `npm run build && npm run sdk:build`, затем запусти конкретный файл, например `node --test tests/lifecycle.mjs`. Корневой Prettier форматирует TS, JS, CSS, Astro и JSON. Новый смысловой этап отделяй пустой строкой. Нативный код, SQL, shell и таблицы Markdown проверяй отдельно.

Перед каждым автоматическим сценарием в `tests/*.mjs` и `tests/console/*.cjs` поставь комментарий вида `// E2E FLAG-08` со свободным ID. Опиши шаги и ожидаемый результат в [e2e.md](infra/qa/e2e.md). Внешние прогоны, платформы и ограничения запиши в [field-checks.md](infra/qa/field-checks.md). Проверка документации сверяет идентификаторы.

## Дополнительные стенды

После сборки сервера и SDK выбери проверку. Для браузера требуются зависимости сайта. Для Docker нужен локальный демон и OpenSSL с поддержкой `req -addext`. Контейнерные проверки создают свои проекты и очищают их по завершении.

| Команда | Что воспроизводит |
| --- | --- |
| `node --test tests/projects.mjs` | Создание платформ, права доступа, сводка, подтверждённая и ожидающая версии и безопасная отвязка. Нужна сборка сервера. |
| `node infra/qa/production.mjs --console --restricted` | Два вида БД, S3 и зеркало по HTTPS, отказ основного хранилища, нагрузка, повреждение копии, восстановление, продолжение согласования и браузер через Nginx. Без `--console` пропускается браузер. С `--restricted` дополнительно проверяются UID, полномочия процессов, временные и постоянные тома. Запускай от обычного пользователя Unix. |
| `sh infra/edge/check.sh` | TLS, допустимые запросы, лимиты и заголовки на внешнем входе |
| `bash infra/qa/kit.sh` | Проверка доверенного локального комплекта после `npm run pack:kit`. Распаковывает его во временный каталог, устанавливает и проверяет зависимости, прогоняет тесты в Chrome и проверяет установку обоих пакетов в новом проекте. Нужны Bash, shasum, unzip, Chrome и доступ к npm. Можно передать известный SHA-256 через `KIT_SHA256`. |
| `node infra/qa/history.mjs` | Выборка из 250 релизов, новые и уже обновившиеся устройства |
| `npm run test:example` | Сборка Metro для двух платформ, подпись, одобрение и проверка отката на локальном сервере. Нужен прогретый кеш npm, перезапуск моделируется. |
| `npm run demo:example -- both` | [Таймер](example/README.md) в Release. Выбери `ios`, `android` или `both`. |
| `npm run demo:mobile -- both` | Временная копия примера с SDK и загрузчиком модулей. См. [подготовку симулятора и эмулятора](infra/qa/mobile/README.md) |
| `node concepts/modules/check-composition.mjs` | Сборка 20 совместимых одиночных пакетов с разными версиями экранов, сценарии [MOD-01–05](infra/qa/e2e.md#single-bundle-composition). Использует зависимости примера. |

Для девяти правил Prometheus используй образ из профиля мониторинга. Если его ещё нет локально, предварительно загрузи именно указанную версию с digest. Тест использует синтетические данные и работает без сети.

```sh
prometheus_image=$(awk '/image: prom\/prometheus:/ {print $2}' docker-compose.monitoring.yml)
docker run --rm --pull=never --network=none --entrypoint=/bin/promtool \
  -v "$PWD/infra/monitoring:/checks:ro" -w /checks \
  "$prometheus_image" test rules alerts.test.yml
```

Исходный [макет](concepts/modules/README.md) хранится отдельно. Для текущего API используй [руководство](site/src/content/docs/docs/modules.md). Для теста на изолированной базе есть `tests/fixtures/isolated.mjs`. Он меняет рабочий каталог и окружение процесса до завершения теста. Не запускай несколько таких стендов параллельно в одном процессе.

## Резервирование и нагрузка

- Для новой установки используй [генератор профиля](scripts/prepare-host.mjs) по [инструкции](site/src/content/docs/ru/docs/production.md#new-host). До `--write` он строит план. Сверяй `--config-public-key` с фактическим закрытым ключом до подключения. У `production-check.mjs --restricted --env-file` должен быть отдельный обычный файл текущего владельца без доступа группы и остальных. Внешний каталог должен быть новым и приватным. Скрипт проверяет файл и оставляет решение о запуске оператору. Прогони `node infra/qa/host.mjs` для SQLite и встроенного PostgreSQL. У нового хоста опции `--images DIR --pin SHA256` проверяют комплект до записи и формируют закрытый `images.compose.json`. В нём только выбранные образы без скачивания. Мониторинг подключает владелец, токен для `/metrics` сохраняется. Путь к комплекту образов и независимый SHA-256 в `host.mjs` добавляют сверку состава и фактически разрешённых Compose сервисов. Только флаг `--run` с проверенными уже установленными образами запускает отдельные временные сервисы с проверкой входа, ID ключа и копирования, без мониторинга и реальных уведомлений.
- Две установки из исходников используют разные теги в одном Docker Engine. Их задаёт `sourceImages` через случайное имя проекта. Перед запуском отдельно получаем закреплённые образы мониторинга, затем выполняем сборку и запускаем с `--no-build --pull never`. См. [порядок выбора образов в Compose](https://docs.docker.com/reference/compose-file/build/) и [параметры запуска](https://docs.docker.com/reference/cli/docker/compose/up/). Проверка профиля останавливает запуск с неподключённым файлом ключа, подменой тегов и невостребованной настройкой.
- Для подготовленного каталога используй `node scripts/production-check.mjs --host "$KIVRI_HOST"`. Файл `scripts/host-profile.mjs` строит тот же список файлов Compose, запрещает произвольные подстановки этого списка, проверяет владельца, каталоги и закрытые параметры через `scripts/profile-input.mjs`. В режиме `--images "$IMAGES" --pin "$IMAGE_PIN"` до Compose проверяются шесть загруженных ID и локальный override. Тот же [итоговый план Compose](https://docs.docker.com/reference/cli/docker/compose/config/) разбирается в памяти без записей значений и вывода Docker в журнал. Это локальная сверка конфигурации. Доступ через TLS, мониторинг и восстановление подтверждаются отдельно. Для нестандартной конфигурации остаётся `--env-file`.
- `--host ... --running` через `scripts/running-host.mjs` сверяет с этим планом [метаданные контейнеров](https://docs.docker.com/reference/cli/docker/container/inspect/) и [локальные образы](https://docs.docker.com/reference/cli/docker/image/inspect/) по метке проекта. Дополнительно сверяет команды и интервалы проверок, запрет дампов памяти, рабочие каталоги, перезапуск, ограничения временной файловой системы. В рабочий журнал не передавай объекты Docker, отладочный вывод и окружение. Разовое задание, смена ID во время проверки или нездоровый контейнер блокируют этот снимок. Установка из исходников сравнивается с локальными тегами. Для внешнего контроля неизменности образов нужен независимый `--pin`.
- В `scripts/running-host.mjs` отдельный случай для macOS допускает префикс `/host_mnt` только при ответе `Docker Desktop` от Docker Engine. Для такого подключения требуй точного совпадения пути, назначения и режима в `Mounts` и `HostConfig.Binds`. Проверка `PROD-28` в `tests/running-host.mjs` охватывает оба режима, другие пути и отказ при недостающих данных.

- `infra/backup/snapshot.mjs` описывает время и опись. `backup.mjs` проверяет лимит до восстановления, сбрасывает сеансы входа только на цели. Опция восстановления `--revoke-api-keys` применяет транзакцию отзыва вместе с записью аудита только после импорта в пустой контур. Проверяй обе базы с отдельной копией для отзыва. Транзакция и сверка этой операции описаны в `server/src/infra/restore-keys.ts`. На этой копии используй `check --compare-revoked` с исходным эталоном и сопоставляй `revokedApiKeys` с ответом команды восстановления. `scripts/production-check.mjs` повторно рассчитывает возраст из полученного отчёта. Команды для владельца приведены в [эксплуатации](site/src/content/docs/ru/docs/operations.md#back-up-and-restore).
- Для [проверки последней копии](site/src/content/docs/ru/docs/production.md#running-host) используй `backup verify latest --json`, затем `--host` и `--backup-report`. На хосте `scripts/profile-input.mjs` читает зашифрованный файл блоками и сверяет тот же SHA-256. Вручную переданный отчёт в режиме `--env-file` проверяется без доступа к архиву. Восстановление требует конкретного имени файла.
- После `backup verify --json` передай доверенный отчёт в `restore --match-report --json < "$REPORT"`. Для периода допустимой потери независимо укажи `--max-age-seconds`. Проверяется SHA-256 тех же зашифрованных байтов. В `server/src/infra/restore-state.ts` оператору отдельно доступна сводка `resume` без идентификаторов и адресов. Действующие доступы могут истечь во время проверки. Эта сводка не участвует в сравнении групп.
- `server/src/infra/storage.ts` проверяет чтение и хеши объектов. `restore-state.ts` читает записи частями в одной транзакции. При `check --state` сохраните приватный эталон. Для `check --compare` передайте его через stdin до запуска нового API. Внешние адреса, ключи окружения, очереди вне БД и изменения после копии сверяйте отдельно.
- `node infra/qa/production.mjs --restricted --capacity-smoke` работает с одноразовыми проектами Docker, локальным TLS и Hermes из приложения-примера. Полная версия `--capacity` выполняет шесть серий по 15 минут. Сценарий `capacity.mjs`, данные `capacity-fixture.mjs`, транспорт `capacity-transport.mjs`, статистика `capacity-stats.mjs`. В `starts.late` попадают старты с отставанием более 250 мс, в `starts.saturated` — оставшиеся пропуски при 64 запросах или цепочках в работе. `maxLagMs` включает и пропущенные старты. Любой пропуск проваливает серию. В `starts.samples` видны первые двадцать секунд с пропуском и распределение запросов по операциям в этот момент. `longestRun` считает последовательные пропуски. [Статистика PostgreSQL 17](https://www.postgresql.org/docs/17/monitoring-stats.html#MONITORING-PG-STAT-CHECKPOINTER-VIEW) позволяет сверить прирост журнала WAL и время синхронизации контрольных точек. Счётчик по таймеру включает и пропущенные сервером контрольные точки. Проверьте [условия и результаты](METRICS.md#local-capacity). Считайте расходы по своему тарифу через `node scripts/estimate.mjs` или [форму расчёта](site/src/content/docs/ru/docs/server.mdx#traffic-and-cost).
- Для проверки отказа добавь `--capacity-replica` к `--restricted --capacity` или `--restricted --capacity-smoke`. На одноразовом стенде после записи в обе копии выключается основное хранилище. Через реплику выполняется `blocks-100` с проверкой подписей, хешей и метки времени тревоги. После этого оба хранилища останавливаются для одного чтения. При отказе проверяются HTTP 500, отсутствие кеширования и вторая тревога. После возврата обоих проверяются байты по тому же адресу. Это тест источников метрик и выдачи. Доставка внешнего уведомления зависит от настроенного мониторинга.
- Для диагностики одного профиля добавь `--capacity-case=patch-100` к `--capacity` или `--capacity-smoke`. Допустимы `current`, `patch` и `blocks` с `-50` или `-100`. Сохраняй журнал целиком. Каждая серия получает время начала UTC. Пауза генератора свыше 30 секунд останавливает прогон после записи результата. Отдельная серия не подтверждает прохождение всего профиля.

## Проверка образов

На отдельной машине с локальным Docker собери и проверь те же образы, что поедут на пилот. Для испытания изолированного стенда используй команды ниже. Укажи новый каталог. Флаг `--sbom` требует локального плагина `docker sbom` с выводом CycloneDX. Для сверки уведомлений достаточно `--inventory`. Для проверки версий бинарных пакетов нужны и ведомости CycloneDX с флагом `--sbom`. Для проверки реестра укажи абсолютный путь к доверенному `llvm-readelf` или `readelf`. Для эталона использован LLVM 18 из Android NDK 27.1.12297006. Различия деманглера или формата вывода могут изменить ведомость и требуют проверки. Все обращения к поставщикам в этом примере скачивают публичные индексы. Список локальных пакетов им не передаётся.

```sh
npm run sdk:build || exit 1
qa="$(mktemp -d)"
reader="$(command -v llvm-readelf || command -v readelf)"
test -x "$reader" || exit 1
node infra/qa/production.mjs --console --restricted --inventory="$qa/images" --sbom --readelf="$reader"
curl -fsS https://security-tracker.debian.org/tracker/data/json -o "$qa/debian.json"
curl -fsS https://secdb.alpinelinux.org/v3.24/main.json -o "$qa/main.json"
node infra/qa/image-advisories.mjs "$qa/images" "$qa"
node infra/qa/image-versions.mjs "$qa/images" --fetch
node infra/qa/debian-review.mjs "$qa/images"
```

Для передачи готовых образов добавь `--export-images` к команде с `--console --restricted --inventory --sbom --readelf`. Используй Docker с хранилищем containerd, [API 1.49+](https://docs.docker.com/reference/cli/docker/image/inspect/) для сверки с `--platform` и [экспорта одной платформы](https://docs.docker.com/reference/cli/docker/image/save/). У сборки индекс может включать аттестации. Перед экспортом сверяем исходный ID и отдельно получаем ID манифеста нужной архитектуры. В опись переносимого архива входит второй ID. Сверяем его с индексом OCI и с импортированным образом. Экспорт читает `manifest.json` и, при наличии, [индекс OCI](https://github.com/opencontainers/image-spec/blob/main/image-layout.md) из созданного Docker архива командой `tar`. Набор тегов в каждом списке должен совпасть с проверенной ведомостью. В `images/bundle/` попадут шесть проверенных образов с тегами версии и случайным идентификатором сборки, две конфигурации Compose без загрузки из реестра и шесть ведомостей. Образы мониторинга, рабочие тома и настройки сюда не входят. Сумму `images.json` передай по отдельному защищённому каналу. Сверь набор через `node scripts/images.mjs "$IMAGES" "$IMAGE_PIN"`. Проверь [импорт и запуск](site/src/content/docs/ru/docs/production.md#offline-images) в отдельном локальном Docker. Смена тега при импорте и параллельная работа с каталогом исключены условиями проверки. Внешняя передача и лицензии компонентов требуют отдельной проверки.

Для прогона обновления на копии исходников задай `KIVRI_SOURCE_REPOSITORY` с путём к Git с коммитом `3943aff35b81dafa4bbbe004534a1a9852fab202`. Выполни `node infra/qa/production.mjs --console --restricted --upgrade-from-030`. Стенд использует белый список входов сборки, без чтения пользовательских данных, загрузки Git и смены ветки. Совпадение Compose и схемы обязательно. На остановленной базе 0.3.0 сверь состояние утилитой из 1.0.0, отработай возврат на исходной стороне до записи, проверь права и объекты на восстановленной копии. Возраст архива без времени начала проверяй отдельно.

[Сверка уведомлений](infra/qa/image-advisories.mjs) использует `dpkg` и `apk` из локальных базовых образов без сети. Сохрани их в Docker до завершения сверки. Команда сравнивает все шесть ведомостей по отдельности, сохраняет хеши входных файлов и пишет новый `advisories.json` в папку образов. Для повторной сверки сохрани прежний отчёт под другим именем. Ненулевой код при отставании от опубликованного исправления требует обновить образ и перепроверить стенд. Проверь `unknown`, `open` и отдельные бинарники вручную. Список относится к исходным пакетам. Потребуется определить, входит ли затронутый компонент в исполняемый образ и доступен ли он в данной конфигурации.

[Сравнение версий](infra/qa/image-versions.mjs) с `--fetch` требует локальный Docker и закреплённые сборочные образы для нужной архитектуры. Временные контейнеры без root и без каталогов хоста скачивают подписанные индексы Debian, PGDG и Alpine main. Команда создаёт `candidates.json` один раз. Для повторной проверки без сети выполни `node infra/qa/image-versions.mjs "$qa/images"` на сохранённых данных с проверенным SHA-256. Это воспроизведение прежнего сравнения. Для свежих результатов выбери новый каталог и снова получи индексы.

Сверяются архитектура, имя и версия исходного пакета, версия бинарной сборки с суффиксами вида `+b1` и состав ведомостей всех ролей. При расхождении проверь, какое изменение предложил поставщик, и повтори сборку и тесты. Подпись индекса проверяется при скачивании. Сам файл `candidates.json` не подписан. Бинарник Nginx из nginx.org требует отдельной сверки. Команда добавлена после локального среза 0.3.0-rc.1.

[Состав рабочих слоёв](infra/images/runtime.sh) задан отдельно для сервера, PostgreSQL и двух вариантов копирования. Проверяй зависимые библиотеки и явно загружаемые модули. В API и копировании нет оболочки, для команд используй `docker compose exec codepush node …`. [Инвентаризация](infra/qa/image-inventory.mjs) извлекает происхождение пакетов и перечни файлов ОС без запуска менеджера пакетов. В `*.files` перечислены обычные файлы в каталогах библиотек и команд без локалей, кода приложения и его npm-зависимостей. Для них смотри также CycloneDX и проверку зависимостей.

[Контроль реестра](infra/qa/debian-review.mjs) сверяет шесть ведомостей с [226 решениями](infra/qa/debian.md). Проверяются платформа, состав по ролям, статусы и приоритеты, версии с исправлениями, неизвестные источники, хеши файлов ОС и результаты чтения ELF. Состав Debian 13 определяется по `*.release`. Для прежних образов Debian 12 используй прежнюю версию сверки. Отсутствие сведений о дистрибутиве прерывает проверку. При расхождении изучи изменившиеся файлы и записи, перепроверь применение в исходниках, обнови решение, доказательства и хеши. Не переноси выводы на новый digest только по совпадению списков. Для другого процессора нужна собственная оценка. Версии пакетов PGDG сверяются по своему индексу. Уведомления о PostgreSQL и Nginx проверяются отдельно.

При наличии локального сборщика для требуемой архитектуры можно передать `DOCKER_DEFAULT_PLATFORM=linux/amd64` или `linux/arm64` в команду стенда. Используй новый каталог и проверяй платформу в `images.json`. Эмуляция не даёт замеров для целевого оборудования. [Чтение ELF](infra/qa/native-components.mjs) выполняется в закрытом временном каталоге, не следует по символьным ссылкам и сохраняет в `*.native.json` только имена, хеши, зависимости и признаки из [разбора glibc и GCC](infra/qa/debian.md#native). Учитывай, что отсутствие символа не доказывает отсутствие кода.

Перед первой сборкой задай [права томов и лимит временного хранилища](site/src/content/docs/ru/docs/production.md#restrict-container-privileges). Базовый Compose работает без root. Прежний том PostgreSQL переносится [через резервную копию](site/src/content/docs/ru/docs/operations.md#back-up-and-restore) после проверки копии старым комплектом. Движки Prisma проверяются отдельным запуском без сети при сборке.

## Зависимости и обновления

Сначала оцени, можно ли использовать Node, Web API или код из проекта. При добавлении пакета проверь владельца, официальный репозиторий, точную версию, изменения, лицензии, скрипты, дерево зависимостей и advisories. Прямые версии закреплены. Установку проводи с `--ignore-scripts`. Новый хук требует проверки перед внесением в `scripts/check-dependencies.mjs`. Не отключай сверку целостности и не обходи проверку через `--force`.

Команда `npm run deps:check` обращается к npm. В изолированной сети доступен первый этап с `-- --offline`. Подписи и база известных проблем требуют сети. Для ротации образов обнови тег и digest вместе, повтори тесты восстановления. Версии CLI, SDK, podspec, сервера, админки, сайта, Docs MCP, OpenAPI и примеры установки проверяй при каждом релизе.

Для Android сравни [суммы Gradle](https://gradle.org/release-checksums/) с [distributionSha256Sum](https://docs.gradle.org/current/userguide/gradle_wrapper.html#sec:verification) и JAR. Сверь изменения обоих скриптов запуска с плагином React Native. После проверки обнови `scripts/gradle-check.mjs`. При смене версии проверь загрузку с новым кэшем Gradle.

Для сборки комплекта выполни `npm run pack:kit` после успешных сборок, `npm run deps:sbom` и `npm run pack:release`. Используй чистую копию без локальных данных. Скрипт сверяет контрольные суммы и байты с отдельной сборкой из текущих исходников, исключает рабочие данные и ищет известные форматы секретов. Если исходники изменились после `pack:release`, повтори сборку и соответствующие тесты. Используй те же версии Node, npm, компиляторов и те же параметры Vite. Для локального `npm pack` предусмотрен одноразовый кеш без общей конфигурации и сетевых запросов. Проверь состав вручную перед передачей. В каталоге `artifacts` выполни `shasum -a 256 -c kivri-1.0.0-kit.zip.sha256`. После распаковки в корне комплекта выполни `shasum -a 256 -c CONTENTS.sha256`. Подлинность внешней суммы сверяй по доверенному каналу.

При упаковке ZIP `scripts/operator.mjs` берёт из заранее заполненного кеша npm ровно пять архивов текущих зависимостей CLI и SDK. Перед сборкой обязательна обычная установка корня и SDK с отключёнными сценариями. Нужен кеш с оригинальными URL npm. Сборка использует `npm pack --offline --ignore-scripts` по адресу из lock-файла, сверяет целый архив по SHA-512 и состав с текущим списком, включая лицензии. Проверь [формат lock-файла npm](https://docs.npmjs.com/cli/v11/configuring-npm/package-lock-json/) при смене инструмента. Приватный проект в `artifacts/` внутри ZIP устанавливается отдельной копией, без подключения к реестру. В исходниках его файлы на диск не записываются. `inspect-kit.mjs` повторно составляет оба манифеста из проверенных байтов. В `infra/qa/kit.sh` клиентская проверка начинается с пустого кеша до общей установки зависимостей.

Для сверки без установки передай доверенную сумму из независимого источника в `KIT_SHA256` и выполни `bash infra/qa/kit.sh --inspect`. Развёрнутый каталог можно проверить командой `node scripts/inspect-kit.mjs` после аутентификации ZIP. Полный режим `--offline` опирается на подготовленные кеши npm и Prisma, установленные Node 24, npm, Git и Chrome. Он отключает сетевую проверку реестра, которую нужно провести отдельно на той же ревизии. Выход наружу запрети политикой сети. Не переноси личный npm-кеш и файлы авторизации. Если задан `KIVRI_PREVIOUS_CLI`, полный прогон включает проверку обновления.

Для локального кандидата допускается суффикс `-rc.N` с положительным номером. В отдельной копии выровняй версии в манифестах и lock-файлах, podspec, API и ссылке на локальный SDK в lock-файле примера. Пример сохраняет собственную версию. Повтори установку, проверку и сборку. Перед записью ZIP [упаковщик](scripts/pack-kit.mjs) сверяет [каталог сценариев](scripts/check-test-catalog.mjs) с отобранными исходниками. Встроенные в CLI файлы Console, архив SDK, локальный запуск, схема БД, манифесты, лицензии и lock-файл должны совпасть с комплектом. Сверяются также включённые в npm-архивы исходники CLI и SDK. Для проверки скомпилированных файлов обязательна повторная сборка из ZIP. Смена исходников между сборками требует повторных `npm run console:build` и `npm run pack:release` из одной копии. Сверь имена пакетов, `SHA256SUMS` и встроенный SDK. Для кандидата `infra/qa/kit.sh` указывает метку `rc` в локальной имитации публикации npm без сети. Публичный workflow по-прежнему принимает только стабильные версии.

Для одного набора файлов с теми же правами, ведомостями и инструментами `pack:kit` использует фиксированный порядок и служебную дату ZIP 1 января 1980 года. Она не обозначает дату выпуска. В `infra/qa/kit.sh` дважды собирается комплект с разными часовыми поясами и побайтно сравнивается результат. Новая ведомость CycloneDX содержит свои дату и идентификатор. При её замене ожидай другую сумму ZIP. Для исходного локального кандидата 0.3.0-rc.1 сверяй [сумму готового файла](VERIFICATION.md#local-rc), так как нормализация добавлена позже.

Чтобы сохранить предыдущий архив того же релиза, используй `KIT_VARIANT=docs-mcp npm run pack:kit`. Новый файл получит имя `kivri-1.0.0-docs-mcp-kit.zip`. После сверки SHA-256 по доверенному каналу запусти `KIT_VARIANT=docs-mcp KIT_SHA256="ВСТАВЬ_СУММУ" bash infra/qa/kit.sh` с подставленной суммой. Подробности установки и проксирования в [инструкции сайта](site/README.md#docs-mcp).
