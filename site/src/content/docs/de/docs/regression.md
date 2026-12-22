---
title: Regressionsschutz
description: Halten Sie den Rollout an, wenn mehr Fehler als bei der Vergleichsversion auftreten.
---

Aktivieren Sie den Schutz nach dem ersten stabilen Release. Wählen Sie `LABEL` aus dem Verlauf. Ein geänderter [Rollout-Plan](/de/docs/rollout/) beginnt wieder bei der ersten Stufe.

```sh
kivri rollout Wallet-iOS Production "$LABEL" --set \
  '{"enabled":true,"minDevices":50,"intervalMinutes":30,"failurePercent":8,"regression":{"maxFailurePp":2,"sustainMinutes":15,"windowHours":24}}'
```

Prüfen Sie `guardState.status` im Release-Verlauf.

- `no_baseline` / `low_sample` — eine aktive kompatible Vorgängerversion oder genügend Meldungen fehlen. Beim Kandidaten zählt nur die aktuelle Stufe im Zeitfenster.
- `watching` — ab zwei Prozentpunkten Anstieg pausiert die Ausweitung. Nach 15 Minuten müssen neue Installationsergebnisse den anhaltenden Anstieg bestätigen. Duplikate reichen nicht.
- `healthy` erlaubt die Ausweitung. `stopped` sperrt neue Angebote und löst `autoStop` aus. Der absolute Grenzwert gilt auch während der Pause.
