---
title: Zugriff und Schlüsselrotation
description: Trennen Sie Betrieb, Prüfung und CI. Hinterlegen und wechseln Sie öffentliche Schlüssel.
---

## Persönliche Schlüssel [#personal-keys]

Verwenden Sie den Startschlüssel nur für die Einrichtung. Vergeben Sie eigene Identitäten pro Person und Dienst. Verwahren Sie Zugangsdaten sicher. Die gleichen Rollen sind über die [Unternehmensanmeldung](/de/docs/identity/) verfügbar. Neue über die API erstellte persönliche und CI-Schlüssel gelten standardmäßig 30, höchstens 90 Tage. Rotation verlängert die Frist nicht. Bisher unbefristete Schlüssel erhalten bei Rotation 30 Tage. Prüfen Sie vorhandene Schlüssel und widerrufen Sie ungenutzte. Testen Sie einen zweiten Admin-Zugang, entfernen Sie `ADMIN_ACCESS_KEY`, setzen Sie `DISABLE_BOOTSTRAP_KEY=true` und starten Sie die API neu.

| Rolle | Rechte |
| --- | --- |
| `viewer` | Deployments und Analysen lesen |
| `operator` | Veröffentlichen, Einstellungen und Rollout ändern |
| `approver` | Änderungen anderer prüfen |
| `ci` | Vorschau und Einreichung von Releases und Modulen im erlaubten Bereich. Für Übernahme, Rollback und Änderungen an Einstellungen, Integrationen und Rollout ist ein separater Operator nötig. |
| `admin` | Globale Verwaltung |

```sh
kivri keys create operator --role operator \
  --scope '{"app":"Wallet-iOS","deployments":["Staging","Production"]}'
kivri keys create reviewer --role approver \
  --scope '{"app":"Wallet-iOS","deployments":["Staging","Production"]}'
kivri keys create build --role ci \
  --scope '{"app":"Wallet-iOS","deployments":["Staging","Production"]}'
```

Mit `teams` begrenzen Sie Modulveröffentlichungen oder Eigentümerfreigaben. Die abschließende Prüfung braucht Zugriff auf das gesamte Deployment. `keys rotate` entwertet den alten Schlüssel sofort.

### Audit-Protokoll exportieren [#export-audit-records]

Nutzen Sie eine Identität ohne App-Einschränkung und unabhängigen Speicher. Ein fortgesetzter Export liest ältere Einträge. Entfernen Sie Duplikate anhand der ID.

```sh
kivri audit --limit 500 --export audit.ndjson
kivri audit --export audit.ndjson --resume
kivri audit --after "$PREVIOUS_NEWEST_ID" --export recent.ndjson
```

## Konfigurationssignaturen prüfen [#pin-configuration-responses]

Erzeugen Sie außerhalb der App ein eigenes RSA-Schlüsselpaar mit `kivri keygen --out ~/.config-keys`. Binden Sie die private PEM-Datei unter `CONFIG_SIGNING_KEY_FILE` schreibgeschützt ein oder setzen Sie `CONFIG_SIGNING_KEY_BASE64`. Prüfen Sie den öffentlichen Fingerabdruck unabhängig und übergeben Sie den öffentlichen PEM-Pfad mit `init --config-public-key`.

Verwenden Sie genau einen unverschlüsselten privaten RSA-Schlüssel ab 2048 Bit im PEM-Format PKCS#8 oder PKCS#1. Kodieren Sie die ganze PEM-Datei für die Umgebungsvariable mit Standard-Base64. Ersetzen Sie bei der Rotation die Datei. Mit zwei Schlüsseln in derselben Datei startet der Server nicht. Für `production:check -- --restricted` verwenden Sie eine reguläre Datei des prüfenden Kontos mit Modus 0600 ohne Links. Bei rotierenden symbolischen Links prüfen Sie den Inhalt am Einhängepunkt und den zugehörigen öffentlichen Schlüssel separat.

Standardmäßig gilt `REQUIRE_SIGNED_CONFIG=true`. Jede Anfrage benötigt eine neue Nonce. Signierte Werte gelten fünf Minuten. [Aktualisieren](/de/docs/settings-review/#refresh-on-active-devices) Sie diese rechtzeitig.

## Release-Schlüssel wechseln [#rotate-a-release-key]

Veröffentlichen Sie vor dem Wechsel einen Build mit beiden Schlüsseln. Nutzen Sie `--keep-previous` für den geplanten Übergang. Entfernen Sie den alten Schlüssel erst nach dem Umstieg aus Server und nächstem Build. Bei Kompromittierung wechseln Sie ohne Übergang zu neuem Vertrauensanker und neuer Laufzeit. Der Server kann eingebettete Schlüssel nicht widerrufen.

```sh
kivri app signing Wallet-iOS --public-key next.pem --keep-previous
```

Entfernen Sie den alten Schlüssel erst, wenn die Clients umgestellt sind.

```sh
kivri app signing Wallet-iOS --retire-previous
```

Für Konfigurationen verwenden Sie `init --previous-config-public-key old.pem` zusammen mit dem neuen Hauptschlüssel. Wechseln Sie nach dem Umstieg den Signaturschlüssel und entfernen Sie den alten im nächsten Build.

## Einen Sicherheitsvorfall melden [#security-incident]

Benachrichtigen Sie den Betreiber und pausieren Sie die betroffenen Rollouts. Sichern Sie das Auditprotokoll sowie App-Build, Runtime, Update-Hash, Revision und Schlüssel-ID. Berücksichtigen Sie Geräte ohne Verbindung und Apps im Hintergrund gesondert. Eine Pause ersetzt kein installiertes Bundle. [Prüfen Sie das Zielsystem](/de/docs/operations/#restore-state) vor der Freigabe und berücksichtigen Sie seit der Sicherung widerrufene Zugänge.

Melden Sie Produktprobleme vertraulich nach dem Verfahren in `SECURITY.md` im Paket. Wählen Sie auf der [Sicherheitsseite des Repositorys](https://github.com/madreir/kivri/security) **Report a vulnerability**, sofern verfügbar. Übermitteln Sie keine Zugangsdaten, echten Bundles, Quellkarten, Gerätekennungen oder Produktionsprotokolle.
