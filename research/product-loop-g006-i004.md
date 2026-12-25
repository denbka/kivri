# Итерация 4 · research

<!-- product-loop:begin -->
## Product Loop

- **Цель** — Довести Kivri до локальной сборки 1.0.0 по ROADMAP.md с простым первым выпуском, защищённым CI, восстановлением и эксплуатацией
- **Гипотеза** — Единая инструкция с возрастом подтверждённого снимка, возвратом в пустой контур, проверкой прав и воспроизводимой нагрузкой уменьшит число слепых решений при запуске self-hosted.

### Исследование рынка и проблем
- **Данные** — В 0.3.0 health читает дату только из имени, verify не даёт возраста снимка, а тест на 500 resolve смешивает профиль нагрузки и скорость генератора. AWS рекомендует пробное восстановление https://docs.aws.amazon.com/wellarchitected/latest/reliability-pillar/rel_backing_up_data_recovery_testing.html. PostgreSQL описывает согласованные снимки https://www.postgresql.org/docs/17/backup-dump.html. Expo предлагает оценивать изменившиеся байты https://docs.expo.dev/eas-update/estimate-bandwidth/. Для Kivri нужно отдельно мерить персональную подпись и статичные данные. Полевой трафик неизвестен.
<!-- product-loop:end -->
