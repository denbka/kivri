---
title: Datenbank und Sicherungen
description: Wählen Sie den Speicher, überwachen Sie den Dienst und stellen Sie eine konsistente Sicherung wieder her.
---

Verwenden Sie bei einem [vorbereiteten Host](/de/docs/production/#new-host) im Paketverzeichnis `kivri_host_compose` anstelle von `docker compose`. Überspringen Sie manuelle `COMPOSE_FILE`-Exporte und bereits eingerichtete Dienste. Das erstellte Profil sichert alle 12 Stunden und behält 14 Sicherungen. Bei [vorgefertigten Images](/de/docs/production/#offline-images) entfallen Build-Befehle und `--build`. Starten Sie nur geladene Images mit `--no-build --pull never`.

## Datenbank [#database]

[Compose](/de/docs/server/) speichert SQLite unter `./data`. Nutzen Sie PostgreSQL für parallele Schreibvorgänge. Setzen Sie `POSTGRES_PASSWORD` auf ein zufälliges Hex-Passwort. Verwenden Sie für die Wartung dieselben Compose-Dateien. Der Anbieterwechsel startet eine eigene Datenbank ohne Datenübernahme.

```sh
export COMPOSE_FILE=docker-compose.yml:docker-compose.postgres.yml
docker compose up -d --build
```

Verwenden Sie für externes PostgreSQL die Basisdatei mit `DATABASE_PROVIDER=postgresql` und einer `DATABASE_URL` mit TLS. Bauen Sie die Images nach einem Wechsel neu.

Das mitgelieferte PostgreSQL 17 läuft unter `999:999` mit schreibgeschütztem Root-Dateisystem. Verwenden Sie für die Erstinstallation ein neues benanntes Volume. Das Image unterstützt die Initialisierung mit einfachen SQL-Dateien, PL/pgSQL und pg_stat_statements. JIT ist deaktiviert. Prüfen Sie vor der Übernahme von Daten die Erweiterungen und die vorgeladenen Bibliotheken. Für weitere Erweiterungen eignet sich ein kompatibler externer Server.

**Umstieg des mitgelieferten PostgreSQL von Debian 12 auf 13.** Die Sortierregeln von glibc und ICU können sich ändern. Stoppen Sie Schreibzugriffe und [erstellen und prüfen Sie eine Sicherung](#back-up-and-restore) mit den bisherigen Images. Bewahren Sie das alte Volume unverändert auf. Stellen Sie die Sicherung vor dem API-Start in einem eigenen Compose-Projekt mit einem neuen PostgreSQL-Volume und leerem Objektspeicher wieder her. Das neue Image lehnt bestehende Cluster ohne kompatible Markierung `.kivri-platform` ab. Kopieren oder bearbeiten Sie diese Datei nie von Hand. Prüfen Sie Daten und Indizes vor der Umschaltung. Solange keine neuen Daten geschrieben wurden, können Sie die bisherige Installation mit ihren eigenen Daten neu starten.

API und Sicherungscontainer haben keine Shell. Führen Sie die dokumentierten Befehle direkt aus. Compose übernimmt keine DNS-Suchdomänen vom Host. Verwenden Sie für externe Dienste vollständige Hostnamen. Der Sicherungsclient für PostgreSQL verwendet ein Passwort. Verlangen Sie für externe Datenbanken TLS mit Zertifikats- und Hostnamenprüfung. Stellen Sie nur eigene vertrauenswürdige Sicherungen wieder her. Schützen Sie Schlüssel und Volumes.

## Privater Objektspeicher [#private-object-storage]

Setzen Sie `S3_BUCKET`, `AWS_REGION` und `STORAGE_ENCRYPTION_KEY`. Erlauben Sie Lesen, Schreiben, Löschen und Auflisten nur unter `S3_PREFIX` (Standard `packages`). Für kompatible HTTPS-Speicher verwenden Sie `S3_ENDPOINT`. Siehe [Replikation](/de/docs/storage/).

## Überwachung [#monitoring]

Nutzen Sie mit vorgefertigten Images einen unabhängigen Dienst im privaten Netz. Rufen Sie `GET /metrics` mit dem Bearer-Token aus `METRICS_TOKEN` ab. Verwahren Sie das Token in einer geschützten Datei. Die Beispiele in `infra/monitoring/prometheus.yml` und `infra/monitoring/alerts.yml` setzen das Compose-Netz voraus. Passen Sie das Ziel an und prüfen Sie die Zustellung der Alarme. Überspringen Sie die folgenden integrierten Monitoring-Dienste.

Verwenden Sie unterschiedliche Geheimnisse für `METRICS_TOKEN` und `GRAFANA_ADMIN_PASSWORD`. Prüfen Sie Grafana unter `127.0.0.1:3001` und Prometheus-Alarme unter `127.0.0.1:9090/alerts`. Richten Sie einen unabhängigen Alarmkanal ein.

```sh
export COMPOSE_FILE=${COMPOSE_FILE:-docker-compose.yml}:docker-compose.monitoring.yml
docker compose up -d --build
```

`CodePushStorageFailover` meldet die Auslieferung von einer geprüften Replik. `CodePushStorageFailure` meldet fehlgeschlagene Lese- oder Schreibvorgänge. Die Regeln betrachten fünf Minuten anhand der Prozesszeit. Synchronisieren Sie die Uhren und überwachen Sie API und Prometheus unabhängig. Ein Neustart löscht Zähler und letzte Ereigniszeiten im Prozess.

`CodePushClockSkew` vergleicht die API-Zeit `codepush_server_time_seconds` mit dem [Zeitstempel der Messung](https://prometheus.io/docs/prometheus/latest/querying/functions/#timestamp) auf dem Kollektor. Die Regel warnt bei einer Abweichung von mehr als 20 Sekunden über eine Minute. Prüfen Sie die Uhren von API und Kollektor sowie die Netzwerklatenz. In derselben VM können beide Uhren gleich falsch gehen. Nutzen Sie eine unabhängige UTC-Referenz.

Das Dashboard **Kivri operations** zeigt Bytes pro Sekunde, mittlere Größen und fehlende Messwerte. Die API erfasst die angegebene Länge abgeschlossener HTTP-200-Antworten. `resolve` enthält eingebettete Daten, `chunk` fasst Patches und Blöcke zusammen und `events` zählt die Antworten auf Gerätemeldungen. HEAD, Fehler und unterbrochene Downloads sind ausgenommen. Gleichen Sie Cache, Wiederholungen, Kompression, Header und TLS mit Proxy-Messungen und der Abrechnung ab.

Verwenden Sie diesen [gewichteten Mittelwert](https://prometheus.io/docs/practices/histograms/) in Bytes als `responseBytes` für die [Traffic-Schätzung](/de/docs/server/#traffic-and-cost). Wählen Sie einen typischen Zeitraum. Steigt `codepush_device_unmeasured_responses_total` für `resolve`, prüfen Sie zuerst die Messlücken.

```text
sum(rate(codepush_device_response_bytes_sum{operation="resolve"}[5m]))
/
(sum(rate(codepush_device_response_bytes_count{operation="resolve"}[5m])) > 0)
```

Bei vielen gleichzeitigen Anfragen zu demselben unveränderlichen Block kann ein API-Prozess einen laufenden Lesevorgang gemeinsam nutzen. `codepush_storage_events{event="sharedChunkReads"}` zählt die hinzugekommenen Anfragen. Jede Anfrage prüft weiterhin den aktuellen Objektverweis und den Hash des Inhalts. Nach Abschluss oder Fehler liest die nächste Anfrage erneut. Für Geräteantworten gibt es keinen gemeinsamen Cache.

## Sichern und wiederherstellen [#back-up-and-restore]

Der Sicherungsdienst verwendet auch ohne Zusatzprofil ein temporäres Dateisystem im Arbeitsspeicher. Setzen Sie [`BACKUP_TMPFS_SIZE`](/de/docs/production/#restrict-container-privileges) höher als die doppelte Größe der entpackten Sicherung und prüfen Sie den verfügbaren RAM. Verwenden Sie für beide Verzeichnisse denselben Eigentümer ohne Root-Rechte.

Erzeugen Sie einen eigenen `BACKUP_ENCRYPTION_KEY` aus 64 Hex-Zeichen. Bewahren Sie beide Schlüssel außerhalb des Dienstes auf. Der Dienst sichert Datenbank und referenzierte Objekte beim Start und täglich. Standardmäßig bleiben sieben Kopien. Lagern Sie diese extern und pausieren Sie Bereinigung und Schemaänderungen während der Sicherung.

```sh
docker compose --profile backup up -d --build
docker compose run --rm --no-deps backup save
docker compose logs backup
```

**Nur auf einem leeren Ziel wiederherstellen.** Verwenden Sie ein neues Compose-Projekt mit demselben Anbieter und denselben Schlüsseln, leerem Datenverzeichnis und Bucket-Präfix sowie dem bisherigen `BACKUP_DIR`. Stoppen Sie API und Sicherungsdienste. Starten Sie das mitgelieferte PostgreSQL vorab mit `docker compose up -d --wait postgres`. Setzen Sie `FILE` auf den Dateinamen der Sicherung.

Legen Sie vor der Übung das maximal zulässige Alter in Sekunden fest (`RPO_SECONDS`). Planen Sie Intervall, Kopierdauer und externe Übertragung ein. `health` prüft nur Zeitplan und grundlegende Dateieigenschaften. Die vollständige Prüfung authentifiziert das Archiv und liest den Beginn aus dem geschützten Verzeichnis. Umbenennen ändert dieses Alter nicht. Das Sicherungsvolume muss harte Links innerhalb eines Ordners unterstützen. Bewahren Sie eine unabhängige Kopie an einem anderen Standort auf.

Mit `backup verify latest` prüfen Sie die neueste Kopie ohne Eingabe eines Dateinamens. Es gibt keinen Rückgriff auf ältere Archive. Die [Hostprüfung](/de/docs/production/#running-host) vergleicht den Bericht mit der lokalen verschlüsselten Datei. `restore` benötigt immer einen konkreten Dateinamen.

Exportieren Sie in einer geschützten Shell dieselbe Konfiguration wie für Compose. Ergänzen Sie die Vorprüfung bei entsprechenden Profilen um `--bundled-postgres` und `--restricted`. Der Bericht bleibt lokal.

```sh
docker compose build backup
umask 077
REPORT="$(mktemp)"
docker compose run --rm -T --no-deps backup verify "$FILE" --json --max-age-seconds "$RPO_SECONDS" > "$REPORT" &&
  npm run production:check -- --backup-report "$REPORT" --rpo-seconds "$RPO_SECONDS"
```

Ersetzen Sie bei einem [vorbereiteten Host](/de/docs/production/#new-host) nach der Prüfung den `npm`-Befehl im Beispiel durch den folgenden Befehl. Ergänzen Sie für Offline-Images `--images "$IMAGES" --pin "$IMAGE_PIN"`.

```sh
node scripts/production-check.mjs --host "$KIVRI_HOST" \
  --backup-report "$REPORT" --rpo-seconds "$RPO_SECONDS"
```

Fahren Sie nur nach erfolgreicher Prüfung auf einem leeren Ziel fort. `ageSeconds` wird aufgerundet. `scratchMinBytes` ist die Untergrenze. Reservieren Sie zusätzlichen Platz für Verwaltung und Wachstum. Die Offline-Prüfung vertraut Ihrem Bericht. Die Wiederherstellung authentifiziert das Archiv erneut und prüft das Alter vor dem Schreiben. Bei älteren Kopien ohne Startzeit schlägt der Vorgang mit Altersgrenze fehl. Nur für eine separat freigegebene Übung mit Altdaten dürfen Sie das Limit in beiden Befehlen weglassen und die Zeit unabhängig prüfen. Die Vorprüfung benötigt ein bekanntes Alter.

Bewahren Sie den erfolgreichen Bericht von `verify --json` an einem vertrauenswürdigen Ort auf und übertragen Sie ihn getrennt. `archiveSha256` bezieht sich auf die gesamte verschlüsselte Datei. `--match-report` liest den Bericht über die Standardeingabe und vergleicht genau die bei der Wiederherstellung authentifizierten Bytes. Bei `report_invalid` oder `archive_changed` bleibt das Ziel unverändert. Prüfen Sie eine ersetzte Datei erneut. Das Alter wird separat geprüft. Die Prüfsumme allein belegt die Herkunft des Berichts nicht.

```sh
docker compose run --rm -T --no-deps backup restore "$FILE" \
  --max-age-seconds "$RPO_SECONDS" --match-report --json < "$REPORT"
```

Bei gespiegeltem Speicher [stellen Sie die Replik wieder her](/de/docs/storage/#verify-and-repair) und prüfen Sie beide Kopien nach dem Import vor dem Zustandsvergleich. Die API bleibt dabei gestoppt.

Wiederholen Sie den Vorgang nach Fehlern auf einem neuen Ziel. Prüfen Sie ein bekanntes signiertes Release und seine Blöcke vor der Verkehrsumschaltung.

Prüfen Sie bei einem Fehler zuerst den Exitcode. Bei `--json` verhindern `age_unknown`, `clock_skew`, `invalid_time` und `expired` die automatische Verwendung der Sicherung. Bei `archive_unreadable` prüfen Sie Schlüsselquelle, verfügbaren Speicher und Originalarchiv. Bei `database_not_empty` oder `storage_not_empty` wählen Sie ein neues, leeres Ziel. Löschen Sie dazu niemals die aktive Datenbank. Behandeln Sie einen fehlenden Bericht, unbekannte Codes oder `ok: false` als fehlgeschlagene Prüfung.

## Wiederherstellung vor der Freigabe prüfen [#restore-state]

Sperren Sie für die Übung Schreibzugriffe, Geräteanfragen, Hintergrundaufgaben und Anmeldungen an der Quelle. Stoppen Sie API und automatische Sicherungen. Verwenden Sie direkt vor der manuellen Sicherung die Compose-Konfiguration der Quelle. Bewahren Sie den Bericht geschützt und getrennt von der Sicherung auf.

```sh
umask 077
STATE="$(mktemp)"
docker compose run --rm -T --no-deps codepush node dist/infra/storage.js check --state > "$STATE"
```

Wechseln Sie nach erfolgreicher Wiederherstellung zur Zielkonfiguration mit derselben Kivri-Version. `STATE` muss auf die vertrauenswürdige Datei zeigen. Lassen Sie die API gestoppt.

```sh
docker compose run --rm -T --no-deps codepush node dist/infra/storage.js check --compare < "$STATE"
```

Prüfen Sie `resume` in beiden Berichten vor dem API-Start. Es zählt gültige, nicht widerrufene Datenbankschlüssel, mögliche automatische Rollouts, offene Prüfungen von Releases und Einstellungen sowie ausstehende, laufende und erneut zu sendende Benachrichtigungen. Halten Sie ausgehende Verbindungen bis zur Prüfung durch die Verantwortlichen isoliert. Auch ein übereinstimmender Zustand kann gültige Zugänge und offene Aufgaben enthalten. Die Zähler sagen keine Aktion voraus und umfassen keine Zugangsdaten aus der Umgebung. Ein Schlüssel kann während der Prüfung ablaufen.

Code 0 bestätigt übereinstimmende Gruppen und erfolgreich geprüfte Objektkopien. Code 2 meldet abweichende Gruppen oder beschädigte Kopien, Code 1 einen fehlgeschlagenen Prüflauf. Klären Sie Abweichungen vor der Freigabe. Der unsignierte Bericht enthält Zähler und Prüfsummen für Releases, Zugriffe, Freigaben, Audit und weitere dauerhafte Daten. Für Gerätetelemetrie wird nur die Anzahl verglichen. Die Wiederherstellung entfernt OIDC-Sitzungen und ausstehende Anmeldungen. Alle müssen sich erneut anmelden.

Gleichen Sie im Ernstfall Schlüsselwiderrufe, Rechte, Freigaben, ausstehende Benachrichtigungen und Release-Sequenzen seit der Sicherung mit einem unabhängigen Protokoll ab. Selbst eine identische Sicherung kann einem Widerruf vorausgehen. Öffnen Sie den Zugriff erst nach Prüfung der Rechte und der Clientkompatibilität. Bei neuen Schreibvorgängen auf dem Ziel beide Datenstände sichern und Änderungen vor einer Rückkehr abgleichen. Siehe [Speicherprüfung](/de/docs/storage/#verify-and-repair).

### Wiederhergestellte API-Schlüssel widerrufen [#restore-keys]

Lassen sich Widerrufe nach dem Snapshot nicht rekonstruieren, sperren Sie den Verwaltungszugang und sichern vorab einen unabhängigen Administrationszugang. Ergänzen Sie den obigen `restore`-Befehl nur für ein **neues leeres Ziel** um `--revoke-api-keys`. Damit werden alle bisher nicht widerrufenen API-Schlüssel der Datenbank einschließlich abgelaufener Schlüssel widerrufen. Archiv und Quelle bleiben unverändert. Der Befehl erzeugt einen Audit-Eintrag und gibt die Zahl unter `revokedApiKeys` aus. CI- und Bootstrap-Schlüssel aus der Umgebung, IdP-Zugänge und Signaturschlüssel für Releases und Konfiguration sind separat zu wechseln und zu prüfen.

Verwenden Sie `--compare-revoked` statt `--compare` ausschließlich nach einer Wiederherstellung mit `--revoke-api-keys`. Übergeben Sie vor dem API-Start den vertrauenswürdigen Ausgangsbericht. Der gewöhnliche Vergleich meldet den neuen Audit-Eintrag und geänderte Schlüssel.

```sh
docker compose run --rm -T --no-deps codepush node dist/infra/storage.js check --compare-revoked < "$STATE"
```

Erforderlich sind Exitcode 0 und derselbe Wert für `revokedApiKeys` wie bei der Wiederherstellung. Die Prüfung berücksichtigt im Arbeitsspeicher genau einen Audit-Eintrag und die passenden Widerrufszeitpunkte. Alle übrigen Felder müssen übereinstimmen. Alle ausgegebenen Schlüssel müssen widerrufen sein und es darf keine Anmeldesitzung bestehen. Prüfen Sie die Ablehnung alter Zugänge, bevor Sie neue Schlüssel mit minimalen Rechten vergeben. Eine fehlgeschlagene Wiederherstellung kann unvollständige Daten hinterlassen. Wiederholen Sie sie auf einem leeren Ziel.
