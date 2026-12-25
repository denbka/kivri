---
title: Checkliste für den Produktivbetrieb
description: Prüfen Sie die Konfiguration, trennen Sie den Datenverkehr und testen Sie die Wiederherstellung.
---

## Paket im geschlossenen Netz prüfen [#verify-a-kit]

Beziehen Sie die SHA-256-Prüfsumme der ZIP-Datei über einen getrennten vertrauenswürdigen Kanal. Die mitgelieferte Prüfsumme allein reicht dafür nicht aus. Benötigt werden Node 24, `tar`, `shasum` und `unzip`. Setzen Sie `KIT_SHA256` auf die Prüfsumme und `KIT_ARCHIVE` auf den absoluten Pfad zur ZIP-Datei. Beginnen Sie in einem leeren privaten Verzeichnis.

```sh
umask 077
test -n "$KIT_SHA256" && test "$(shasum -a 256 "$KIT_ARCHIVE" | cut -d ' ' -f1)" = "$KIT_SHA256" &&
  unzip -q "$KIT_ARCHIVE" && cd kivri-1.0.0 &&
  node scripts/inspect-kit.mjs && node scripts/check-dependencies.mjs --offline
```

Brechen Sie bei jedem Fehler ab. Bewahren Sie den Bericht auf und vergleichen Sie die fünf CycloneDX-Verzeichnisse mit der Liste freigegebener Komponenten. Die Prüfung umfasst alle Dateien, Archive, das integrierte SDK und die Lockdateien ohne Paketinstallation. Setzen Sie `KIVRI_KIT` für die [CLI-Installation](/de/docs/cli/#install-and-log-in) auf dieses geprüfte Verzeichnis.

Das Paket enthält Quellcode, fertige Weboberflächen und npm-Pakete. Stellen Sie passende Docker-Images anhand des Digests, npm- und Prisma-Caches, Browser und native Werkzeuge separat bereit. Übertragen Sie keine Zugangsdaten oder App-Caches. Liegen ZIP und Prüfsummendatei in `artifacts/` eines vertrauenswürdigen Checkouts, exportieren Sie die vertrauenswürdige Prüfsumme und führen Sie `bash infra/qa/kit.sh --inspect` aus. Nutzen Sie `--offline` für den vollständigen Testlauf mit vorbereiteten Caches im isolierten Netz. Prüfen Sie Registry-Signaturen und Schwachstellen separat mit Zugriff auf die Registry.

### CLI ohne Registry verwenden [#offline-operator]

Setzen Sie `KIVRI_KIT` auf den absoluten Pfad zum geprüften Paket und `KIVRI_TOOLS` auf ein neues privates Verzeichnis. Die beiden Release-Archive und fünf Abhängigkeiten lassen sich mit einem leeren npm-Cache installieren. Das geprüfte Paket und die App bleiben unverändert.

```sh
umask 077
mkdir "${KIVRI_TOOLS:?}" &&
  cp -R "${KIVRI_KIT:?}/artifacts/." "$KIVRI_TOOLS/" &&
  npm ci --prefix "$KIVRI_TOOLS" --offline --ignore-scripts --no-audit --no-fund &&
  export PATH="$KIVRI_TOOLS/node_modules/.bin:$PATH" &&
  kivri --version --json
```

Verwenden Sie `kivri` in derselben Shell. Das SDK dient hier zur Prüfung des Imports. Installieren Sie das SDK und die passende React-Version für Ihre App mit deren Paketmanager. Die Originalarchive für Ihre interne Registry liegen in `artifacts/offline/`. Die lokale Console, die vollständigen Tests und der App-Build brauchen weitere Abhängigkeiten.

## Neuen Host vorbereiten [#new-host]

Für einen neuen Host mit [vorgefertigten Images](#offline-images) gehen Sie vor dem Erstellen des Profils direkt zu diesem Abschnitt.

Arbeiten Sie im Stammverzeichnis des geprüften Pakets mit Node 24 als Eigentümer der Daten ohne root-Rechte. Ersetzen Sie die Geräteadresse. Wählen Sie ein eigenes übergeordnetes Verzeichnis außerhalb des Repositorys ohne fremde Schreibrechte. Prüfen Sie zuerst den Plan. Bei vorhandenen Installationen gehen Sie direkt zum [Upgrade](/de/docs/production/#upgrade-and-return).

```sh
KIVRI_HOST="$HOME/.kivri-host"
node scripts/prepare-host.mjs https://updates.example.org "$KIVRI_HOST"
node scripts/prepare-host.mjs https://updates.example.org "$KIVRI_HOST" --write
```

Der erste Befehl schreibt nichts. Der zweite erfordert ein neues Verzeichnis. Er erstellt `kivri.env`, `config-public.pem`, `data/` und `backups/` mit privaten Rechten und prüft die Einstellungen. Es starten keine Dienste. PostgreSQL, Monitoring, Sicherungen und eingeschränkte Rechte sind voreingestellt. Für SQLite ergänzen Sie beide Befehle um `--sqlite`.

Sichern Sie die Zugangsdaten separat im Secret-Manager. Richten Sie persönliche Zugänge ein, bevor Sie den Bootstrap-Schlüssel abschalten. Der öffentliche Schlüssel dient nur der Konfiguration. Verwahren Sie den Release-Schlüssel separat. Passen Sie 1 GiB Arbeitsbereich, das Intervall von zwölf Stunden und die Aufbewahrung von 14 Kopien an Datenmenge und Wiederherstellungsziele an. Sichern Sie Kopien außerhalb des Hosts.

Arbeiten Sie im Stammverzeichnis des geprüften Pakets. Die Shell kann [Compose-Einstellungen](https://docs.docker.com/compose/how-tos/environment-variables/variable-interpolation/) überschreiben. Verwenden Sie für alle weiteren `docker compose`-Befehle die folgende Funktion. Die aufgelöste Konfiguration enthält Geheimnisse und darf nicht im Protokoll stehen.

Verwenden Sie einen lokalen Docker-Kontext unter Unix und Compose v2 ohne Docker-Umgebungsvariablen. `--host` prüft das private Profil, das Schlüsselpaar der Konfiguration, die aufgelösten Dienste, getrennte Loopback-Ports, Einhängepunkte, Containerrechte und die Trennung von Backups. Es startet keine Dienste. Alle drei Verzeichnisse brauchen 0700, `kivri.env` braucht 0600. Verwenden Sie keine Verknüpfungen. Vergleichen Sie vor der Verbindung der App die angezeigte Schlüssel-ID mit dem vertrauenswürdigen Wert. Beachten Sie die [Anleitung zur Rotation](/de/docs/access/). Bei eigenen Konfigurationen verwenden Sie `--env-file` und prüfen Compose separat.

```sh
node scripts/production-check.mjs --host "$KIVRI_HOST"
kivri_host_compose() {
  env -i HOME="$HOME" PATH="$PATH" docker compose --env-file "$KIVRI_HOST/kivri.env" "$@"
}
```

Jede Installation aus dem Quellcode erhält ein eigenes Projekt und eigene lokale Image-Tags. Ein Probelauf überschreibt die Tags der alten Installation nicht. Behalten Sie diese Werte in `kivri.env`. Das vorbereitete Profil verwendet `CONFIG_SIGNING_KEY_BASE64`. Ein Pfad auf dem Host bindet die Datei noch nicht im Container ein. Verwenden Sie für eigene Schlüssel-Mounts die [manuelle Einrichtung](#manual-host).

Richten Sie privaten Zugriff, TLS und Monitoring ein. Die folgenden Befehle gelten nur für eine neue isolierte Installation aus dem Quellcode. Der erste lädt die festgelegten Monitoring-Images. Der Build benötigt Zugriff auf seine Abhängigkeiten. Beim Start sind Registry-Downloads deaktiviert. Überspringen Sie alle drei Befehle für [vorgefertigte Images](#offline-images).

```sh
kivri_host_compose pull prometheus grafana
kivri_host_compose build
kivri_host_compose up -d --no-build --pull never --wait --wait-timeout 180
```

Prüfen Sie die [Netztrennung](#separate-public-and-private-routes) und die [laufenden Dienste](#running-host).

## Vor dem Start prüfen [#inspect-the-deployment-before-starting-it]

### Manuelle Einrichtung [#manual-host]

**Nur für Neuinstallationen.** Verwenden Sie eine private Shell mit Node 24, ersetzen Sie die Geräteadresse und sichern Sie die Schlüssel dauerhaft. Neue Schlüssel können vorhandene Daten unlesbar machen.

```sh
export BIND_ADDRESS=127.0.0.1
export PUBLIC_BASE_URL=https://updates.example.com
export STRICT_DELIVERY=true REQUIRE_SIGNED_CONFIG=true REQUIRE_SETTING_REVIEW=true
export ADMIN_ACCESS_KEY="$(openssl rand -hex 32)"
export STORAGE_ENCRYPTION_KEY="$(openssl rand -hex 32)"
export BACKUP_ENCRYPTION_KEY="$(openssl rand -hex 32)"
export METRICS_TOKEN="$(openssl rand -hex 32)"
export GRAFANA_ADMIN_PASSWORD="$(openssl rand -hex 32)"
export CONFIG_SIGNING_KEY_BASE64="$(openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 | openssl base64 -A)"
export DATABASE_PROVIDER=sqlite
export DATABASE_URL='file:/data/codepush.db?connection_limit=1'
export COMPOSE_FILE=docker-compose.yml:docker-compose.monitoring.yml
export COMPOSE_PROFILES=backup
npm run production:check
```

[Hinterlegen Sie den öffentlichen Konfigurationsschlüssel](/de/docs/access/#pin-configuration-responses) in der App. Für das mitgelieferte PostgreSQL ergänzen Sie die folgende Datei.

```sh
export POSTGRES_PASSWORD="$(openssl rand -hex 32)"
export COMPOSE_FILE=docker-compose.yml:docker-compose.postgres.yml:docker-compose.monitoring.yml
npm run production:check -- --bundled-postgres
```

## Containerrechte einschränken [#restrict-container-privileges]

Die Compose-Basiskonfiguration startet API und Sicherungsdienst bereits ohne Root-Rechte oder Linux-Capabilities. Das Root-Dateisystem ist schreibgeschützt, `/tmp` begrenzt und das Core-Dateilimit null. Behalten Sie das seccomp-Standardprofil von Docker und vollständiges ASLR auf dem Host bei. Das zusätzliche Profil verlangt einen expliziten Wert für `CODEPUSH_RUN_AS`.

Führen Sie die Befehle als Eigentümer zweier neuer Verzeichnisse ohne Root-Rechte aus. Fügen Sie das eingeschränkte Profil zuletzt hinzu. Wählen Sie `BACKUP_TMPFS_SIZE` größer als die doppelte Gesamtgröße von unkomprimiertem Dump und Objekten. Stellen Sie genügend RAM bereit. 1 GiB reicht nur für kleine Sicherungen. Verwenden Sie bei gebündeltem PostgreSQL zusätzlich `--bundled-postgres`.

```sh
export CODEPUSH_RUN_AS="$(id -u):$(id -g)"
export DATA_DIR="$PWD/data" BACKUP_DIR="$PWD/backups"
mkdir -m 700 "$DATA_DIR" "$BACKUP_DIR"
export BACKUP_TMPFS_SIZE=1g
export COMPOSE_FILE="$COMPOSE_FILE:docker-compose.restricted.yml"
npm run production:check -- --restricted
docker compose config --quiet
```

Die Offline-Prüfung liest die Umgebung oder eine explizite `--env-file`. Prüfen Sie TLS, Containerbenutzer, Image-Digests, Volume-Zugriff und Geräte separat.

### Vorgefertigte Images ohne Registry [#offline-images]

Bei einem separaten Image-Paket wählen Sie das Verzeichnis für die CPU des Hosts. Schützen Sie es vor Schreibzugriffen. Nutzen Sie ein lokales Docker ohne gleichzeitige Änderungen. Setzen Sie `IMAGES` auf den absoluten Pfad. Beziehen Sie die SHA-256-Prüfsumme von `images.json` separat von der vertrauenswürdigen Build-Stelle und setzen Sie `IMAGE_PIN`. Eine Prüfsumme neben dem Archiv reicht als Vertrauensnachweis nicht aus.

Geprüft wurde Docker mit API 1.49 oder neuer und dem [containerd-Imagespeicher](https://docs.docker.com/engine/storage/containerd/). Die ID im Paket bezeichnet das Manifest der gewählten Plattform. Halten Sie bei einer abweichenden ID an und behalten Sie vorhandene Tags bei.

```sh
node scripts/images.mjs "$IMAGES" "$IMAGE_PIN"
```

Prüfen Sie die Plattform, die sechs CycloneDX-Berichte und die Liste der ausgewählten Images. Nur `--load` importiert Images. Der Befehl prüft vorher belegte Tags und danach alle IDs. `--loaded` prüft nur bereits installierte Images. Bei Fehlern halten Sie an und prüfen Docker.

```sh
node scripts/images.mjs "$IMAGES" "$IMAGE_PIN" --load
```

Wählen Sie ein neues geschütztes Verzeichnis gemäß der [Hostvorbereitung](#new-host). Führen Sie die Befehle im geprüften Paket aus. Für SQLite ergänzen Sie beide Vorbereitungsbefehle um `--sqlite`.

```sh
KIVRI_HOST="$HOME/.kivri-host"
node scripts/prepare-host.mjs https://updates.example.org "$KIVRI_HOST" --images "$IMAGES" --pin "$IMAGE_PIN"
node scripts/prepare-host.mjs https://updates.example.org "$KIVRI_HOST" --images "$IMAGES" --pin "$IMAGE_PIN" --write
```

Die private Datei `images.compose.json` legt Architektur, Tags und `pull_policy: never` fest. Halten Sie das geprüfte Image-Paket für die Prüfung bereit. Der folgende Befehl überprüft die sechs geladenen Image-IDs und das aktive Datenbankprofil ohne Import oder Start. Verbinden Sie Ihr [privates Monitoring](/de/docs/operations/#monitoring) über `METRICS_TOKEN`. Grafana bleibt in diesem Profil deaktiviert.

```sh
kivri_host_compose() {
  env -i HOME="$HOME" PATH="$PATH" docker compose --env-file "$KIVRI_HOST/kivri.env" "$@"
}
node scripts/production-check.mjs --host "$KIVRI_HOST" --images "$IMAGES" --pin "$IMAGE_PIN"
```

Prüfen Sie die IDs vor dem Start erneut. Kontrollieren Sie interne Routen, TLS, Volumes, Sicherungen und Freigaben. Führen Sie `kivri_host_compose up -d --no-build --pull never` nur auf einem neuen isolierten System aus. Beginnen Sie beim Upgrade mit dem [Rückkehrplan](#upgrade-and-return).

## Laufenden Host prüfen [#running-host]

Unter macOS [läuft der Docker-Desktop-Daemon in einer Linux-VM](https://docs.docker.com/engine/storage/bind-mounts/). Die Hostprüfung im ursprünglichen Quellstand v1.0.0 kann einen korrekten Mount ablehnen, wenn Docker dem Pfad `/host_mnt` voranstellt. Verwenden Sie in diesem Fall die aktualisierten Hostwerkzeuge aus einer geprüften Revision. Diese prüfen bei Desktop-Pfaden Quelle, Ziel und Zugriffsmodus in beiden Engine-Einträgen. Behalten Sie die ursprünglichen Pfade im Profil.

Auch ein falscher Befehl kann einen gesunden Zustand melden. `--running` vergleicht zusätzlich die Prüfkommandos und Intervalle, die Neustartrichtlinie, temporäre Dateisysteme und Grenzen für Speicherabbilder. Prüfen Sie die Docker-Einstellungen anhand der [Compose-Referenz](https://docs.docker.com/reference/compose-file/services/).

Warten Sie nach dem Start auf die Docker-Zustandsprüfungen und die erste geplante Sicherung. Beenden Sie temporäre Aufgaben. Lassen Sie den Zugang gesperrt. Ergänzen Sie bei fertigen Images `--images "$IMAGES" --pin "$IMAGE_PIN"`.

```sh
node scripts/production-check.mjs --host "$KIVRI_HOST" --running
```

Die Prüfung liest lokale Docker-Metadaten. Sie vergleicht laufende Dienste, Image-IDs, Startbefehle, Benutzer, Umgebung, Portbindungen und Datenvolumes mit dem vorbereiteten Profil. Sie startet nichts und sendet keine Anwendungsanfragen. Prüfen Sie bei Abweichungen Werte aus der Shell und Änderungen seit dem Start. Klären Sie diese vor der Freigabe. Prüfen Sie TLS, Zugriff, Überwachung und Wiederherstellung getrennt.

Wählen Sie für die jüngste Sicherung auf dem vorbereiteten Host das zulässige Alter in Sekunden. Das Beispiel für eine Installation aus dem Quellcode verwendet 24 Stunden. Nutzen Sie eine private Shell. Ergänzen Sie bei vorgefertigten Images im letzten Befehl denselben Image-Ordner und Prüfwert.

```sh
RPO_SECONDS=86400
REPORT="$(mktemp)" &&
  kivri_host_compose run --rm -T --no-deps --pull never backup verify latest \
    --json --max-age-seconds "$RPO_SECONDS" > "$REPORT" &&
  node scripts/production-check.mjs --host "$KIVRI_HOST" --running \
    --backup-report "$REPORT" --rpo-seconds "$RPO_SECONDS"
```

Mit `--host` liest die Prüfung die neueste verschlüsselte Datei in `backups/` vollständig und vergleicht den Hash mit dem vertrauenswürdigen Bericht. Kam eine neue Sicherung hinzu, wiederholen Sie beide Befehle. Eine defekte oder in der Zukunft datierte neueste Kopie stoppt die Prüfung. Wählen Sie zur [Wiederherstellung](/de/docs/operations/#back-up-and-restore) einen konkreten Dateinamen und prüfen Sie den Bericht erneut.

## Öffentliche und interne Routen [#separate-public-and-private-routes]

Geben Sie über HTTPS mit Ratenbegrenzung nur `POST /device/resolve`, `POST /device/events` und `GET /device/chunks/{hash}` frei. Siehe `infra/edge/`. Verwaltung, Metriken und Console bleiben intern. Protokollieren Sie keine Zugangsdaten, URL-Parameter oder Anfragetexte.

## Release erproben [#rehearse-a-release]

- Testen Sie Anmeldung, Rollenentzug, verweigerte Signatur und [unabhängige Freigabe](/de/docs/rollout/).
- Testen Sie auf echten iOS- und Android-Geräten Offline-Starts, verpasste Push-Nachrichten, knappen Speicher, Downloadabbrüche und unbestätigte Starts.
- Stoppen Sie die Auslieferung, prüfen Sie Alarme, wechseln Sie Schlüssel und signieren Sie ein Rollback. [Stellen Sie eine Sicherung](/de/docs/operations/#back-up-and-restore) isoliert wieder her, prüfen Sie Hashes und messen Sie die Dauer. Planen Sie eine unabhängige Sicherheitsprüfung.

## Aktualisierung und Rückkehr [#upgrade-and-return]

- **Ausgangspunkt sichern.** Halten Sie Server, Backup-Image, Console und CLI mit Versionen, Image-Prüfsummen, Konfiguration und Prüfschlüsseln fest. Dokumentieren Sie freigegebene, ausstehende und gestoppte Releases mit Sequenz und Hash, Einstellungsrevisionen, Rollen und gesperrte Zugänge separat und geschützt. Legen Sie die Zeit bis zur vollständigen Wiederherstellung (RTO) und den maximalen Zeitraum möglicher Datenverluste (RPO) fest. [Ressourcen und Kosten schätzen](/de/docs/server/#traffic-and-cost).
- **Isoliert wiederherstellen.** Nutzen Sie eine leere Datenbank, ein eigenes Präfix, eine neue Replik und ein separates Projekt ohne Zugriff auf echte Geräte oder Benachrichtigungsempfänger. Spielen Sie die [geprüfte Sicherung](/de/docs/operations/#back-up-and-restore) ein. Befüllen und prüfen Sie die Replik vor der Freigabe. Private Schlüssel von Teams und Releases bleiben außerhalb der API. Prüfen Sie Schemaänderungen vor dem Start neuer Images. Compose kann das Schema beim Start synchronisieren.
- **Neue Umgebung abnehmen.** Verwenden Sie passende CLI und Console. Prüfen Sie [OIDC und Rollenentzug](/de/docs/identity/), die Ablehnung der eigenen Freigabe und gesperrte Zugänge. Vergleichen Sie Audit, Releases und ausstehende Prüfungen mit dem Ausgangspunkt. Kontrollieren Sie Speicher, frische Signaturen und den Ausschluss gemeinsamer Caches. Testen Sie das bisherige SDK und die Korrektur auf Testgeräten sowie den unabhängigen Alarmweg.
- **Einmal umschalten.** Stoppen Sie Schreibzugriffe einschließlich Geräteverkehr und Hintergrundaufgaben. Erstellen und prüfen Sie eine letzte Kopie. Wiederholen Sie die Abnahme am isolierten Ziel. Schreibzugriff darf nur eine Umgebung erhalten. Messen Sie die Zeit ab Isolation bis zur bestätigten Betriebsbereitschaft einschließlich Zugriffskontrolle und Objektabruf. Ermitteln Sie den tatsächlichen Verlust separat.
- **Bei Fehlern** bleibt das Ziel isoliert. Vor dem ersten neuen Schreibvorgang können Sie den Verkehr zur geprüften alten Umgebung zurückleiten. Danach frieren Sie beide Seiten ein, sichern beide Kopien und gleichen Releases, Sequenzen, Freigaben, Aufgaben und gesperrte Zugänge ab. Bevorzugen Sie eine Korrektur in der neuen Version. Stellen Sie den abgestimmten Stand auf einem leeren Ziel wieder her und prüfen Sie ihn erneut. Führen Sie keine aktiven Datenverzeichnisse zusammen und senken Sie keine Sequenznummern.

### Lastprobe [#rehearse-capacity]

Verwenden Sie einen isolierten Rechner mit den fixierten Abhängigkeiten des Hauptprojekts, des SDK und des Beispiels, lokalem Docker mit Compose v2 und cgroup v2, OpenSSL und einem Benutzer ohne Root-Rechte. Die Kurzprüfung führt sechs Reihen zu je acht Sekunden aus. Mit `--capacity` anstelle von `--capacity-smoke` dauert jede Reihe 15 Minuten. Beide Varianten verwenden temporäre lokale Testdaten ohne Kundenendpunkt.

```sh
node infra/qa/production.mjs --restricted --capacity-smoke
```

Die Profile führen 50 und 100 Prüfungen je Sekunde über lokales TLS mit PostgreSQL und HTTPS-Objektspeicher aus. Vergleichen Sie signierte Antworten, Patch, Ersatzblöcke und simulierte Bestätigungen separat. Dokumentieren Sie p95, p99, Fehler und ausgelassene Starts. Im Ersatzfall verwirft der Test einen gültigen Patch und lädt alle Blöcke. Der Test umfasst den API-Verkehr ohne native Startzeit, echtes CDN oder Endkundennetze.
