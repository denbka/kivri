---
title: Sicherheitsmodell
description: Erfahren Sie, was die Signatur bestätigt und welche Entscheidungen im Backend bleiben.
---

## Vertrauensgrenze eines Releases [#release-trust-boundary]

Das SDK prüft Signatur, Pfade, Hashes, Plattform, Versionsbereich, Laufzeit, App, Deployments, Sequenz und Ablauf. Es vertraut dem eingebetteten öffentlichen Schlüssel, dem lokalen Speicher und der Geräteuhr. Neuinstallationen haben keine Vorgeschichte. Setzen Sie `minSequence` im Build.

- Der Server kann Updates zurückhalten oder andere zulässige signierte Versionen wählen. Halten Sie den Release-Schlüssel vom Server fern und [wechseln Sie kompromittierte Schlüssel](/de/docs/access/#rotate-a-release-key).
- Deployment-IDs und Blockadressen sind öffentlich. Speicherverschlüsselung verbirgt installiertes JavaScript nicht. Halten Sie Geheimnisse aus Bundles und Flags heraus.
- Gerätemeldungen sind fälschbar. Signierte Einstellungen hängen vom Online-Signaturdienst ab. Prüfen Sie Rechte und Zahlungen im Backend.

## Vertrauen in Module [#module-trust-boundaries]

[Module](/de/docs/modules/) teilen die Rechte der App. Führen Sie nur vertrauenswürdigen Code aus. Trennen Sie Team-, Release- und Konfigurationsschlüssel. Schützen Sie die Verwaltung und exportieren Sie vor dem [Produktivbetrieb](/de/docs/production/) Audit-Daten in unabhängigen Speicher.
