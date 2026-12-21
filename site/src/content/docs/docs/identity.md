---
title: Enterprise sign-in
description: Map OpenID Connect groups to console roles.
---

1. Serve Console over HTTPS. Proxy `/api/*` to the server without `/api`. Register `https://admin.example.org/api/auth/oidc/callback` with your host.
2. Enable authorization code flow, S256 PKCE, client secret basic, RS256 and MFA. Include `groups` as a string array in the ID token for `openid`.
3. Supply all five settings from protected configuration and restart the API. Leave all empty to disable SSO.

```dotenv
OIDC_ISSUER=https://id.example.org/realms/mobile
OIDC_CLIENT_ID=now-console
OIDC_CLIENT_SECRET=REPLACE_IN_SECRET_STORE
OIDC_ADMIN_ORIGIN=https://admin.example.org
OIDC_GROUP_ROLES='{"mobile-ops":"operator","reviewers":"approver","support":"viewer"}'
```

Each person must match one unambiguous [role and scope](/docs/access/). Group changes apply on the next login or session expiry, at most 15 minutes. Exclude callback parameters from all logs. The CLI still uses access keys.
