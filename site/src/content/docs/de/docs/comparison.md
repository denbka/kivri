---
title: Release-Vergleich
description: Vergleichen Sie Starts und übertragene Daten in einem Deployment.
---

Vergleichen Sie in einer App mit der [lokal erstellten CLI](/de/docs/cli/#deploy-from-the-app) das neueste signierte Release der Plattform mit dem vorigen passenden freigegebenen Release. Wählen Sie bei ausstehender oder abgelehnter Freigabe ausdrücklich ein freigegebenes Label. Bei einem Label sucht die CLI das vorige passende Release. Bei zwei Labels steht der Kandidat zuerst.

```sh
kivri bundle compare -p ios
kivri bundle compare v42 v41 -p ios --days 14 --json
```

Bei einem Paar enthält `comparison` im Ergebnis von `--json` den Serverbericht. Bei leerem Verlauf oder fehlender Vergleichsbasis liefert `comparison.reason` den Wert `no_release` oder `no_baseline`. Der folgende Befehl ist auch in 0.1.3 verfügbar.

```sh
kivri compare Wallet-iOS Staging --label v42 --baseline v41 --days 7 --json
```

Wählen Sie Releases mit gleicher Laufzeit und identischem Versionsbereich. Ohne Labels wird das jüngste kompatible Paar gewählt. Gestoppte Releases zählen mit, ausstehende und abgelehnte sind ausgeschlossen. Zeitraum 1–365 Tage.

- `failurePp` ist die Differenz in Prozentpunkten. Ein Anstieg von 1 % auf 3 % ergibt +2. Jede meldende Installation zählt einmal. Fehler haben Vorrang.
- `insufficient` bedeutet, dass ein Release oder genügend Daten fehlen (Standard 20 je Seite). `reusePercent` zeigt den Anteil der durch Cache und binäre Patches eingesparten Bytes.

Der Vergleich ändert die Auslieferung nicht. Für automatische Stopps nutzen Sie den [Regressionsschutz](/de/docs/regression/).
