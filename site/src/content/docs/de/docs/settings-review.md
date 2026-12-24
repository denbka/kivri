---
title: Flags und Konfiguration freigeben
description: Geben Sie eine Revision frei, stellen Sie einen Stand wieder her oder aktivieren Sie den Ersatzwert.
---

## Vorschlag und Entscheidung [#propose-and-decide]

Standardmäßig gilt `REQUIRE_SETTING_REVIEW=true` für alle Deployments. Bei ausdrücklich deaktivierter globaler Regel kann ein Administrator einzelne Deployments schützen. Releases haben eine eigene Freigabe.

```sh
kivri setting-review Wallet-iOS Staging --set true
```

Reichen Sie als Operator einen Vorschlag ein. `--require-review` verhindert eine direkte Änderung bei aufgehobenem Schutz.

```sh
kivri settings Wallet-iOS Staging quickPay --revision 0 --require-review \
  --set '{"kind":"flag","value":true,"fallback":false,"rollout":5,"owner":"payments"}'
kivri setting-history Wallet-iOS Staging quickPay --status pending
```

Eine andere Person setzt `CHANGE_ID` auf die ID des Vorschlags und prüft die Änderungen.

```sh
kivri setting-history Wallet-iOS Staging --id "$CHANGE_ID"
```

Geben Sie nur die geprüfte Revision frei. Laden und prüfen Sie bei HTTP 409 den aktuellen Stand erneut.

```sh
kivri setting-decide Wallet-iOS Staging "$CHANGE_ID" approve --revision 0
```

## Sofortiger Ersatzwert [#emergency-fallback]

Deaktivieren Sie die aktuelle Revision. Damit verfallen offene Vorschläge. Geräte erhalten den freigegebenen Ersatzwert beim nächsten Abruf.

```sh
kivri setting-disable Wallet-iOS Staging quickPay --revision 1
kivri setting-history Wallet-iOS Staging quickPay --status disabled --json
```

Zum Wiederherstellen setzen Sie `DISABLE_ID` auf die passende ID aus dem Verlauf und verwenden die neue Revision. Der Vorschlag erfordert eine Freigabe.

```sh
kivri setting-restore Wallet-iOS Staging quickPay "$DISABLE_ID" \
  --side before --revision 2 --require-review
```

## Aktualisierung im Vordergrund [#refresh-on-active-devices]

Binden Sie den Hook einmal nahe der React-Wurzel ein. `AppState` pausiert Abfragen im Hintergrund. Das Standardintervall beträgt drei Minuten. Fehlversuche verlängern [signierte Antworten](/de/docs/access/#pin-configuration-responses) nicht. Nach Ablauf gelten lokale Standardwerte.

```tsx
import { AppState } from 'react-native'
import { useConfigRefresh } from '@kivri/react-native-sdk/react'

useConfigRefresh(client, { appState: AppState, intervalMs: 120000 })
```
