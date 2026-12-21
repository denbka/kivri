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

## Privater Objektspeicher [#private-object-storage]

Setzen Sie `S3_BUCKET`, `AWS_REGION` und `STORAGE_ENCRYPTION_KEY`. Erlauben Sie Lesen, Schreiben, Löschen und Auflisten nur unter `S3_PREFIX` (Standard `packages`). Für kompatible HTTPS-Speicher verwenden Sie `S3_ENDPOINT`. Siehe [Replikation](/de/docs/storage/).

## Überwachung [#monitoring]

Verwenden Sie unterschiedliche Geheimnisse für `METRICS_TOKEN` und `GRAFANA_ADMIN_PASSWORD`. Prüfen Sie Grafana unter `127.0.0.1:3001` und Prometheus-Alarme unter `127.0.0.1:9090/alerts`. Richten Sie einen unabhängigen Alarmkanal ein.

```sh
export COMPOSE_FILE=${COMPOSE_FILE:-docker-compose.yml}:docker-compose.monitoring.yml
docker compose up -d --build
```

## Sichern und wiederherstellen [#back-up-and-restore]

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
