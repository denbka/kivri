---
title: Корпоративный вход
description: Сопоставьте группы OpenID Connect с ролями Console.
---

1. Настройте HTTPS для Console. Передавайте `/api/*` серверу без `/api`. Зарегистрируйте `https://admin.example.org/api/auth/oidc/callback` со своим доменом.
2. Включите поток authorization code, S256 PKCE, client secret basic, RS256 и MFA. Добавьте массив строк `groups` в ID-токен для `openid`.
3. Задайте пять параметров через защищённую конфигурацию и перезапустите API. Чтобы отключить единый вход, оставьте все пять пустыми.

```dotenv
OIDC_ISSUER=https://id.example.org/realms/mobile
OIDC_CLIENT_ID=now-console
OIDC_CLIENT_SECRET=REPLACE_IN_SECRET_STORE
OIDC_ADMIN_ORIGIN=https://admin.example.org
OIDC_GROUP_ROLES='{"mobile-ops":"operator","reviewers":"approver","support":"viewer"}'
```

Для каждого пользователя нужна однозначная [роль и область доступа](/ru/docs/access/). Изменения групп применяются при следующем входе или по окончании сессии, максимум через 15 минут. Исключите параметры обратного вызова из логов. CLI использует ключи доступа.
