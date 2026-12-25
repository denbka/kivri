---
title: HTTP-API
description: Wählen Sie den passenden Endpunkt und das Authentifizierungsverfahren.
---

[Erstellen Sie eine cURL-Anfrage](/de/docs/explorer/) oder [laden Sie OpenAPI herunter](/openapi.json). Der Explorer arbeitet lokal und sendet nichts.

## Geräte-API [#device-api]

Nutzen Sie das [SDK](/de/docs/sdk/) über HTTPS. Der Deployment-Schlüssel kennzeichnet die Umgebung. Senden Sie niemals ein Verwaltungstoken. Beispiel für `POST /device/resolve` vor dem Hinzufügen einer frischen Nonce.

```json
{
  "deploymentKey": "public-deployment-key",
  "clientUniqueId": "random-installation-id",
  "appVersion": "1.0.0",
  "platform": "ios",
  "runtime": "ios-42",
  "sequence": 0,
  "attributes": {"tier": "pro"},
  "settingsOnly": false
}
```

- `values` enthält Einstellungen. Ohne passendes Release ist `update` gleich `null`. Split-Clients senden zusätzlich `moduleContract`.
- `GET /device/chunks/{hash}` liefert einen Block oder einen unveränderlichen Binärpatch. Prüfen Sie vor der Bereitstellung Signatur, Geltungsbereich, Ablauf, Sequenz und alle Datei- und Block-Hashes.
- Bei signierten Hermes-Bundles helfen `files[].sizes` und `patchHashes` bei der Auswahl. Vertrauen Sie nur `ota.bsdiff` aus der geprüften Signatur. Bis zu vier Einträge enthalten `base` (SHA-256 der Basis), `size` und entweder `hash` (SHA-256 des Patches) oder `inline` (ein Base64-Patch bis 192 Byte). Prüfen Sie Basis, Patch und Zieldatei. Falls der Patch nicht anwendbar ist, verwenden Sie `chunks`.
- Behalten Sie beim Upload `packageInfo.bsdiff` mit den Base64-Patches in Signaturreihenfolge bei. Überspringen Sie den eingebetteten Patch. Pro externem Patch gilt 1 MiB, für das gesamte JSON-Feld 6 MiB. Erlauben Sie am Verwaltungsproxy 257 MiB für ein ZIP bis 250 MiB, das JSON-Feld und die Multipart-Kopfzeilen.
- `POST /device/events` erfasst Starts, Downloads und Experimente. Meldungen belegen keine Identität.

## Signierte Antwort [#signed-resolve]

Senden Sie für signierte Einstellungen eine neue zufällige `nonce` aus 16–128 Buchstaben, Ziffern oder `._-`. Prüfen Sie `configProof.signature` mit dem hinterlegten RSA-Schlüssel (RS256) über die folgenden UTF-8-Bytes. Behalten Sie die Schlüsselreihenfolge bei. Verwerfen Sie abgelaufene Signaturen und Laufzeiten über 330 Sekunden einschließlich Uhrtoleranz.

```js
const meta = update && [update.label, update.proof, update.isMandatory, update.description];
const message = JSON.stringify(['now-config-v1', expires, request, values, meta])
  .replace(/[^\x20-\x7e]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
```

## Verwaltungs-API [#management-api]

`GET /management/me` liefert `deviceServer` und den öffentlichen Konfigurationsschlüssel. `POST /management/projects/{projectId}/signing` erwartet die Projektrevision `revision` und `keys` mit einem oder zwei Paaren aus `appId` und `publicKey`. Nur Administratoren dürfen die ersten Schlüssel für unsignierte Apps mit Staging und ohne Releases registrieren. Die Registrierung erfolgt in einer Transaktion. Bei einem Konflikt erstellen Sie einen neuen Plan.

Senden Sie für interne `/management/`-Routen einen [eingeschränkten Schlüssel](/de/docs/access/) in `Authorization: Bearer <token>`. Deployment-Pfade beginnen mit `/management/apps/{app}/deployments/{deployment}`. Lesen Sie bei Revisionskonflikten (409) den aktuellen Stand erneut. `/metrics` benötigt ein eigenes `METRICS_TOKEN`.

Verwenden Sie für ein signiertes Release `GET /management/apps/{app}/deployments/{deployment}/recovery?label=v1&days=7&group=affected&page=1`. Das erforderliche Label begrenzt die Gültigkeit der kurzen Codes. Der Bericht zur [Wiederherstellung](/de/docs/admin/#recovery-after-a-failure) gruppiert die Meldungen pro Installation vor der Seiteneinteilung. Die Zähler gelten für den gesamten Zeitraum. Eine Installation kann unter `delivery` und `launch` erscheinen. `recovered` ist die Summe aus `same` und `newer`.

Bei automatischer Zustellung ergänzt das SDK das Ereignis `rejected` um `delivery` (`waiting` oder `exhausted`) und einen festen Code `reason`. Mit `once: true` zählt der Server jeden Meldungstyp nur einmal pro Installation und Release. Ohne diese Felder ist die Phase des abgelehnten Versuchs unbekannt.

## Kompatibilität prüfen [#check-compatibility]

```sh
kivri whoami --json
```

Vergleichen Sie vor Änderungen `cliVersion` und `serverVersion`. Meldet ein älterer Server keine Version, liefert die CLI `serverVersion: null` und `matchingVersion: false`. Verwenden Sie dieselbe Version für CLI, Console und Server. Die Prüfung gibt einen Hinweis. Prüfen Sie bei der Automatisierung zuerst den Exitcode. Lesen Sie bei Erfolg das Objekt aus stdout und ignorieren Sie zusätzliche Felder. Bei Fehlern geben einige Befehle JSON auf stdout aus, andere schreiben Hinweise nach stderr. Halten Sie beide Ausgaben getrennt.
