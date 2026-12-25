---
title: Fingerabdruck des nativen Builds
description: Erkennen Sie native Änderungen vor dem Signieren eines JavaScript-Updates.
---

Erfassen Sie nach [init](/de/docs/sdk/) und der Installation nativer Abhängigkeiten den Fingerabdruck je Plattform. Speichern Sie `nowpush.config.json` mit `nativeFingerprint` zusammen mit den Build-Quellen im Repository.

```sh
kivri fingerprint -p ios --record
kivri fingerprint -p android --record
```

[Doctor](/de/docs/doctor/) und `release` prüfen den Wert auch mit `--input`. Bewahren Sie in CI eine separate Kopie aus dem vertrauenswürdigen Build auf und übergeben Sie sie mit `--expected-fingerprint`. Verwenden Sie dieselben CLI- und Abhängigkeitsversionen.

Stellen Sie bei Abweichungen die ursprünglichen Dateien wieder her oder führen Sie `init` mit neuer Laufzeit aus und veröffentlichen Sie einen neuen Build. `--record` überschreibt abweichende Werte nicht.

## Geschützte CI [#protected-ci]

Die Prüfung eines PR braucht weder Server noch Signaturschlüssel. Verwenden Sie in allen Jobs dieselbe CLI-Version. Bewahren Sie die Referenzen beider Plattformen bei den vertrauenswürdigen nativen Builds außerhalb des App-Verzeichnisses auf. Erstellen Sie sie **erst** nach Prüfung der nativen Eingaben, der exakten App-Version, des Loaders, der Laufzeit und der getrennten öffentlichen Schlüssel für Release und Einstellungen. Jeder Build erhält eine eigene Datei.

```sh
kivri baseline -p ios --project-dir ./mobile --out "$KIVRI_BASELINE"
kivri check -p ios --project-dir ./mobile --baseline "$KIVRI_BASELINE" --change fix --json
```

Der erste Befehl läuft im nativen Build-Job. Führen Sie den zweiten in einem sauberen Checkout des Kandidaten aus. Installieren Sie die Abhängigkeiten darin und verwenden Sie das ausgelieferte Profil. Die Prüfung startet weder Metro noch Projektskripte.

- `ota` bedeutet, dass die erfassten Eingaben übereinstimmen und der Autor eine Korrektur oder geänderte Assets angegeben hat. Prüfen Sie die Regeln des Vertriebskanals gesondert.
- `rebuild` nennt geänderte Gruppen oder verweist bei neuen Funktionen und nativen Änderungen auf den Store. Prüfen Sie `host`, `build`, `dependencies`, `sdk`, `codegen`, `linking` und `profile`.
- `unknown` bedeutet, dass Nachweise fehlen oder unsicher sind. Stellen Sie die ursprünglichen Eingaben wieder her. Beide Sperren liefern Exitcode 1.

Die statische Prüfung kann individuelle Build-Schritte, Umgebungsvariablen, transitive native Abhängigkeiten und JS-Verhalten übersehen. Prüfen Sie diese separat. Ein Fingerabdruck allein belegt den Inhalt der Binärdatei nicht. Dokumentieren Sie die Herkunft des Builds. Erstellen Sie niemals eine Referenz aus dem PR.

### Version aus der gebauten App [#built-version]

