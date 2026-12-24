---
title: Umgebungsvariablen
description: Konfigurieren Sie Server, Auslieferung und Console.
---

Beginnen Sie mit der [Servereinrichtung](/de/docs/server/). Halten Sie Geheimnisse aus dem Repository heraus. Erstellen Sie betroffene Container nach Änderungen neu. In Version 0.3.0 sind strikte Auslieferung, signierte Konfiguration und globale Freigabe standardmäßig aktiv. Node lauscht ohne Docker standardmäßig auf `127.0.0.1`.

- `ADMIN_ACCESS_KEY` — Startschlüssel mit mindestens 32 zufälligen Zeichen. Prüfen Sie einen zweiten Admin-Zugang, bevor Sie die Variable entfernen und `DISABLE_BOOTSTRAP_KEY=true` setzen.
- `PUBLIC_BASE_URL` — HTTPS-Adresse für Downloads der Geräte.
- `STORAGE_ENCRYPTION_KEY` — 32 Byte in Hex oder Base64. Separat sichern.
- `BIND_ADDRESS`, `PORT`, `ADMIN_PORT` — Compose nutzt 127.0.0.1, 3000 und 8080. Bei direktem Node-Betrieb gilt `LISTEN_HOST`.
- `STRICT_DELIVERY` — `true` sperrt die ZIP-Kompatibilität und verlangt verschlüsselten Speicher und HTTPS.
- `REQUIRE_SIGNED_CONFIG` — [Signierte Antworten](/de/docs/access/#pin-configuration-responses) verlangen.
- `REQUIRE_SETTING_REVIEW` — [Freigabe der Einstellungen](/de/docs/settings-review/) verlangen.
- `CI_ACCESS_KEY`, `CI_APP`, `CI_DEPLOYMENTS` — Alle drei setzen oder alle weglassen. Deployments mit Kommas trennen.
- `AUTOMATION_INTERVAL_MS` — Prüfintervall, standardmäßig 60.000 ms.
- `VITE_DOCS_URL` — Dokumentationsadresse beim Erstellen der Console.

[Produktivbetrieb](/de/docs/production/) · [Datenbank und Sicherungen](/de/docs/operations/) · [Alarme](/de/docs/notifications/) · [SSO](/de/docs/identity/)
