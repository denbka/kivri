# Состояние работы

Сводка синхронизируется с локальным журналом `.product-loop/state.json`. [Результаты](reports/), [критерии](METRICS.md) и [проверки сборки](VERIFICATION.md) доступны без журнала. Версия проекта — [Kivri 0.3.0](releases/v0.3.0.md). Для проверок OTA использовали изолированные стенды. Реальные приложения остаются за пилотом.

## Где посмотреть результат

[Обзор проекта](site/src/content/docs/ru/docs/projects.md#read-the-dashboard) · [Патчи Hermes](METRICS.md#hermes) · [После сбоя](site/src/content/docs/ru/docs/admin.mdx#recovery-after-a-failure) · [Режим доставки](site/src/content/docs/ru/docs/sdk.md#delivery-timing) · [CLI из приложения](site/src/content/docs/ru/docs/cli.md#deploy-from-the-app) · [Карта экранов](site/src/content/docs/ru/docs/admin.mdx#find-a-task) · [Сравнение релизов](site/src/content/docs/ru/docs/comparison.md) · [Ограничения пилота](HANDOFF.md)

[Автостоп и возврат к v1](infra/qa/field-checks.md#timer-auto) · [Повторить на таймере](example/README.md#failed-launch-drill)

<!-- product-loop:begin -->
## Product Loop

- **Цель** — Перестроить Kivri Console вокруг выбора и создания проекта, общего обзора iOS и Android и настроек. Упростить выпуск бандла и проверку результата на устройстве.
- **Статус** — done
- **Итераций начато** — 1
- **Следующий шаг** — Работа завершена
- **Подтверждение цели** — Проверен локальный путь от выбора или создания проекта через обзор, настройки и выпуск до согласования и подтверждённого запуска в тестовом хранилище SDK. Обе платформы, роли и старые ссылки сохранены. Из обзора к ревизии или восстановлению один переход. Демо изолировано от API, документация и интерфейс на трёх языках. Критерии локальной проверки выполнены. Пилот и публикация в задачу не входят.
- **Последний переход** — Масштабирование → Исследование рынка и проблем
- **Последние тесты** — Финальные исходники, Node 24, npm run verify в отдельной копии после пяти установок, SDK 59, сервер 47, интеграция 103. test:example, pack:release, обе суммы SHA-256, format:check, site:build, docs:build, docs:check, test:mcp 11/11. Полный test:browser с axe-core 7/7, 1320 сочетаний интерфейса и 36 диалогов. Для двух платформ проверены 4 команды init в режиме плана и 2 записи профиля во временный проект.
<!-- product-loop:end -->
