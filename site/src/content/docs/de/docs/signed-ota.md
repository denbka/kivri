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

Der reguläre native Build speichert auch die [lokale Hermes-Basis](/de/docs/cli/#hermes-patches) für das erste Update.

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
  --expected-label v2 --expected-hash "$TRUSTED_HASH" --interactive
```

Für den [Produktivbetrieb](/de/docs/rollout/) geben Sie beim Signieren `--allow-deployments Production` nur bei gemeinsamer Laufzeit, gleicher Vertrauensdomäne und kompatibler App-Konfiguration an. Signieren Sie sonst einen eigenen Build.

## Zielgruppen und Flags [#targeting-and-flags]

Begrenzen Sie Angebote nach Installationsmerkmalen oder ändern Sie ein [Flag](/de/docs/flags/) unabhängig vom Release. Alle Merkmale müssen passen, je Merkmal reicht ein Wert. Verwenden Sie diese Angaben nie zur Autorisierung.

Setzen Sie `LABEL` auf das Label eines aktiven Releases.

```sh
kivri patch Wallet-iOS Staging "$LABEL" --audience '{"country":["FR","IT"]}'
```

## Absturzbericht abgleichen [#incident]

Nutzen Sie das Profil und den nativen Build aus dem Bericht. Eine Source Map kann den gesamten Quellcode enthalten. Speichern Sie die endgültige Map privat außerhalb des Bundle-Verzeichnisses im Build-Archiv. Für Hermes benötigen Sie die kombinierte Map von Metro und Hermes für **genau diesen** Bytecode. Geben Sie die Map beim Signieren eines gewöhnlichen Bundles an.

```sh
kivri deploy -p ios --input ./prepared --source-map "$PRIVATE_MAP" \
  --data-version 2 --reads-data 1..3 --rollout 5 --preview
```

Das Beispiel schreibt Format 2 und liest die Formate 1 bis 3. Ersetzen Sie diese Zahlen durch getestete Werte. Übergeben Sie die gleichen Optionen in [beiden geschützten Jobs](/de/docs/fingerprint/#reviewed-release). Nur der SHA-256-Hash der Map wird mitsigniert. Die CLI unterstützt lokale v3-Maps bis 128 MiB einschließlich eingebetteter Abschnitte. Sie ruft keine externen Abschnitte ab.

Öffnen Sie im Wiederherstellungsbericht **Absturzbericht abgleichen**. Vergleichen Sie App, Umgebung, Plattform, Binärversion, Runtime, Label, Sequenz und vollständigen Paket-Hash mit den [Start-Tags](/de/docs/sdk/#launch-context). Setzen Sie `PACKAGE_HASH` auf den gemeldeten Hash. Leserechte genügen. Wählen Sie einen Befehl für den entsprechenden Stackframe.

```sh
kivri trace v2 -p ios --expected-hash "$PACKAGE_HASH" --source-map "$PRIVATE_MAP" --line 40 --column 7 --json
kivri trace v2 -p ios --expected-hash "$PACKAGE_HASH" --source-map "$PRIVATE_MAP" --offset 129828 --json
```

Zeile und Spalte beginnen bei JavaScript mit 1. Der Bytecode-Offset für Hermes beginnt bei 0 und gilt nur für dasselbe Bundle. Bei einer fehlenden oder abweichenden Map lässt sich die Zeile nicht bestimmen. Die CLI prüft die Signatur mit den lokalen öffentlichen Schlüsseln und gibt Dateiname und Position aus. `revision` ist die aktuelle Serverrevision. Das Gerät bestätigt sie nicht.

Öffnen Sie **Release und Flags** oder ergänzen Sie `bundle recovery` um `--changes`. Im Zeitraum erscheinen bis zu sechs aktuelle Ereignisse des Labels, sechs wirksame Einstellungsänderungen der Umgebung und die letzte Fehlermeldung zu diesem Label. Die Eingangsreihenfolge belegt keine Ursache. Prüfen Sie Änderung und freigegebenen Ersatzwert, bevor Sie ein Flag abschalten.

## Gespeicherte Daten vor dem Rollback prüfen [#saved-data]

Pausieren Sie zuerst die Verteilung. Ein fehlgeschlagener Teststart kann beim erneuten Öffnen zurückgesetzt werden. Nach einem bestätigten Start benötigt das Gerät ein neueres signiertes Release. Erst die Bestätigung der Korrektur durch dieselbe Installation zählt. Fehlt die Meldung, bleibt das Ergebnis offen.

CLI und Server vergleichen den signierten Lesebereich des Zielstands mit allen späteren Schreibformaten derselben Runtime in der Umgebung. Pausierte Releases und Zwischenstände zählen mit. `--data-version N` allein bedeutet, dass nur N lesbar ist. Bei Inkompatibilität bleibt das Rollback gesperrt. Veröffentlichen Sie eine kompatible Korrektur. Bei fehlenden Angaben testen Sie den älteren Code mit Kopien aktueller Daten. Bestätigen Sie dies im Terminal oder mit `--data-compatible` in einem separaten, autorisierten Betreiber-Job. Signieren Sie nach Revisionsänderungen erneut.

Die Prüfung setzt korrekte Angaben und einen vollständigen Verlauf voraus. Testen Sie auch den eingebetteten Code, ältere Binärversionen, andere Runtimes und gemeinsam genutzte Speicher. Halten Sie Schreibvorgänge bis `ready()` umkehrbar. Die native Wiederherstellung kann den Server offline nicht abfragen.
