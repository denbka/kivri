---
title: Projekte
description: Gruppieren Sie iOS und Android mit getrennten Releases und Berechtigungen.
---

Ein Projekt enthält höchstens eine App je Plattform. Apps können auch einzeln bleiben. Erstellen Sie als Administrator ein Projekt in der [Console](/de/docs/admin/) oder auf einem neuen Server per CLI. Jede neue Plattform erhält eigene Deployments für Staging und Production.

```sh
kivri project add Wallet --set '[{"platform":"ios","name":"Wallet-iOS"},{"platform":"android","name":"Wallet-Android"}]'
kivri project add Maps --set '[{"platform":"ios","name":"Maps-iOS"}]'
kivri project ls --days 7 --json
```

Nach der [nativen Einrichtung](/de/docs/sdk/#connect-a-native-project) können Operatoren mit `kivri push Wallet 1.0.0 -p ios` über den Projektnamen veröffentlichen. [Verknüpfen Sie das Projekt](/de/docs/cli/#push-a-signed-update), um Plattform und Signaturschlüssel auf diesem Rechner zu speichern. Jeder Aufruf betrifft nur eine Plattform.

## Übersicht lesen [#read-the-dashboard]

Wählen Sie 1, 7 oder 30 Tage. Prüfen Sie Deployments mit Fehlern, automatischen Stopps oder Regressionspausen. Der Speicherwert zählt eindeutige Archive und Modulquellen je App. [Planen Sie](/de/docs/server/#server-sizing) Blöcke und Sicherungen separat.

## Team verwalten [#manage-the-team]

Beschränken Sie [Schlüssel](/de/docs/access/) auf App und Deployment. Zuordnung und Trennung erhalten Releases, Schlüssel und Rechte. Nur leere Projekte lassen sich löschen. Verwenden Sie für `project attach`, `rename`, `detach` und `rm` die aktuelle `--revision` aus `project ls --json`.
