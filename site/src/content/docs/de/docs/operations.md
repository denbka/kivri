---
title: Datenbank und Sicherungen
description: Wählen Sie den Speicher, überwachen Sie den Dienst und stellen Sie eine konsistente Sicherung wieder her.
---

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

Verwenden Sie unterschiedliche Geheimnisse für `METRICS_TOKEN` und `GRAFANA_ADMIN_PASSWORD`. Prüfen Sie Grafana unter `127.0.0.1:3001` und Prometheus-Alarme unter `127.0.0.1:9090/alerts`. Richten Sie einen unabhängigen Alarmkanal ein.

```sh
export COMPOSE_FILE=${COMPOSE_FILE:-docker-compose.yml}:docker-compose.monitoring.yml
docker compose up -d --build
```

## Sichern und wiederherstellen [#back-up-and-restore]

Der Sicherungsdienst verwendet auch ohne Zusatzprofil ein temporäres Dateisystem im Arbeitsspeicher. Setzen Sie [`BACKUP_TMPFS_SIZE`](/de/docs/production/#restrict-container-privileges) höher als die doppelte Größe der entpackten Sicherung und prüfen Sie den verfügbaren RAM. Verwenden Sie für beide Verzeichnisse denselben Eigentümer ohne Root-Rechte.

Erzeugen Sie einen eigenen `BACKUP_ENCRYPTION_KEY` aus 64 Hex-Zeichen. Bewahren Sie beide Schlüssel außerhalb des Dienstes auf. Der Dienst sichert Datenbank und referenzierte Objekte beim Start und täglich. Standardmäßig bleiben sieben Kopien. Lagern Sie diese extern und pausieren Sie Bereinigung und Schemaänderungen während der Sicherung.

```sh
docker compose --profile backup up -d --build
docker compose run --rm --no-deps backup save
docker compose logs backup
```

**Nur auf einem leeren Ziel wiederherstellen.** Verwenden Sie ein neues Compose-Projekt mit demselben Anbieter und denselben Schlüsseln, leerem Datenverzeichnis und Bucket-Präfix sowie dem bisherigen `BACKUP_DIR`. Stoppen Sie API und Sicherungsdienste. Starten Sie das mitgelieferte PostgreSQL vorab mit `docker compose up -d --wait postgres`. Setzen Sie `FILE` auf den Dateinamen der Sicherung.

```sh
docker compose build backup
docker compose run --rm --no-deps backup verify "$FILE"
```

Fahren Sie nur nach erfolgreicher Prüfung und auf einem leeren Ziel fort.

```sh
docker compose run --rm --no-deps backup restore "$FILE"
```

Wiederholen Sie den Vorgang nach Fehlern auf einem neuen Ziel. Prüfen Sie ein bekanntes signiertes Release und seine Blöcke vor der Verkehrsumschaltung.
