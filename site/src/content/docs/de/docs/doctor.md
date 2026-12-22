---
title: CLI-Prüfungen und AWS KMS
description: Prüfen Sie Loader, Laufzeit und öffentliche Schlüssel vor der Signatur.
---

Starten Sie im App-Verzeichnis mit den Pfaden der öffentlichen PEM-Dateien. `--strict` behandelt Warnungen als Fehler. Prüfen Sie eigene Hosts und beim Build eingesetzte Versionswerte manuell.

```sh
kivri doctor
kivri doctor Wallet-iOS Staging -p ios -t 1.0.0 --runtime ios-42 \
  --public-key "$RELEASE_PUBLIC_PEM" --config-public-key "$CONFIG_PUBLIC_PEM" \
  --strict --json
```

## Paket lokal prüfen [#validate-a-package-locally]

Legen Sie `main.jsbundle` oder `index.android.bundle` und Ressourcen in `prepared` ab. Verwenden Sie den [App-Signaturschlüssel](/de/docs/cli/#signing-keys) außerhalb des Projekts. Prüfen Sie `packageHash`, `signingKeyId` und Warnungen. Das temporäre ZIP wird gelöscht.

```sh
kivri push Wallet-iOS 1.0.0 --input ./prepared --offline --json
```

## Rollout vorab prüfen [#preview-a-rollout]

Prüfen Sie die Zielgruppe vor dem Upload mit der [Servervorschau](/de/docs/preview/).

## Mit AWS KMS signieren [#sign-with-aws-kms]

Verwenden Sie AWS CLI v2 mit `kms:GetPublicKey` und `kms:Sign` für einen eigenen RSA-Signaturschlüssel. Registrieren Sie den öffentlichen Schlüssel und hinterlegen Sie ihn in der App. Setzen Sie `KEY_ARN` auf die vollständige Schlüssel-ARN. Entfernen Sie `CODEPUSH_PRIVATE_KEY_PATH` und `-k`.

**`--allow-kms-sign` löst auch im Testlauf eine echte Signatur aus.** Die Option ist mit `--offline` unvereinbar.

```sh
kivri push Wallet-iOS 1.0.0 --input ./prepared --kms-key-id "$KEY_ARN" --dry-run --allow-kms-sign
```

Ersetzen Sie für die Rollback-Datei `v41` durch das vertrauenswürdige Label. Zum Signieren ist ein KMS-Zugriff nötig.

```sh
kivri rollback Wallet-iOS Staging --target v41 --kms-key-id "$KEY_ARN" --out rollback.jwt
```
