# Состояние работы

Сводка синхронизируется с локальным журналом `.product-loop/state.json`. [Результаты](reports/), [критерии](METRICS.md) и [проверки сборки](VERIFICATION.md) доступны без журнала. Результат выпущен как [Kivri 0.2.0](https://github.com/madreir/kivri/releases/tag/v0.2.0). Для проверок OTA использовали изолированные стенды. Реальные приложения остаются за пилотом.

## Где посмотреть результат

[Патчи Hermes](METRICS.md#hermes) · [После сбоя](site/src/content/docs/ru/docs/admin.mdx#recovery-after-a-failure) · [Режим доставки](site/src/content/docs/ru/docs/sdk.md#delivery-timing) · [CLI из приложения](site/src/content/docs/ru/docs/cli.md#deploy-from-the-app) · [Карта экранов](site/src/content/docs/ru/docs/admin.mdx#find-a-task) · [Сравнение релизов](site/src/content/docs/ru/docs/comparison.md) · [Ограничения пилота](HANDOFF.md)

<!-- product-loop:begin -->
## Product Loop

- **Цель** — Ускорить первое и последующие OTA Kivri. Добавить бинарный патч для Hermes сверх CDC, автоматическую базу нативной сборки и прозрачный выбор доставки. На одинаковых бандлах добиться расхода трафика на уровне Hot Updater или лучше, проверить скорость и устойчивость.
- **Статус** — done
- **Итераций начато** — 1
- **Следующий шаг** — Работа завершена
- **Подтверждение цели** — Патчи Hermes и выбор доставки проверены локально. На 26 одинаковых парах файлов размер совпал с Hot Updater, проверены резервная загрузка, подтверждение и откат. Для пользователя сохранена одна команда выпуска.
- **Последний переход** — Масштабирование → Исследование рынка и проблем
- **Последние тесты** — Node 24.24.0. SDK 46 → 59, сервер 47 → 47, интеграция 101 → 103, пример, упаковка, init и HBC-01–09. Оба сайта, Pages, Docs MCP, клавиатура и axe в Chrome. Изолированные Docker SQLite и PostgreSQL. Нативные проверки iOS 18.6 и Android 15, включая R8. Команды и результаты в VERIFICATION.md и infra/qa/e2e.md.
<!-- product-loop:end -->
