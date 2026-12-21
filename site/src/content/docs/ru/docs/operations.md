---
title: База данных и резервные копии
description: Выберите хранилище, настройте мониторинг и восстановите согласованный снимок.
---

## База данных [#database]

[Compose](/ru/docs/server/) хранит SQLite в `./data`. Для параллельной записи используйте PostgreSQL. Задайте случайный шестнадцатеричный пароль `POSTGRES_PASSWORD`. При обслуживании используйте те же файлы Compose. Смена провайдера создаёт отдельную базу без переноса данных.

```sh
export COMPOSE_FILE=docker-compose.yml:docker-compose.postgres.yml
docker compose up -d --build
```

Для внешнего PostgreSQL используйте базовый файл с `DATABASE_PROVIDER=postgresql` и `DATABASE_URL` с TLS. После смены провайдера пересоберите образы.

## Объектное хранилище [#private-object-storage]

Задайте `S3_BUCKET`, `AWS_REGION` и `STORAGE_ENCRYPTION_KEY`. Разрешите чтение, запись, удаление и перечисление только под `S3_PREFIX` (по умолчанию `packages`). Для совместимого хранилища задайте HTTPS-адрес `S3_ENDPOINT`. См. [репликацию](/ru/docs/storage/).

## Мониторинг [#monitoring]

Задайте разные секреты `METRICS_TOKEN` и `GRAFANA_ADMIN_PASSWORD`. Откройте Grafana на `127.0.0.1:3001` и оповещения Prometheus на `127.0.0.1:9090/alerts`. Настройте независимый канал оповещений.

```sh
export COMPOSE_FILE=${COMPOSE_FILE:-docker-compose.yml}:docker-compose.monitoring.yml
docker compose up -d --build
```

## Резервное копирование и восстановление [#back-up-and-restore]

Сгенерируйте отдельный `BACKUP_ENCRYPTION_KEY` из 64 шестнадцатеричных символов. Храните оба ключа вне сервиса. При старте и затем ежедневно задача сохраняет базу и связанные объекты. По умолчанию остаётся семь копий. Выносите их на другой узел. Приостановите очистку и изменения схемы на время копирования.

```sh
docker compose --profile backup up -d --build
docker compose run --rm --no-deps backup save
docker compose logs backup
```

**Восстанавливайте только в пустое окружение.** Создайте новый проект Compose с тем же провайдером и ключами, пустым каталогом данных и префиксом бакета, исходным `BACKUP_DIR`. Остановите API и резервное копирование. Встроенный PostgreSQL сначала запустите через `docker compose up -d --wait postgres`. В `FILE` укажите имя снимка.

```sh
docker compose build backup
docker compose run --rm --no-deps backup verify "$FILE"
```

Продолжайте только после успешной проверки и только на пустом стенде.

```sh
docker compose run --rm --no-deps backup restore "$FILE"
```

После сбоя начните заново на чистом стенде. До переключения трафика проверьте известный подписанный релиз и его блоки.
