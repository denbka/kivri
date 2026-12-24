---
title: Freigabe und stufenweiser Rollout
description: Beginnen Sie mit 1 %, prüfen Sie die Starts und stoppen Sie bei Bedarf neue Angebote.
---

Neue Deployments außer `Stage` und `Staging` benötigen eine unabhängige Freigabe. Prüfen Sie bestehende Regeln und aktivieren Sie den Schutz bei Bedarf mit `kivri protection Wallet-iOS Live --set true`. Bei [Modulen](/de/docs/module-release/) stimmen auch die Verantwortlichen ab.

## Manueller Rollout in der Console [#manual-rollout-in-console]

Wählen Sie unter **Neues Bundle** die App, die Umgebung und den **Anfangsanteil**. Stellen Sie 5 % ein, prüfen Sie den **Plan** und führen Sie den Befehl unter **Senden** in der verbundenen App aus. Ohne explizite Angabe verwendet die CLI den gespeicherten Wert oder 100 %. Prüfen Sie bei einem ZIP die Metadaten in der Vorschau. Wählen Sie bei einer Abweichung die passende Datei.

```sh
npx --no-install kivri deploy -i -p ios --app Wallet-iOS -c Staging --rollout 5
```

Öffnen Sie **Rollout erweitern** in der Projektübersicht oder im letzten Release. Prüfen Sie Downloads, Installationen und Fehler dieses Labels in den letzten 24 Stunden. Bei einem kleinen Anteil kann es sein, dass keines der Testgeräte das Update erhält. Klären Sie Fehler vor einer Erhöhung. Wählen und bestätigen Sie den nächsten Anteil für iOS und Android getrennt. Geschützte Umgebungen können eine zweite Freigabe erfordern. Automatische Pläne haben eigene Einstellungen.

Eine Pause stoppt neue Angebote. Um installierten Code zu ersetzen, wählen Sie im Release **Zurücksetzen**. Prüfen Sie App, Umgebung und Quellhash in der verbundenen CLI oder laden Sie eine signierte Freigabe hoch. Nach einer eventuell erforderlichen Genehmigung erhalten alle geeigneten Geräte den alten Code als neues Pflichtupdate. [Mit dem Timer ausprobieren](/de/docs/sdk/#first-bundle-from-console).

## Pausiert starten und Stufen prüfen [#start-paused-and-monitor-a-stage]

Wählen Sie unter **Neues Bundle** die Option **Automatischen Rollout vorbereiten**. Öffnen Sie das pausierte Release und wählen Sie **Mit Plan starten**. Prüfen Sie Anteile, Mindestanzahl der Geräte, Intervall, Fehlerschwelle und automatisches Limit. Plan und Auslieferung starten mit derselben Revision. Geschützte Änderungen brauchen eine unabhängige Freigabe.

Für den zweiten CLI-Befehl brauchen Sie die Operatorrolle. Ersetzen Sie v2 und 1 durch das Label des letzten pausierten Uploads und dessen aktuelle Revision. Aktualisieren Sie bei einem Konflikt zuerst den Verlauf.

```sh
npx --no-install kivri deploy -i -p ios --app Wallet-iOS -c Staging --rollout 5 --disabled
kivri rollout Wallet-iOS Staging v2 start --revision 1 --set \
  '{"enabled":true,"steps":[5,25,100],"autoLimit":25,"minDevices":50,"intervalMinutes":30,"failurePercent":2}'
```

Das Intervall beginnt, sobald die Mindestzahl verschiedener Installationen ein Startergebnis für diese Stufe gemeldet hat. Leerlauf davor zählt nicht. Angezeigt werden die Gesamtzahl und die Zahl der über das volle Intervall beobachteten Installationen (`observed`). Ein früherer Stopp ist möglich, sobald Mindestanzahl und Fehlerschwelle erreicht sind. Im Beispiel ist über 25 % eine unabhängige Bestätigung nötig. Gezählt werden unterschiedliche Geräte vom Stufenbeginn bis zum Stopp oder zur Abfrage. `GET /api/management/apps/{app}/deployments/{deployment}/history?stage=1` liefert die Werte der letzten automatischen Stufe.

Ein Stopp verhindert neue Angebote. Erreicht der Teststart `ready()` nicht, lädt die App beim nächsten Öffnen das letzte funktionierende Bundle oder die integrierte Version. Bereits bestätigte Installationen brauchen eine Korrektur oder einen signierten Rollback. [Fehlstart testen](/de/docs/sdk/#failed-launch-drill).

Wenn die App [einen kritischen Fehler nach ready() meldet](/de/docs/sdk/#after-ready), hat der Fehler in derselben Stichprobe Vorrang vor einem Erfolg. Jede Installation zählt einmal. Der aktive Plan überwacht die aktuelle Stufe auch bei 100 %. Eine zusätzlich aktivierte Umgebungsrichtlinie prüft bei Eingang der Meldung ihr gleitendes Zeitfenster. Jede Regel wartet auf ihre Mindestzahl. Verspätete Meldungen zählen bei Eingang. Ein Stopp signiert kein Update.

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

Ohne `autoLimit` endet die automatische Ausweitung nach der ersten Stufe, auch bei gespeicherten Plänen. Explizite Grenzen bleiben bestehen. Ergänzen Sie `"autoLimit":5` im Plan. Vor **jeder** Stufe über 5 % prüft eine unabhängige Person das externe Monitoring und bestätigt die aktuelle Revision. Die Bestätigung gilt 15 Minuten. Der [Regressionsschutz](/de/docs/regression/) bleibt aktiv.

```sh
kivri ls Wallet-iOS Production --json
kivri rollout Wallet-iOS Production v1 confirm --revision 4
```

## Stoppen und wiederherstellen [#stop-or-recover]

`kivri patch Wallet-iOS Production v1 --disabled` stoppt neue Angebote sofort. Bereits geladener Code kann noch starten. Ein [signiertes Rollback](/de/docs/signed-ota/#release-and-rollback) in Production erfordert eine neue Freigabe. Prüfen Sie Gerätemeldungen anhand unabhängiger Messungen.
