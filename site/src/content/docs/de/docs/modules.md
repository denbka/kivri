---
title: Vom Bundle zu Modulen
description: Entscheiden Sie, wann Teams eigene Versionen und Prüfungsrechte benötigen.
---

Solange ein Team die App betreut, genügen [signierte OTA-Updates](/de/docs/signed-ota/). Bei Modulen signieren Teams ihre Beiträge und die für die App zuständige Stelle das geprüfte Gesamtpaket. Rollout, Aktivierung und Wiederherstellung betreffen immer den gesamten Satz. Alle Module haben die Rechte der App.

## Gezieltes Rollback [#try-a-selective-rollback]

Starten Sie nach der [lokalen Einrichtung](/de/docs/signed-ota/#run-the-local-demo) `npm run demo:console`. Öffnen Sie die angezeigte Adresse und verwenden Sie `operator` aus der temporären Datei. Vergleichen Sie v3 und v4 unter **Analysen → Module**. Training kehrt zu 1.0.0 zurück, Progress bleibt bei 1.1.0. Beenden Sie mit Strg+C. Im Terminal genügt `npm run demo:modules`.

## Bestehende Laufzeit übernehmen [#adopt-an-existing-runtime]

Wählen Sie `bundle`, um einen kompatiblen signierten Build weiterzuverwenden. Beenden oder pausieren Sie den Rollout, schließen Sie offene Prüfungen ab und registrieren Sie die Laufzeit mit Teamschlüsseln in Staging. CI erstellt ein Bundle aus den exakt signierten Quellen. Dokumentieren Sie den reproduzierbaren Build. **Die Registrierung macht die Modulprüfung verbindlich** für künftige Releases dieser Laufzeit.

## Getrennte Auslieferung [#opt-into-separate-delivery]

Veröffentlichen Sie für `split` einen neuen Build mit eigener Laufzeit und versioniertem Host-Vertrag. Verwenden Sie Metro-JavaScript, CommonJS-Module und integrierte Ersatzansichten. Native Abhängigkeiten bleiben im Host. Hinterlegen Sie die Schlüssel über die [geprüfte Richtlinie](/de/docs/module-release/#1-register-trusted-keys).

Verwenden Sie [CLI](/de/docs/cli/#install-and-log-in) und SDK in Version 1.0.0. Erstellen Sie die native App nach der Installation neu.

```sh
npm install --ignore-scripts --save-exact @kivri/react-native-sdk@1.0.0
kivri init Wallet-iOS Staging -p ios -t 2.0.0 --runtime ios-split-1 \
  --policy @policy.json \
  --server https://updates.example.org --deployment-key="$IOS_STAGE_KEY" \
  --public-key "$RELEASE_PUBLIC_PEM" --config-public-key "$CONFIG_PUBLIC_PEM"
```

Registrieren Sie Routen einmal mit dem [SDK-Client](/de/docs/sdk/). Bestätigen Sie den Start erst, wenn die wichtigen Ansichten funktionieren.

```tsx
import React from 'react';
import { Text, View } from 'react-native';
import { moduleScreen } from '@kivri/react-native-sdk/react';
import { LocalTraining } from './LocalTraining';

const host = client?.modules({ react: React, 'react-native': { Text, View } });
const Training = host ? moduleScreen(host, 'training', LocalTraining) : LocalTraining;
```

## Grenzen [#operating-limits]

Bis zu 32 Module mit je 8 MiB, 32 MiB für die Host-Einstiegsdatei, 48 MiB insgesamt und 512 KiB für den signierten Graphen. [Ein Modul veröffentlichen oder zurücksetzen](/de/docs/module-release/).
