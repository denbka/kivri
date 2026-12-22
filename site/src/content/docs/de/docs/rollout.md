---
title: Freigabe und stufenweiser Rollout
description: Beginnen Sie mit 1 %, prüfen Sie die Starts und stoppen Sie bei Bedarf neue Angebote.
---

`Production` und `Prod` erfordern standardmäßig eine unabhängige Freigabe. Aktivieren Sie den Schutz für eigene Deployments mit `kivri protection Wallet-iOS Live --set true`. Bei [Modulen](/de/docs/module-release/) stimmen auch die Verantwortlichen ab.

## Kleine Testgruppe [#ship-a-canary]

[Signieren Sie für beide Umgebungen](/de/docs/signed-ota/#release-and-rollback). Setzen Sie `STAGED_HASH` auf den geprüften `packageHash`. Ersetzen Sie `v1` durch das neue Production-Label.

```sh
kivri promote Wallet-iOS Staging Production --expected-hash "$STAGED_HASH" --rollout 1
kivri rollout Wallet-iOS Production v1 --set \
  '{"enabled":true,"intervalMinutes":30,"minDevices":50,"failurePercent":2}'
kivri ls Wallet-iOS Production --json
```

Eine andere Person prüft Hash, Geltungsbereich, Rollout und aktuelle Revision. Ersetzen Sie `2` durch diese Revision. Laden Sie bei HTTP 409 das Release erneut.

```sh
kivri review Wallet-iOS Production v1 approve --revision 2
kivri analytics Wallet-iOS Production --days 7 --json
```

## Rollout-Stufen [#read-the-stages]

Die Stufen sind **1 → 5 → 25 → 50 → 100 %**. Im Beispiel erfordert jeder Schritt 30 Minuten und 50 meldende Installationen. Ein Fehler bei 50 erreicht 2 % und stoppt die Auslieferung beim nächsten Prüflauf. Die Überwachung läuft bei 100 % weiter. Eine Planänderung startet die erste Stufe erneut.

## Automatische Ausweitung begrenzen [#limit-automatic-expansion]

Ergänzen Sie `"autoLimit":5` im Plan. Vor **jeder** Stufe über 5 % prüft eine unabhängige Person das externe Monitoring und bestätigt die aktuelle Revision. Die Bestätigung gilt 15 Minuten. Der [Regressionsschutz](/de/docs/regression/) bleibt aktiv.

```sh
kivri ls Wallet-iOS Production --json
kivri rollout Wallet-iOS Production v1 confirm --revision 4
```

## Stoppen und wiederherstellen [#stop-or-recover]

`kivri patch Wallet-iOS Production v1 --disabled` stoppt neue Angebote sofort. Bereits geladener Code kann noch starten. Ein [signiertes Rollback](/de/docs/signed-ota/#release-and-rollback) in Production erfordert eine neue Freigabe. Prüfen Sie Gerätemeldungen anhand unabhängiger Messungen.
