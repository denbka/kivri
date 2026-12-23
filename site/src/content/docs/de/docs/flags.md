---
title: Feature-Flags und Experimente
description: Testen Sie einen neuen Startbildschirm und messen Sie die Zielerreichung.
---

Aktivieren Sie `newHome` für die Hälfte der geeigneten Installationen. Revision `0` erstellt den Schlüssel. Verwenden Sie für Änderungen die aktuelle Revision. Warten Sie bei aktiver [Prüfung](/de/docs/settings-review/) auf die Freigabe.

Wählen Sie in der [Console](/de/docs/admin/) **Flags und Konfiguration → + Flag**. Geben Sie unter **Werte** den Schlüssel ein, unter **Verteilung** 50 % und das Experiment und unter **Details** die zuständige Person. Die Ansichten teilen sich einen Entwurf. Prüfen Sie vor dem Speichern die Zielgruppe. Ein leerer Filter lässt alle geeigneten Geräte zu.

```sh
kivri settings Wallet-iOS Production newHome --revision 0 --set \
  '{"kind":"flag","owner":"Mobile","value":true,"fallback":false,"rollout":50,"experiment":{"goal":"finish","minDevices":20}}'
kivri settings Wallet-iOS Production --due-soon
kivri settings Wallet-iOS Production --stale
```

## Flag lesen und Ergebnis melden [#read-a-flag-and-report-the-outcome]

Verwenden Sie eine stabile zufällige Installations-ID. Lesen Sie das Flag beim Anzeigen des Bildschirms, um den Kontakt zu erfassen. Rufen Sie `onFinished` in beiden Gruppen auf. `convert` benötigt einen passenden Kontakt.

```ts
await client.refresh({ tier: 'pro' });
const screen = client.flag('newHome', false) ? 'new' : 'classic';

async function onFinished() {
  const reported = await client.convert('newHome', 'finish');
  return reported;
}
```

## Ergebnisse vergleichen [#compare-results]

```sh
kivri experiment Wallet-iOS Production newHome --json
```

Pro Gruppe zählt jede Installation einmal mit höchstens einer Konversion. Bis beide Gruppen im Beispiel 20 Installationen erreichen, bleiben die Raten bei `collecting` verborgen. `deltaPp` zeigt die Differenz in Prozentpunkten. Daten verfallen nach 30 Tagen. Änderungen an Zielgruppe, Werten, Ziel oder Mindestgröße setzen den Vergleich zurück.

Deaktivierte, archivierte oder abgelaufene Einstellungen liefern den Ersatzwert. `trackSettings: false` schaltet Kontakt- und Konversionsmeldungen aus. Entscheiden Sie über Zugriff und Zahlungen auf dem Server.
