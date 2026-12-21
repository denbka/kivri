# Пример модулей на React Native

Для обычной OTA запусти [таймер](../../../example/README.md) через `npm run demo:example -- both`. Ниже описана проверка модулей в Release на симуляторе iOS и эмуляторе Android. Понадобятся Node 24, npm, свободное место под нативную сборку и настроенная среда RN 0.87.1. Для iOS нужны Xcode и CocoaPods, для Android — JDK 17 с keytool, SDK и adb. На этом стенде использовались Apple Silicon и Android ARM64. Для обычного знакомства без сборки достаточно `npm run demo:modules`.

## Журнал запуска

В корне репозитория запусти `sh infra/qa/mobile/journal.sh` на macOS от обычного пользователя. Проверка компилирует код загрузчика iOS с Foundation и заглушкой React Native. Она временно запрещает запись в тестовый каталог, проверяет возврат к рабочему бандлу и отдельно повреждает этот файл. Для проверки реального запуска и Android используй сценарий ниже.

На Android для проверки журнала запусти `sh infra/qa/mobile/android-journal.sh` из корня с JDK 17, кешем Gradle 9.4.1 и Release AAR React Native 0.87.1, исходниками Android API 35. Можно указать `ANDROID_HOME`, `GRADLE_LIB`, `RN_VERSION` и `ANDROID_SOURCES_API`. Проверка использует реализацию org.json из локального SDK и заменяет AtomicFile тестовым классом на JVM.

## Проверка запуска по push

Стенд модулей ниже сохраняет стандартную активацию на следующем старте. Для проверки нового загрузчика в отдельном изолированном Release-приложении используй [пример с useLaunch](../../../site/src/content/docs/docs/sdk.md#delivery-timing) и новый runtime. Передай данные тестового сообщения в `handlePush` в фоне. Проверь, что до появления приложения журнал содержит только `pending` и прежний подтверждённый бандл. Включи запись кадров на тестовом устройстве. После открытия ожидай штатную заставку и новый экран, без перезапуска процесса. Заверши процесс до `ready()` и проверь восстановление.

Повтори без сигнала с задержкой ответа 700 мс и 3,2 с. Во втором случае работай на старом экране во время догрузки, набери текст, сверни приложение и вернись. Ввод должен сохраниться. Перезапусти процесс и проверь новую версию. Повтори с выключенным `foreground` и без сети. Сверь [результаты и ограничения](../field-checks.md#delivery-before-the-first-screen).

## Подготовка

В корне репозитория заполни локальный кэш проверенными версиями из lock-файлов. Запусти пример для одной платформы или обеих.

```sh
npm ci --ignore-scripts
npm ci --ignore-scripts --prefix sdk
npm ci --ignore-scripts --prefix example
npm run demo:mobile -- both
```

Можно заменить `both` на `ios` или `android`. Команда упакует CLI и SDK, возьмёт нативную часть `example` и подставит во временную копию экраны из `infra/qa/mobile/App.tsx`, установит пакеты из кэша npm и сверит их целостность с lock-файлами. Запустит локальный сервер, зарегистрирует владельцев и ключи, выполнит `init --policy`, `doctor`, `tsc` и сборку Metro. Если npm сообщает о пропущенном пакете в кэше, повтори установку для указанного проекта с доступом к реестру.

Оставь процесс запущенным. Во втором терминале перейди в путь из строки **Release project**. Для чистоты эксперимента используй пустой симулятор или эмулятор. Сборка имеет идентификатор `dev.nowpush.modulefixture`, тестовый ключ и локальный HTTP. Она непригодна для публикации.

## iOS

На запущенном чистом симуляторе Apple Silicon из каталога временного проекта выполни команды ниже. При нескольких симуляторах замени `booted` на UDID тестового устройства.

```sh
cd ios
pod install
NODE_BINARY="$(command -v node)" FORCE_BUNDLING=1 RCT_NO_LAUNCH_PACKAGER=1 \
  xcodebuild -workspace CodePushExample.xcworkspace -scheme CodePushExample \
  -configuration Release -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
  ARCHS=arm64 ONLY_ACTIVE_ARCH=YES CODE_SIGNING_ALLOWED=NO -derivedDataPath ../ios-build build
xcrun simctl install booted ../ios-build/Build/Products/Release-iphonesimulator/CodePushExample.app
xcrun simctl launch --terminate-running-process booted dev.nowpush.modulefixture
```

## Android

В отдельном терминале открой путь из **Release project**. Выполни напечатанную команду `adb reverse`, чтобы открыть эмулятору порт сервера на хосте. При нескольких устройствах укажи `adb -s SERIAL` для каждой команды. Для эмулятора x86_64 поменяй ABI.

```sh
cd android
./gradlew :app:assembleRelease -PreactNativeArchitectures=arm64-v8a
adb install app/build/outputs/apk/release/app-release.apk
adb shell am force-stop dev.nowpush.modulefixture
adb shell am start -W -n dev.nowpush.modulefixture/com.codepushexample.MainActivity
```

## Семь релизов

Убедись, что оба раздела показывают **built in**, флаг включён, а статус равен **current**. В первом терминале вводи название платформы для каждого следующего релиза. Счётчики независимы. Между публикациями перезапускай приложение дважды последней командой iOS или двумя последними командами Android. Сначала дождись **staged**, затем **current**. Повторно устанавливать приложение не нужно.

| Шаг | Что должно произойти |
| --- | --- |
| 1 | Обе команды поставили 1.0, платформа проверила хост, отдельный ревьюер согласовал комплект. |
| 2 | Training обновился до 1.1. Progress остался 1.0. |
| 3 | Progress обновился до 1.1. |
| 4 | Training вернулся к 1.0 из первого релиза. Progress остался 1.1. |
| 5 | Тестовая ошибка в Training прервала запуск до `ready()`. На экране **Held**. Перезапусти приложение ещё раз. Загрузится шаг 4. |
| 6 | Исправленный Training 1.3 запускается, Progress остаётся 1.1. |
| 7 | Оба раздела используют встроенный код. |

Команда `stats` в первом терминале покажет лейблы, переданные и повторно использованные байты, результат старта и события модулей. Для пятого шага ожидай `DeploymentFailed`. Идентификаторы установок фиксированы для двух тестовых устройств. В приложении используй случайный идентификатор на установку.

После проверки удали тестовое приложение с выбранного устройства. На Android закрой проброс через `adb reverse --remove tcp:PORT` с портом из первой команды. Введи `quit` для остановки сервера и удаления временного проекта, ключей и БД. Новый запуск создаёт новую инсталляцию. Старая сборка не подключится к её ключам.
