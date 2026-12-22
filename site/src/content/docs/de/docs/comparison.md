---
title: Release-Vergleich
description: Vergleichen Sie Starts und übertragene Daten in einem Deployment.
---

```sh
kivri compare Wallet-iOS Staging --label v42 --baseline v41 --days 7 --json
```

Wählen Sie Releases mit gleicher Laufzeit und identischem Versionsbereich. Ohne Labels wird das jüngste kompatible Paar gewählt. Gestoppte Releases zählen mit, ausstehende und abgelehnte sind ausgeschlossen. Zeitraum 1–365 Tage.

- `failurePp` ist die Differenz in Prozentpunkten. Ein Anstieg von 1 % auf 3 % ergibt +2. Jede meldende Installation zählt einmal. Fehler haben Vorrang.
- `insufficient` bedeutet, dass ein Release oder genügend Daten fehlen (Standard 20 je Seite). `reusePercent` zeigt den Anteil wiederverwendeter Bytes.

Der Vergleich ändert die Auslieferung nicht. Für automatische Stopps nutzen Sie den [Regressionsschutz](/de/docs/regression/).
