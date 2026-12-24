---
title: Checkliste für den Produktivbetrieb
description: Prüfen Sie die Konfiguration, trennen Sie den Datenverkehr und testen Sie die Wiederherstellung.
---

## Vor dem Start prüfen [#inspect-the-deployment-before-starting-it]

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

## Öffentliche und interne Routen [#separate-public-and-private-routes]

Geben Sie über HTTPS mit Ratenbegrenzung nur `POST /device/resolve`, `POST /device/events` und `GET /device/chunks/{hash}` frei. Siehe `infra/edge/`. Verwaltung, Metriken und Console bleiben intern. Protokollieren Sie keine Zugangsdaten, URL-Parameter oder Anfragetexte.

## Release erproben [#rehearse-a-release]

- Testen Sie Anmeldung, Rollenentzug, verweigerte Signatur und [unabhängige Freigabe](/de/docs/rollout/).
- Testen Sie auf echten iOS- und Android-Geräten Offline-Starts, verpasste Push-Nachrichten, knappen Speicher, Downloadabbrüche und unbestätigte Starts.
- Stoppen Sie die Auslieferung, prüfen Sie Alarme, wechseln Sie Schlüssel und signieren Sie ein Rollback. [Stellen Sie eine Sicherung](/de/docs/operations/#back-up-and-restore) isoliert wieder her, prüfen Sie Hashes und messen Sie die Dauer. Planen Sie eine unabhängige Sicherheitsprüfung.
