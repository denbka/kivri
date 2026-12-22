---
title: Ein Modul veröffentlichen
description: Signieren Sie ein Team-Artefakt, prüfen Sie den gesamten Satz und setzen Sie eine Version zurück.
---

Dieses Beispiel für [getrennte Auslieferung](/de/docs/modules/) nutzt eine neue Laufzeit. Vergeben Sie [getrennte Identitäten](/de/docs/access/) für Veröffentlichung, Teamprüfung und Endfreigabe. Verwenden Sie eigene Schlüssel für Teams, App und Konfiguration.

## 1. Schlüssel registrieren [#1-register-trusted-keys]

Speichern Sie als Administrator `policy.json` mit dem geprüften öffentlichen PEM des Teams. Bewahren Sie eine geprüfte Kopie in CI auf. Plattform, Modus und Vertrag sind für die Laufzeit festgelegt.

```json
{
  "platform": "ios",
  "mode": "split",
  "contract": "1.0.0",
  "hostTeam": "platform",
  "modules": {
    "training": { "team": "practice", "publicKey": "TEAM_PUBLIC_PEM" }
  }
}
```

```sh
kivri module policy Wallet-iOS Staging --runtime ios-split-1 \
  --policy @policy.json --revision 0
kivri module ls Wallet-iOS Staging
kivri module status Wallet-iOS Staging --runtime ios-split-1
```

## 2. Team-Artefakt signieren [#2-sign-the-team-artifact]

Bereiten Sie `training.js` als CommonJS vor. Signieren Sie im Team-Job und laden Sie mit eingeschränktem Schlüssel hoch. Version und Signatur sind unveränderlich. Geben Sie Abhängigkeiten über `--requires` an.

```sh
kivri module publish Wallet-iOS Staging training --runtime ios-split-1 \
  --policy @policy.json --file training.js --version 1.0.0 \
  --requires '{"host":"^1"}' -k "$PRACTICE_PRIVATE_PEM" --out training.json
kivri module upload Wallet-iOS Staging --runtime ios-split-1 \
  --policy @policy.json --artifact @training.json
```

## 3. Gesamten Satz prüfen und signieren [#3-check-and-sign-the-complete-set]

```sh
kivri module plan Wallet-iOS Staging --runtime ios-split-1 \
  --set '{"training":"1.0.0"}' --out lock.json
```

Prüfen Sie in `lock.json` die freigegebene Basis, den Richtlinien-Hash, die genauen Versionen und Signatur-Hashes. Bauen Sie den Host in einem sauberen Verzeichnis. Wählen Sie eine Sequenz über allen früheren Releases, auch abgelehnten.

```sh
kivri module release Wallet-iOS Staging --runtime ios-split-1 \
  --policy @policy.json --lock @lock.json --input build/host \
  -t 2.0.0 --sequence 1 --rollout 5 -k "$KEY_FILE" --out update.zip
```

Für `bundle` veröffentlichen Sie signierte Quell-Hashes und sichern die genauen Quellen in CI. Übergeben Sie das fertige Bundle und `--sources @paths.json` mit der Quelldatei je Modul.

## 4. Prüfen und ausliefern [#4-review-and-roll-out]

Führen Sie `kivri upload Wallet-iOS Staging update.zip` mit der zugehörigen Metadatendatei aus. Alle betroffenen Teams müssen zustimmen, beim ersten Release auch das Host-Team. Eine unabhängige Person entscheidet zuletzt. Verwenden Sie hier drei Identitäten und lesen Sie vor jeder Stimme die aktuelle Release-Revision.

```sh
kivri module approve Wallet-iOS Staging v1 --runtime ios-split-1 \
  --team practice --revision 1
kivri module approve Wallet-iOS Staging v1 --runtime ios-split-1 \
  --team platform --revision 2
kivri review Wallet-iOS Staging v1 approve --revision 3
```

## 5. Ein Modul zurücksetzen [#5-roll-back-one-module]

Beenden oder pausieren Sie den Rollout. Übernehmen Sie nur `training` aus v1 und behalten Sie alle anderen Versionen des letzten freigegebenen Satzes bei.

```sh
kivri module plan Wallet-iOS Staging --runtime ios-split-1 \
  --name training --label v1 --out rollback.json
```

Für die lokale Ansicht nutzen Sie `--set '{"training":null}'`, sofern die Abhängigkeiten dies erlauben. Signieren Sie erneut mit `--lock @rollback.json` und höherer Sequenz und holen Sie neue Freigaben ein. Planen Sie für jedes Deployment separat.
