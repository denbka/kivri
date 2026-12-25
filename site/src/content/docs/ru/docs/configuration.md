---
title: Переменные окружения
description: Настройте сервер, доставку и Console.
---

Начните с [установки сервера](/ru/docs/server/). Храните секреты вне репозитория. Чтобы применить изменения, пересоздайте затронутые контейнеры. В версии 1.0.0 строгая доставка, подпись настроек и глобальное согласование включены по умолчанию. При запуске через Node сервер по умолчанию слушает `127.0.0.1`.

- `ADMIN_ACCESS_KEY` — начальный ключ от 32 случайных символов. Проверьте вход другого администратора, затем удалите переменную и задайте `DISABLE_BOOTSTRAP_KEY=true`.
- `PUBLIC_BASE_URL` — адрес HTTPS для загрузок с устройств.
- `STORAGE_ENCRYPTION_KEY` — 32 байта в hex или base64. Сохраните копию.
- `BIND_ADDRESS`, `PORT`, `ADMIN_PORT` — в Compose по умолчанию 127.0.0.1, 3000 и 8080. Для Node без Docker задайте `LISTEN_HOST`.
- `STRICT_DELIVERY` — `true` отключает совместимость с ZIP и требует шифрования хранилища и HTTPS.
- `REQUIRE_SIGNED_CONFIG` — требовать [подписи ответов](/ru/docs/access/#pin-configuration-responses).
- `REQUIRE_SETTING_REVIEW` — требовать [согласования настроек](/ru/docs/settings-review/).
- `CI_ACCESS_KEY`, `CI_APP`, `CI_DEPLOYMENTS` — задайте все три или ни одной. Окружения перечислите через запятую.
- `AUTOMATION_INTERVAL_MS` — период обработки, по умолчанию 60 000 мс.
- `VITE_DOCS_URL` — адрес документации при сборке Console.

[Продакшен](/ru/docs/production/) · [База и резервные копии](/ru/docs/operations/) · [Оповещения](/ru/docs/notifications/) · [Корпоративный вход](/ru/docs/identity/)
