---
title: Подготовка к продакшену
description: Проверьте настройки, разделите трафик и отработайте восстановление.
---

## Проверка перед запуском [#inspect-the-deployment-before-starting-it]

**Только для новой установки.** В закрытой сессии с Node 24 укажите свой адрес для устройств. Сохраните созданные ключи в защищённом хранилище. Повторная генерация может лишить доступа к данным.

```sh
export BIND_ADDRESS=127.0.0.1
export PUBLIC_BASE_URL=https://updates.example.com
export STRICT_DELIVERY=true REQUIRE_SIGNED_CONFIG=true REQUIRE_SETTING_REVIEW=true
export ADMIN_ACCESS_KEY="$(openssl rand -hex 32)"
export STORAGE_ENCRYPTION_KEY="$(openssl rand -hex 32)"
export BACKUP_ENCRYPTION_KEY="$(openssl rand -hex 32)"
export METRICS_TOKEN="$(openssl rand -hex 32)"
export GRAFANA_ADMIN_PASSWORD="$(openssl rand -hex 32)"
export CONFIG_SIGNING_KEY_BASE64="$(openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 | openssl base64 -A)"
export DATABASE_PROVIDER=sqlite
export DATABASE_URL='file:/data/codepush.db?connection_limit=1'
export COMPOSE_FILE=docker-compose.yml:docker-compose.monitoring.yml
export COMPOSE_PROFILES=backup
npm run production:check
```

[Закрепите открытый ключ конфигурации](/ru/docs/access/#pin-configuration-responses) в приложении. Для встроенного PostgreSQL добавьте файл ниже.

```sh
export POSTGRES_PASSWORD="$(openssl rand -hex 32)"
export COMPOSE_FILE=docker-compose.yml:docker-compose.postgres.yml:docker-compose.monitoring.yml
npm run production:check -- --bundled-postgres
```

## Ограничение прав контейнеров [#restrict-container-privileges]

Базовый Compose уже запускает API и копирование без прав root и Linux capabilities. Корневая файловая система доступна только для чтения, `/tmp` ограничен, лимит файлов дампа памяти равен нулю. Сохраните штатный профиль seccomp Docker и полную рандомизацию адресов ASLR на хосте. Дополнительный профиль требует явно указать `CODEPUSH_RUN_AS`.

Выполните от имени владельца двух новых каталогов без прав root. Добавьте изолированный профиль последним. Задайте `BACKUP_TMPFS_SIZE` больше удвоенной суммы размеров распакованного дампа и объектов. Обеспечьте достаточно памяти. Значение 1 ГиБ подходит лишь для небольших снимков. Для встроенного PostgreSQL добавьте к проверке `--bundled-postgres`.

```sh
export CODEPUSH_RUN_AS="$(id -u):$(id -g)"
export DATA_DIR="$PWD/data" BACKUP_DIR="$PWD/backups"
mkdir -m 700 "$DATA_DIR" "$BACKUP_DIR"
export BACKUP_TMPFS_SIZE=1g
export COMPOSE_FILE="$COMPOSE_FILE:docker-compose.restricted.yml"
npm run production:check -- --restricted
docker compose config --quiet
```

Локальная проверка читает окружение или явно указанный `--env-file`. Отдельно проверьте TLS, пользователей контейнеров, хеши образов, доступ к томам и устройства.

## Публичные и закрытые маршруты [#separate-public-and-private-routes]

Через HTTPS с ограничением частоты откройте только `POST /device/resolve`, `POST /device/events` и `GET /device/chunks/{hash}`. Пример в `infra/edge/`. Оставьте управление, метрики и Console в закрытой сети. Исключите ключи, параметры и тела запросов из логов.

## Репетиция выпуска [#rehearse-a-release]

- Проверьте вход, снятие роли, отказ подписи и [независимое одобрение](/ru/docs/rollout/).
- На физических устройствах iOS и Android проверьте запуск без сети, пропуск push, нехватку места, обрыв загрузки и неподтверждённый старт.
- Остановите доставку, проверьте оповещения, смените ключи и подпишите откат. [Восстановите копию](/ru/docs/operations/#back-up-and-restore) на отдельном стенде, сверьте хеши и замерьте время. Организуйте независимый аудит безопасности.