Bei mehreren Targets, Varianten oder einer berechneten Version übergeben Sie die geprüfte Zahl mit `-t 1.0.0` an `init`. Lesen Sie im geschützten nativen Build die Version der [fertigen .app](https://developer.apple.com/documentation/bundleresources/information-property-list/cfbundleshortversionstring) oder den [Versionsnamen im APK](https://developer.android.com/tools/apkanalyzer). Setzen Sie `APP` auf das .app-Verzeichnis und `APK` auf die APK-Datei aus dem Release-Build. Ersetzen Sie den ersten Befehl oben durch den Befehl für Ihre Plattform.

```sh
KIVRI_IOS_VERSION="$(plutil -extract CFBundleShortVersionString raw -o - "$APP/Info.plist")" &&
  kivri baseline -p ios --project-dir ./mobile --built-version "$KIVRI_IOS_VERSION" --out "$KIVRI_IOS_BASELINE"

KIVRI_ANDROID_VERSION="$(apkanalyzer manifest version-name "$APK")" &&
  kivri baseline -p android --project-dir ./mobile --built-version "$KIVRI_ANDROID_VERSION" --out "$KIVRI_ANDROID_BASELINE"
```

`--built-version` akzeptiert `1.0` als `1.0.0`. Die Version muss mit `appVersion` und jeder eindeutigen Angabe im Quellcode übereinstimmen. Der Parameter klärt nur die Versionswarnung in `baseline`. Eine PR-Prüfung oder Änderungen an nativen Eingaben lassen sich damit nicht übergehen. Behalten Sie den Suffix der Variante bei. Bewahren Sie das Artefakt zusammen mit der geschützten Referenz auf.

## Von der Prüfung zum Upload [#reviewed-release]

Bauen Sie Release ohne Signaturzugriff. Halten Sie private Source Maps außerhalb von `prepared`. Geben Sie den vollständigen SHA des ausgecheckten Commits an. Wählen Sie `fix` oder `assets` erst nach Prüfung des Diffs. Nutzen Sie im Signaturjob denselben Rollout und dieselben Umgebungen.

```sh
kivri check -p ios --project-dir ./mobile --baseline "$KIVRI_BASELINE" --change fix \
  --input ./prepared --commit "$KIVRI_COMMIT" --allow-deployments Production --rollout 10 --json
```

Prüfen Sie Herkunft, Commit, `packageHash`, Ziel, Zielgruppe und Rollout. Eine zweite Person hinterlegt `review` als geschütztes `KIVRI_REVIEW`. Ein Wert aus dem Kandidaten selbst würde den Schutz aufheben. Der Signaturjob wiederholt die Berechnung. Nutzen Sie vertrauenswürdige Werkzeuge außerhalb des Checkouts. Führen Sie keine Projektskripte mit Zugangsdaten aus. Setzen Sie `KIVRI_BASELINE` auf den geschützten Referenzpfad, `KIVRI_CHANGE=fix` und `KIVRI_COMMIT` auf den geprüften SHA. Der letzte Wert stammt standardmäßig aus `GITHUB_SHA` oder `CI_COMMIT_SHA`. Der Signaturjob erhält nur den PEM-Pfad oder die KMS-ARN.

Für [private Source Maps und Datenformate](/de/docs/signed-ota/#incident) verwenden Sie die gleichen Optionen `--source-map`, `--data-version` und `--reads-data` nach Bedarf in `check` und `scripts/publish.sh`. Die Prüfung bindet Map-Hash und Formatangaben.

```sh
PROJECT=Wallet-iOS PROJECT_DIR=./mobile ALLOW_DEPLOYMENTS=Production ROLLOUT=10 \
  KIVRI_EXPORT=update.zip bash scripts/publish.sh --input ./prepared
```

Übergeben Sie ZIP und JSON unverändert an einen unabhängigen Upload-Job. Übermitteln Sie `exportHash` aus dem Signaturjob über einen separaten vertrauenswürdigen Kanal. Der Uploader erhält die HTTPS-Adresse `CODEPUSH_SERVER_URL` und einen begrenzten `CODEPUSH_ACCESS_KEY`.

```sh
kivri upload Wallet-iOS Staging update.zip --expected-export "$EXPORT_HASH"
```

Der Export-Hash prüft beide Dateien und das erste Ziel. Ohne `KIVRI_EXPORT` lädt das Skript direkt mit dem Verwaltungsschlüssel hoch. Skript und `check` nutzen standardmäßig 10 %. Ein direktes `push` ohne gespeicherte Einstellung nutzt 100 %. Das Skript schützt nur diesen CI-Ablauf. Begrenzen Sie den Schlüsselzugriff auf geprüfte Jobs. Fordern Sie eine unabhängige Freigabe am Server.

Für einen kurzen Gerätetest signieren Sie für eine eigene Staging-App mit `--ttl-hours 24` in **beiden** Jobs und ohne `--allow-deployments`. Prüfen Sie den Start mit `kivri status -p ios`. Nach Ablauf wird kein neuer Download akzeptiert. Bestätigte Installationen bleiben erhalten. `--preview` prüft nur Metadaten. Ein Operator darf ein freigegebenes Artefakt nur innerhalb derselben Vertrauensgrenze an ein signiertes Ziel übertragen. Andere Schlüssel oder Laufzeiten erfordern ein separates signiertes Release.

## Wechsel von CodePush [#codepush]

Lassen Sie ältere Apps auf dem ursprünglichen Dienst. Entfernen Sie in einem eigenen Branch die alte Abhängigkeit, den nativen Loader und den JS-Startpunkt. Binden Sie Kivri mit neuen Schlüsseln und neuer Laufzeit ein. Bauen Sie die App neu und testen Sie beide Plattformen mit strikter Auslieferung. Stoppen Sie bei Problemen die Ausgabe in der betroffenen Umgebung. Trennen Sie beide Dienste bis zur Stilllegung der alten Builds. Die Rückkehr zum alten Loader braucht einen weiteren nativen Build.
