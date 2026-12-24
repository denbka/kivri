---
title: CLI-Referenz
description: Verbinden Sie die CLI mit der Verwaltungs-API und bereiten Sie ein signiertes Release vor.
---

## Installation und Anmeldung [#install-and-log-in]

Das Paket [`@kivri/cli`](https://www.npmjs.com/package/@kivri/cli) enthält den Befehl `kivri`. Installieren Sie es mit Node 24 über npm. Leiten Sie den Schlüssel aus dem Secrets-Manager an `kivri login --server https://admin.example.org/api --key-stdin` weiter. Die CLI prüft den Schlüssel und speichert nur die URL in `~/.kivri.json` (0600). Jeder weitere authentifizierte Befehl fragt einmal nach dem Schlüssel. Nutzen Sie für die Automatisierung beide Umgebungsvariablen.

Rotieren Sie bisher in `~/.kivri.json` gespeicherte Schlüssel. Ersetzen Sie die alte Datei durch erneutes `kivri login`. Stoppen Sie bei Updates von 0.1.0 zuerst den alten lokalen Dienst und wiederholen Sie `kivri link`. Behalten Sie Ihre Signaturschlüssel.

```sh
npm install -g --ignore-scripts @kivri/cli@0.3.0
kivri --version --json
kivri --help
kivri push --help
kivri help all
kivri module --help
```

Setzen Sie in CI sowohl `CODEPUSH_SERVER_URL` (interne Verwaltungsadresse) als auch `CODEPUSH_ACCESS_KEY` ([eingeschränkter Schlüssel](/de/docs/access/)). Prüfen Sie die Identität mit `kivri whoami`. Protokollieren Sie keine Ausgaben bei der Schlüsselerstellung oder -rotation.

## Console-Projekt verbinden [#connect-a-console-project]

Verwenden Sie für `connect` die CLI, die Console und den Server in Version 0.3.0. Setzen Sie auf dem [eigenen Server](/de/docs/server/) `PUBLIC_BASE_URL` auf die HTTPS-Geräteadresse und aktivieren Sie [signierte Einstellungen](/de/docs/access/#pin-configuration-responses). Erstellen Sie ein Console-Projekt. Verwenden Sie einen sauberen React-Native-Checkout mit npm, einer Registrierung in `index.js` und einem Standard-Host in Swift oder Kotlin.

Kopieren Sie die Befehle aus der **Projektübersicht**. Das Terminal verbirgt die Schlüsseleingabe. Vergleichen Sie App-Namen, Binärversionen, Geräteadresse und Konfigurationsschlüssel-ID mit den vertrauenswürdigen Servereinstellungen. Das Beispiel zeigt ein neues Projekt mit Revision 1. Übernehmen Sie ID und Revision aus der Console. Prüfen Sie vor der Anwendung beide URLs, Schlüssel-ID und Revision unabhängig. Die CLI verlangt alle vier Werte vor Dateiänderungen oder Schlüsselregistrierung.

```sh
npx --no-install kivri login --server "$MANAGEMENT_URL"
npx --no-install kivri connect "$PROJECT_ID" --register --revision 1 --server "$MANAGEMENT_URL" --device-server "$DEVICE_URL" --config-key-id "$CONFIG_KEY_ID" --delivery startup,foreground --dry-run
```

Wiederholen Sie `connect` ohne `--dry-run`. Der Plan liest die API, erzeugt keine Schlüssel und ändert keine Dateien. Ein Administrator kann mit `--register` die ersten öffentlichen Schlüssel für unsignierte Apps ohne Releases gemeinsam registrieren. Sichern Sie `~/.kivri/keys` vertraulich. Bei bestehender Signatur lassen Sie `--register` weg und geben beim Release bei Bedarf `-k` oder `--kms-key-id` an.

Die vollständige CLI kann das enthaltene SDK installieren. Sie verknüpft sichtbare Staging-Umgebungen und erzeugt eine Runtime pro Plattform. Wählen Sie eine einzelne Plattform mit `-p ios` oder `-p android`. Erstellen Sie einen neuen Build und [veröffentlichen Sie das Bundle](#deploy-from-the-app). Für eigene Loader, Production und Schlüsselwechsel nutzen Sie die [manuelle Einrichtung](/de/docs/sdk/#connect-a-native-project). `--allow-local-http` ist nur für lokale Tests vorgesehen.

## Lokales Staging [#local-staging]

Verwenden Sie Node 24 und eine Testkopie einer React-Native-App mit npm, einer Registrierung in `index.js`, einem Swift- oder Kotlin-Host und ohne OTA-Profil. Das npm-Paket enthält die Console, den Server und das SDK. Sie können `kivri-cli-0.3.0.tgz` auch von [GitHub Releases](https://github.com/madreir/kivri/releases/tag/v0.3.0) herunterladen. Prüfen Sie dann die Prüfsumme anhand von `SHA256SUMS`. CLI und SDK stehen unter MIT. Für den enthaltenen Server und die Console gilt weiterhin FSL 1.1.

```sh
npm install --save-dev --ignore-scripts @kivri/cli@0.3.0
npx --no-install kivri init --dry-run
npx --no-install kivri init
npx --no-install kivri init --check
```

Prüfen Sie zuerst die geplanten Änderungen. Das Installationsprogramm richtet SDK, nativen Lader und lokales Staging-Profil ein. Console und Geräte verwenden getrennte Ports auf 127.0.0.1. Lassen Sie Schlüssel und Datenbank unter `~/.kivri/local/`. Liefern Sie das Testprofil niemals an Nutzer aus. Für eigene Startlogik oder Bereitschaftsprüfungen richten Sie das SDK manuell ein.

Beim Start der lokalen Console prüft die CLI `local.db` und die zugehörigen Dateien mit den Endungen `-wal`, `-shm` und `-journal`. Verwenden Sie reguläre Dateien ohne Verknüpfungen. Unter Unix darf nur der Eigentümer Zugriff haben (0600). Bei einem Fehler bewahren Sie alle Dateien zusammen auf und stellen eine vertrauenswürdige lokale Sicherung wieder her. Beim Löschen eines Journals können Daten verloren gehen.

Jede Plattform hat zwei lokale Schlüssel für ihre App in Staging. Uploads verwenden `ios.ci` oder `android.ci`, Bundle-Änderungen `ios.operator` oder `android.operator`. Erstellen Sie vor Ablauf (standardmäßig 30 Tage) in der lokalen Console einen Ersatz mit gleicher Rolle und gleichem Bereich. Speichern Sie ihn in der passenden Datei neben der angezeigten `admin.key` (0600), prüfen Sie den Zugang und widerrufen Sie den alten Schlüssel. Für ältere Installationen legen Sie vor Änderungen den Operator-Schlüssel an. Kopieren Sie den Admin-Schlüssel niemals in diese Dateien.

Wird der gewählte Port während der Installation belegt, geben Sie ihn frei und führen Sie `init` erneut aus. Das Programm verwendet die vorbereiteten Dateien der Console und die Schlüssel weiter.

Führen Sie für den iOS-Simulator `pod install` in `ios/` aus. Nutzen Sie für den Android-Emulator den angezeigten Befehl `adb reverse`. Erstellen Sie einen Release-Build, ändern Sie den JS-Code und führen Sie den angezeigten Push-Befehl für eine Plattform aus. Wählen Sie bei zwei Plattformen `-p ios` oder `-p android`. Öffnen Sie die App erneut, um das Update zu prüfen.

Mit `--stop` halten Sie den Dienst an. Mit `init` starten Sie ihn erneut. Um die Integration zu entfernen, verwenden Sie `--undo` und aktualisieren Sie die Abhängigkeiten. Sichern Sie eigene Änderungen vorher. Der Befehl überschreibt keine nachträglich bearbeiteten Dateien. Datenbank und Schlüssel bleiben in beiden Fällen erhalten.

```sh
npx --no-install kivri init --stop
npx --no-install kivri init --undo
npm install --ignore-scripts
```

## Aus der App bereitstellen [#deploy-from-the-app]

Erstellen Sie die native App nach der Einrichtung von [lokalem Staging](#local-staging) oder der Verbindung zum eigenen Server einmal neu. Führen Sie die Befehle im App-Verzeichnis aus. Verwenden Sie bei lokaler Installation `npx --no-install kivri` anstelle von `kivri`. Für verknüpfte Projekte steht auch [push](#push-a-signed-update) zur Verfügung.

Prüfen Sie zuerst das Ziel. Der Plan liest Profile und Verknüpfungen ohne Metro, Signatur oder Netzwerk. Die Vorschau baut das Paket und sendet signierte Metadaten zur Prüfung. Beide Befehle lassen den Release-Verlauf unverändert.

```sh
kivri deploy --plan
kivri deploy -p ios -c Staging -r 5 --preview
```

Senden Sie das Release nach der Prüfung. Ersetzen Sie `v1` durch das ausgegebene Label.

```sh
kivri deploy -p ios -c Staging -r 5 -m "Fix checkout"
kivri bundle list -p ios
kivri bundle show v1 -p ios
```

- `deploy` übernimmt Binärversion und Umgebung aus dem Profil. Wählen Sie bei zwei Plattformen `-p` oder bestätigen Sie interaktiv mit `-i`. Jeder Aufruf erstellt ein Release. `-c` prüft die Umgebung. Für `deploy` und `bundle` prüft `--app` zusätzlich den App-Namen. Beide Optionen lassen das Profil unverändert.
- Bei `deploy` setzt `-m` die Nachricht, `-d` deaktiviert das neue Release und `-f` erzwingt das Update. Bei `push` steht `-m` weiter für Pflichtupdates und `-d` für die Beschreibung. `-r` akzeptiert 1–100 %, standardmäßig gilt die Verknüpfung oder 100 %. Freigaben bleiben erforderlich, wenn konfiguriert.
- `bundle list` zeigt bis zu zehn signierte Releases der Plattform und Umgebung über alle Runtimes. Mit `--limit` sehen Sie bis zu 100, mit `ls` den gesamten Verlauf. Für CI verwenden Sie `--json`.
- `kivri console` startet die installierte lokale Console oder zeigt ihre Adresse. `--check` prüft sie, `--stop` stoppt sie und behält die Daten. Liefern Sie lokale Profile nie aus.

### Release verwalten [#manage-a-bundle]

Ersetzen Sie `v1` und `1` durch Label und Revision aus `bundle show`. Im lokalen Staging führt ein Link zu dieser Revision in der Console. Melden Sie sich dafür an.

```sh
kivri bundle list -p ios --search checkout
kivri bundle update v1 -p ios -r 25 --expected-revision 1 --dry-run
kivri bundle disable v1 -p ios --expected-revision 1 --dry-run
```

`--dry-run` liest den Verlauf und zeigt die Änderungen. Entfernen Sie die Option zum Speichern und bestätigen Sie im Terminal. In CI verwenden Sie `--yes` mit `--expected-revision`. Der Server prüft Berechtigungen und Freigaberegeln beim Speichern.

`disable` stoppt neue Auslieferungen. Installierte Kopien bleiben auf den Geräten. Mit `enable` setzen Sie die Auslieferung fort. `update` akzeptiert `-r`, `-m` oder `--force-update true|false`. Automatische Stufen verwalten Sie mit `kivri rollout`.

Prüfen Sie nach zwei kompatiblen Releases Startfehler und Stichprobengröße mit [`kivri bundle compare -p ios`](/de/docs/comparison/), bevor Sie den Rollout erweitern.

### Wiederherstellung prüfen [#track-recovery]

Prüfen Sie ein signiertes Release im Verzeichnis der [verbundenen App](#deploy-from-the-app). Ohne Label wählt die CLI das neueste freigegebene signierte Release der gewählten Plattform.

```sh
kivri bundle recovery v1 -p ios
kivri bundle recovery v1 -p ios --days 7 --group staged --json
```

Der erste Befehl zeigt betroffene Installationen. Der zweite liefert bis zu 20 Verläufe in `recovery.rows`. Wählen Sie `affected`, `waiting`, `staged` oder `unknown`, die nächste Seite mit `--page 2` und einen Zeitraum von 1 bis 365 Tagen mit `--days`. Auch bei einem startbereiten Patch kann es zuvor einen Fehler gegeben haben. Erst `ready()` bestätigt die [Wiederherstellung](/de/docs/admin/#recovery-after-a-failure).

Geben Sie bei einem [Fehler nach ready()](/de/docs/sdk/#after-ready) auch nach dem Rollback das ursprüngliche Label an. Verwenden Sie `kivri bundle recovery v2 -p ios` und `kivri bundle recovery v2 -p android`. Im JSON-Ergebnis zählt `runtime` die betroffenen Installationen und `runtimeRecovered` diejenigen, die im gewählten Zeitraum ein neueres kompatibles signiertes Release bestätigt haben.

## Signiertes Update senden [#push-a-signed-update]

Öffnen Sie nach der [SDK-Einrichtung](/de/docs/sdk/#connect-a-native-project) die vertrauenswürdige Arbeitskopie Ihrer App. Verknüpfen Sie einen vorhandenen Release-Schlüssel einmalig. Bewahren Sie die PEM-Datei außerhalb des Repositorys auf und erlauben Sie nur dem Eigentümer den Zugriff (Modus 600 unter Unix). Bei einer einzelnen Plattform können Sie `-p` weglassen.

```sh
kivri link Wallet -p ios -k ~/.wallet-keys/codepush-private.pem
```

Nach jeder JavaScript-Änderung genügt ein Befehl.

```sh
kivri push Wallet 1.0.0
```

Die CLI baut das Bundle mit dem lokalen Metro, signiert es und übermittelt es an das Deployment aus `nowpush.config.json`. Der Server vergibt ein Label wie `v1` und wendet die Freigaberegeln an. **1.0.0 ist die installierte App-Version.** Ohne Versionsangabe gilt die Version aus dem Profil. Für einen kompatiblen Bereich verwenden Sie `-t '1.0.x'` anstelle der Versionsnummer.

Standardmäßig erreicht ein freigegebenes Release 100 % der berechtigten Installationen. Mit `--rollout 5` beginnen Sie bei 5 %.

Prüfen Sie lokal mit `kivri push Wallet --offline` oder auf dem Server mit `kivri push Wallet --preview`. Beide Optionen setzen `--dry-run` und lassen die Release-Liste unverändert. Die Servervorschau überträgt Metadaten und Signatur. Die CLI sucht zuerst nach einer Verknüpfung, dann nach dem exakten App-Namen und zuletzt nach einem Serverprojekt.

- Auch der exakte App-Name wie `Wallet-iOS` funktioniert. Für Uploads und Servervorschauen können Operatoren ein sichtbares [Serverprojekt](/de/docs/projects/) angeben. Die CLI prüft die Projektzuordnung, die Plattform, das Deployment und dessen Schlüssel. Passen beide Plattformen, wählen Sie `-p ios` oder `-p android`. Ein Aufruf übermittelt ein Release.
- Verwenden Sie für eingeschränkte CI-Zugänge, Offline-Prüfungen und ZIP-Exporte den App-Namen oder eine lokale Verknüpfung. Mit `link` können Sie `--rollout 5` und entweder `--entry-file main.ts` oder `--input ./prepared` speichern. Explizite Optionen gelten nur für diesen Aufruf. Erstellen Sie das Bundle im gespeicherten Verzeichnis vor jedem Release neu.
- `kivri link` zeigt die Verknüpfungen. Wiederholen Sie den vollständigen Befehl mit `--force`, um eine Verknüpfung zu ersetzen. `kivri unlink Wallet -p ios` löscht nur die Verknüpfung. Die Einstellungen gelten auf diesem Rechner. Prüfen Sie sie erneut, wenn sich Arbeitskopie, Deployment oder Server ändern.

In einem geschützten CI-Job nutzt `PROJECT=Wallet-iOS PROJECT_DIR=./mobile bash scripts/publish.sh --input ./prepared` das App-Profil. Übergeben Sie die HTTPS-Verwaltungsadresse, den eingeschränkten Zugriffsschlüssel und den PEM-Pfad oder KMS-ARN über die Umgebung. Das Skript behält seinen Standardwert von 10 %. Ändern Sie ihn mit `ROLLOUT`. Bauen Sie das Bundle separat ohne Zugriff auf den Signaturschlüssel. Das Skript benötigt ein vorbereitetes Verzeichnis. Lokales Metro erbt nur grundlegende Systemvariablen. Nutzen Sie bei weiteren Variablen einen separaten Build.

## Hermes-Patches [#hermes-patches]

Verwenden Sie dieselbe Version von Server, CLI und SDK. Führen Sie `init` für eine neue Runtime aus und bauen Sie die App einmal neu. Der reguläre React-Native-Release-Build in Gradle und die Standard-Bundle-Phase in Xcode speichern das integrierte Hermes-Bundle lokal. Nutzen Sie weiter `kivri deploy -p ios` oder `kivri push Wallet`. Mit `--dry-run --json` zeigt `patchBytes` die verfügbaren Patchgrößen in Byte an.

Bei vorhandener Basis nutzt die CLI den Hermes-Compiler des Projekts. `--input` übernimmt Dateien unverändert. Die Basis bleibt lokal. Schützen Sie `~/.kivri/bundles` wie Ihre Build-Artefakte. Teilen Sie in der CI nur dieses Verzeichnis zwischen vertrauenswürdigen Jobs desselben Projekts. Es enthält die integrierte Basis und bis zu drei zuletzt gesendete Bundles je Profil. Bewahren Sie für `upload` das ZIP und die zugehörige JSON-Datei gemeinsam auf.

Ohne passende Basis stehen [geprüfte Blöcke](/de/docs/sdk/#block-reuse) zur Verfügung. Bei einem eigenen Build führen Sie nach dem Bundling im App-Verzeichnis `node node_modules/@kivri/react-native-sdk/scripts/capture.mjs ios . path/to/main.jsbundle` aus. Für Android verwenden Sie `android` und das fertige `index.android.bundle`. Mit `KIVRI_DELTA=0` im Build und beim Release überspringen Sie das Speichern der Basis und die Patch-Erstellung.

## Signaturschlüssel [#signing-keys]

Für eine neue App erstellt `kivri keygen Wallet-iOS` ein Schlüsselpaar unter `~/.kivri/keys/Wallet-iOS/`. Registrieren Sie den öffentlichen Schlüssel [auf dem Server](/de/docs/signed-ota/#server-and-keys). Auf demselben Rechner kann ihn `init` automatisch lesen. Ohne App-Namen schreibt `keygen` nach `~/.kivri/keys/`. Wählen Sie mit `--out DIR` ein anderes Verzeichnis. Sichern Sie den privaten Schlüssel an einem geschützten Ort.

Die CLI wählt die erste konfigurierte Quelle in dieser Reihenfolge.

1. `-k FILE` oder `--kms-key-id ARN` im aktuellen Aufruf.
2. `CODEPUSH_PRIVATE_KEY_PATH` oder `CODEPUSH_KMS_KEY_ID`.
3. Der mit `link` in `~/.kivri/projects.json` gespeicherte Pfad oder die [KMS-ARN](/de/docs/doctor/#sign-with-aws-kms).
4. Der mit `keygen <app>` erstellte Schlüssel.

Fehlt die Datei oder passt der Schlüssel nicht, bricht die CLI ab. Wählen Sie pro Quelle nur eine Signaturmethode. Nur eine explizite Verknüpfung speichert die Referenz. Die Datei enthält weder Umgebungswerte noch PEM-Inhalte oder Zugriffstoken. In einer eingerichteten Arbeitskopie können Releases, Modul-Releases und signierte Rollbacks denselben App-Schlüssel verwenden. Einzelne Module und Einstellungen brauchen eigene Schlüssel.

Metro führt Projektcode mit Ihren Rechten aus. Trennen Sie für kritische Builds den Signaturjob ab und übergeben Sie das geprüfte Bundle mit `--input`. Prüfen Sie in der CI den [nativen Fingerabdruck](/de/docs/fingerprint/) und den Paket-Hash.

Um v2 durch den Code von v1 zu ersetzen, setzen Sie `SOURCE_HASH` auf den geprüften SHA-256-Hash von v1. Verwenden Sie den Befehl aus der Console mit der passenden CLI und bestätigen Sie das Ziel im Terminal. Ein geändertes aktuelles Label bricht den Vorgang ab. Lassen Sie in CI `--interactive` weg und behalten Sie beide Prüfungen.

```sh
kivri rollback Wallet-iOS Staging --target v1 -p ios --expected-label v2 --expected-hash "$SOURCE_HASH" --interactive
```

## Veröffentlichen mit release-react [#release-react]

Für einen separaten Signaturschritt setzen Sie `KEY_FILE` auf den Pfad zur privaten PEM-Datei außerhalb der App. In einem eingerichteten Projekt kann die CLI die Vorgaben aus dem Profil verwenden.

```sh
kivri release-react Wallet-iOS Staging -p ios -t 1.0.0 \
  --runtime ios-42 -k "$KEY_FILE" --out update.zip
```

`--out` speichert ZIP und `.zip.json`. Prüfen Sie beide Dateien und setzen Sie `REVIEWED_HASH` auf den genehmigten `packageHash`.

```sh
kivri upload Wallet-iOS Staging update.zip --expected-hash "$REVIEWED_HASH"
```

- `release` ist ein Alias. `-p` wählt die Plattform, `-t` den Versionsbereich und `--runtime` den nativen Build. Ein passendes Profil liefert alle drei Standardwerte.
- `--input` erwartet ein sauberes Bundle-Verzeichnis.
- `--sequence` muss je Deployment und Laufzeit steigen. Standard ist die Unix-Zeit in Millisekunden. `--ttl-hours` beträgt standardmäßig 168, maximal 2160. Danach sind neue Installationen gesperrt.

[Erstes Release](/de/docs/signed-ota/) · [Vorschau](/de/docs/preview/) · [Rollout](/de/docs/rollout/) · [Module](/de/docs/module-release/) · [Einstellungen](/de/docs/settings-review/)
