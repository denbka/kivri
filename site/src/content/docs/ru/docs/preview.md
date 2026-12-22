---
title: Предпросмотр релиза
description: Проверьте подпись и аудиторию до загрузки ZIP.
---

Сохраните до 100 вымышленных профилей в `samples.json` (до 1 МиБ). [Подключите CLI](/ru/docs/cli/) с ключом оператора или CI для нужного окружения.

```json
[
  {
    "clientUniqueId": "test-01",
    "appVersion": "1.0.0",
    "runtime": "ios-42",
    "platform": "ios",
    "attributes": { "tier": "pilot" }
  }
]
```

[Подготовьте бандл](/ru/docs/doctor/#validate-a-package-locally) в `./prepared` и [настройте подпись](/ru/docs/cli/#signing-keys) в проекте.

```sh
kivri push Wallet-iOS 1.0.0 --input ./prepared --rollout 10 \
  --audience '{"tier":["pilot"]}' --preview --devices @samples.json --json
```

Команда `push --preview` (или `release --dry-run --preview`) отправляет метаданные, подпись и примеры. ZIP и закрытый ключ остаются локально. Требуйте `ok: true` и `signature: verified`. Проверьте `requiresApproval` и причины решений по каждому профилю. Предпросмотр не резервирует метку и не гарантирует доставку.

## Охват и приватность [#reach-and-privacy]

`reach` оценивает число совместимых установок по псевдонимным данным за семь дней. При фильтре аудитории возможно значение `null`. Чтобы прекратить сбор, задайте `PREVIEW_REACH_ENABLED=false`. [Аналитика](/ru/docs/comparison/) останется доступной.
