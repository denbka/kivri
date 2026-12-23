---
title: Signierte OTA-Updates
description: Testen Sie die Demo und liefern Sie ein signiertes JavaScript-Update an Ihre React-Native-App aus.
---

## Lokale Demo [#run-the-local-demo]

Verwenden Sie Node 24 in einer frischen Projektkopie. Die Demo erstellt temporäre Schlüssel und eine Datenbank. Sie brauchen weder ein Gerät noch Docker.

```sh
git clone https://github.com/madreir/kivri.git
cd kivri
npm ci --ignore-scripts
npm ci --ignore-scripts --prefix sdk
npm run demo
```

Das SDK erhält sofort ein Flag und lädt das Bundle erst nach der Freigabe. Ein simulierter Neustart bestätigt den Start. Für die [Demo mit Console](/de/docs/modules/#try-a-selective-rollback) starten Sie `npm run demo:console`. Für einen echten iOS- oder Android-Build nutzen Sie die [Beispiel-App](/de/docs/sdk/#sample-app).

## Server und Schlüssel [#server-and-keys]

[Starten Sie den Server](/de/docs/server/) mit `STRICT_DELIVERY=true` und [verbinden Sie die CLI](/de/docs/cli/) als Administrator. Erstellen Sie je Plattform eine App und je Umgebung ein Deployment.

```sh
kivri keygen Wallet-iOS
kivri app add Wallet-iOS
kivri app signing Wallet-iOS --public-key ~/.kivri/keys/Wallet-iOS/codepush-public.pem
kivri deployment add Wallet-iOS Staging
kivri deployment add Wallet-iOS Production
```

[Konfigurieren Sie das SDK](/de/docs/sdk/) mit dem Staging-Deployment-Schlüssel, der öffentlichen PEM-Datei und der Laufzeit `ios-42`. Verwenden Sie einen [separaten Konfigurationsschlüssel](/de/docs/access/#pin-configuration-responses). Installieren Sie zuerst einen nativen Release-Build.

Im aktuellen Quellstand speichert der reguläre native Build auch die [lokale Hermes-Basis](/de/docs/cli/#hermes-patches) für das erste Update.

## Release und Rollback [#release-and-rollback]

Verknüpfen Sie das Projekt einmal im App-Verzeichnis. Die CLI verwendet den Schlüssel für `Wallet-iOS`. Für eine vorhandene PEM-Datei [geben Sie den Pfad beim Verknüpfen an](/de/docs/cli/#push-a-signed-update).

```sh
kivri link Wallet -p ios
```

Senden Sie nach einer JavaScript-Änderung das Update mit einem [eingeschränkten CI-Schlüssel](/de/docs/access/). Geben Sie die installierte App-Version an oder lassen Sie sie weg, um die Profilversion zu verwenden. Mit `--preview` prüfen Sie das Update ohne ZIP-Upload.

```sh
kivri push Wallet 1.0.0
kivri ls Wallet-iOS Staging --json
```

Öffnen Sie die App mit den Standardeinstellungen, warten Sie auf den Download und starten Sie sie neu. Prüfen Sie das Release in der [Analyse](/de/docs/admin/). Bleibt die Bestätigung aus, lädt der nächste Start die letzte funktionierende Version.

Stoppen Sie neue Angebote mit einem Operator-Schlüssel. Setzen Sie `LABEL` auf das fehlerhafte Release. Ein signiertes Rollback erzeugt ein neues Release mit höherer Sequenznummer. Bei gleichem Schlüssel übernimmt die CLI die geprüften Patch-Beschreibungen des Ziel-Releases. Bei einem Schlüsselwechsel mit `--source-public-key` nutzt das SDK Blöcke.

```sh
kivri patch Wallet-iOS Staging "$LABEL" --disabled
```

Setzen Sie nach einer fehlerhaften v2 etwa `TRUSTED_HASH` auf den gespeicherten Hash von v1.

```sh
kivri rollback Wallet-iOS Staging --target v1 \
  --expected-hash "$TRUSTED_HASH"
```

Für den [Produktivbetrieb](/de/docs/rollout/) geben Sie beim Signieren `--allow-deployments Production` nur bei gemeinsamer Laufzeit, gleicher Vertrauensdomäne und kompatibler App-Konfiguration an. Signieren Sie sonst einen eigenen Build.

## Zielgruppen und Flags [#targeting-and-flags]

Begrenzen Sie Angebote nach Installationsmerkmalen oder ändern Sie ein [Flag](/de/docs/flags/) unabhängig vom Release. Alle Merkmale müssen passen, je Merkmal reicht ein Wert. Verwenden Sie diese Angaben nie zur Autorisierung.

Setzen Sie `LABEL` auf das Label eines aktiven Releases.

```sh
kivri patch Wallet-iOS Staging "$LABEL" --audience '{"country":["FR","IT"]}'
```
