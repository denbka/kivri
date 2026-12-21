---
title: Unternehmensanmeldung
description: Ordnen Sie OpenID-Connect-Gruppen den Rollen der Console zu.
---

1. Stellen Sie die Console über HTTPS bereit. Leiten Sie `/api/*` ohne `/api` weiter. Registrieren Sie `https://admin.example.org/api/auth/oidc/callback` mit Ihrer Domain.
2. Aktivieren Sie Authorization Code Flow, S256 PKCE, Client Secret Basic, RS256 und MFA. Übergeben Sie `groups` als Zeichenkettenliste im ID-Token für `openid`.
3. Setzen Sie alle fünf Werte in der geschützten Konfiguration und starten Sie die API neu. Lassen Sie alle leer, um SSO zu deaktivieren.

```dotenv
OIDC_ISSUER=https://id.example.org/realms/mobile
OIDC_CLIENT_ID=now-console
OIDC_CLIENT_SECRET=REPLACE_IN_SECRET_STORE
OIDC_ADMIN_ORIGIN=https://admin.example.org
OIDC_GROUP_ROLES='{"mobile-ops":"operator","reviewers":"approver","support":"viewer"}'
```

Jeder Person muss eindeutig eine [Rolle mit Geltungsbereich](/de/docs/access/) zugeordnet sein. Gruppenänderungen greifen bei der nächsten Anmeldung oder nach Sitzungsende, spätestens nach 15 Minuten. Halten Sie Callback-Parameter aus allen Protokollen heraus. Die CLI nutzt weiterhin Zugriffsschlüssel.
