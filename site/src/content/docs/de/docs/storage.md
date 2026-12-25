---
title: Speicher und Wiederherstellung
description: Spiegeln Sie verschlüsselte Objekte, reparieren Sie Kopien und prüfen Sie die Bereinigung.
---

## Replikat hinzufügen [#add-a-replica]

Verwenden Sie unabhängige Volumes oder private Buckets mit `STORAGE_ENCRYPTION_KEY`. Beide Speicher müssen jeden Schreibvorgang bestätigen. Bei Ausfall kann das geprüfte Replikat Daten liefern. Halten Sie unabhängige [Sicherungen](/de/docs/operations/#back-up-and-restore) vor.

```sh
S3_BUCKET=wallet-primary
AWS_REGION=eu-central-1
S3_REPLICA_BUCKET=wallet-secondary
S3_REPLICA_REGION=eu-west-1
REPLICA_READ_TIMEOUT_MS=5000
```

Speichern Sie nur geprüfte Blöcke im Cache. Für `/device/chunks/` setzt die API `private, max-age=31536000, immutable` erst nach Prüfung der Daten. Bei fehlenden oder unlesbaren Blöcken gilt `no-store`. Leiten Sie diesen Header im Proxy unverändert weiter. Prüfen Sie beim Upgrade, ob ältere Fehlermeldungen noch im Cache liegen. Speichern Sie keine individuellen Antworten von `/device/resolve` im Cache.

## Prüfen und reparieren [#verify-and-repair]

Stoppen Sie Schreibzugriffe und Sicherungen. Bewahren Sie ein separates Abbild auf. Nutzen Sie in Compose die Dienstkonfiguration. Code 2 meldet beschädigte Kopien, 1 einen Ausführungsfehler. Ersetzen Sie `check` durch `repair` für die Reparatur aus einer geprüften Kopie und wiederholen Sie `check`. Bei zwei defekten Kopien benötigen Sie eine Sicherung.

```sh
docker compose run --rm --no-deps codepush node dist/infra/storage.js check
```

Vergleichen Sie bei der Wiederherstellungsübung [den Zustand](/de/docs/operations/#restore-state) von Releases, Schlüsseln und Freigaben zusammen mit den gespeicherten Objekten.

## Verwaiste Objekte bereinigen [#clean-abandoned-objects]

`prune` zeigt nicht referenzierte Objekte an, die älter als 24 Stunden sind. Die Release-Historie bleibt erhalten. Lassen Sie Schreibzugriffe, Automatisierung und Sicherungen gestoppt. Übergeben Sie den Fingerabdruck erst nach der Prüfung mit `--apply`. Erstellen Sie nach einem Abbruch einen neuen Prüfbericht und Plan.
