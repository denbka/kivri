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

Verbinden Sie bei einem neuen Projekt [Staging](/de/docs/cli/#connect-a-console-project) über die Übersicht oder [testen Sie den Timer](/de/docs/sdk/#first-bundle-from-console). Die Übersicht aktualisiert sich automatisch. Kopieren Sie nach der ersten SDK-Anfrage den Befehl für jede Plattform und bestätigen Sie Staging im Terminal. In den ersten 24 Stunden einer aktiven v1 mit 100 % Rollout zeigt die Übersicht, welche App noch einen Neustart benötigt. Erst ein bestätigter Start zählt als Installation.

## Übersicht lesen [#read-the-dashboard]

Wechseln Sie zwischen **Tabellenansicht** und **Kachelansicht**. Sortieren Sie nach Name, Geräten, aktiven Releases oder Bundle-Speicher. Der Status zeigt die Anzahl der betroffenen Deployments und offenen Prüfungen. Wählen Sie eine Kennzahl für das Diagramm. Klicken Sie unter den Kacheln auf ihren Namen, um das Diagramm einzuklappen und die Deployments nach oben zu holen.

Im Verzeichnis können Sie nach Projekt oder App suchen und nach Vorfällen oder ausstehenden Prüfungen filtern. Wählen Sie in der **Projektübersicht** Plattform und Deployment. Bei einem einzigen Treffer öffnet die Seitenleiste das Deployment direkt. Klicken Sie auf einen Balken oder nutzen Sie die Pfeiltasten, um Downloads, Installationen und Fehler in UTC zu vergleichen. Das erste und das letzte Intervall können unvollständig sein. Gerätezahlen werden über die Deployments summiert. Berichte belegen keine Identität.

Unter **Zur Prüfung** gelangen Sie direkt zur Release-Revision oder zum Verlauf der Flag- und Konfigurationsänderungen. Darunter sehen Sie aktive Releases je Runtime. Die Zahlen öffnen die Analysen, das Pulssymbol die Wiederherstellung. Beim Plattformwechsel bleiben Bereich und gleichnamiges Deployment erhalten. Fehlt es, wählen Sie ein anderes.

Prüfen Sie unter **Allgemeine Einstellungen** die Signatur und Freigaberegeln und öffnen Sie **SDK anbinden**. Setzen Sie Umgebungsvariablen für Server, App-Version, Runtime, Deployment-Schlüssel und Dateien der öffentlichen Schlüssel. Führen Sie `init` zuerst mit `--dry-run` aus. Die optionale [Prüfung beim Start](/de/docs/sdk/#delivery-timing) ergänzt `--delivery startup,foreground`. Verwenden Sie eine neue Runtime, binden Sie `useLaunch` und `useOTA` ein und bauen Sie die App neu. Beim Start wartet die App bis zu zwei Sekunden auf das Netzwerk. Spätere Downloads werden beim nächsten Kaltstart aktiv.

Wählen Sie 1, 7 oder 30 Tage. Prüfen Sie Deployments mit Fehlern, automatischen Stopps oder Regressionspausen. Der Speicherwert zählt eindeutige Archive und Modulquellen je App. [Planen Sie](/de/docs/server/#server-sizing) Blöcke und Sicherungen separat.

## Team verwalten [#manage-the-team]

Beschränken Sie [Schlüssel](/de/docs/access/) auf App und Deployment. Zuordnung und Trennung erhalten Releases, Schlüssel und Rechte. Nur leere Projekte lassen sich löschen. Verwenden Sie für `project attach`, `rename`, `detach` und `rm` die aktuelle `--revision` aus `project ls --json`.

## Bestätigungen nach Version [#confirmations-by-version]

Öffnen Sie **Bestätigungen nach Version** in der Projektübersicht oder verwenden Sie den folgenden Befehl. Jede Zeile zeigt die letzte Revision für App, Umgebung, Runtime, Versionsbereich der App und optionalen Modulvertrag. Fehlt das Ziel in einer anderen sichtbaren Umgebung derselben App, erscheint eine Zeile ohne Release. Auch ausstehende und gestoppte Revisionen bleiben sichtbar. Prüfen Sie die Revision, bevor Sie den Rollout ändern.

```sh
kivri project coverage Wallet --json
```

Der Bericht zählt kompatible Installationen mit Kontakt in den letzten sieben Tagen und wie viele davon den Start dieses Labels bestätigt haben. Der Nenner umfasst auch Installationen außerhalb des Rollouts. Addieren Sie keine überlappenden Bereiche. Eine fehlende Meldung belegt keinen Fehler. Ohne Beobachtungen oder bei deaktivierter Reichweitenmessung sind die Zähler `null`. Der Bericht umfasst bis zu 128 Ziele und ändert keinen Rollout.
