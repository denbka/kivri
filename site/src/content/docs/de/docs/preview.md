---
title: Release-Vorschau
description: Prüfen Sie Signatur und Zielgruppe vor dem ZIP-Upload.
---

Speichern Sie bis zu 100 fiktive Profile in `samples.json` (maximal 1 MiB). [Verbinden Sie die CLI](/de/docs/cli/) mit einem Operator- oder eingeschränkten CI-Schlüssel.

```json
[
  {
    "clientUniqueId": "test-01",
    "appVersion": "1.0.0",
    "runtime": "ios-42",
    "platform": "ios",
    "attributes": { "tier": "pilot" }
  }
]
```

[Bereiten Sie das Bundle](/de/docs/doctor/#validate-a-package-locally) in `./prepared` vor und [richten Sie die Signatur ein](/de/docs/cli/#signing-keys).

```sh
kivri push Wallet-iOS 1.0.0 --input ./prepared --rollout 10 \
  --audience '{"tier":["pilot"]}' --preview --devices @samples.json --json
```

`push --preview` (oder `release --dry-run --preview`) sendet Metadaten, Signatur und Beispiele. ZIP und privater Schlüssel bleiben lokal. Verlangen Sie `ok: true` und `signature: verified`. Prüfen Sie `requiresApproval` und die Begründungen je Profil. Die Vorschau reserviert kein Label und garantiert keine Auslieferung.

## Reichweite und Datenschutz [#reach-and-privacy]

`reach` schätzt kompatible Installationen aus pseudonymisierten Prüfungen der letzten sieben Tage. Zielgruppenfilter können `null` ergeben. `PREVIEW_REACH_ENABLED=false` beendet die Erfassung. Die [Analyse](/de/docs/comparison/) bleibt aktiv.
