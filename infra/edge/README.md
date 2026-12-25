# Public device listener

Use this standalone Nginx configuration on the same host as the API. Only device POSTs to `/device/resolve` and `/device/events`, and GETs for lowercase SHA-256 chunk paths pass through. Query strings and other routes return 404. Keep admin, OIDC, health and metrics on private listeners.

1. Set `BIND_ADDRESS=127.0.0.1`, `PORT=3000`, `STRICT_DELIVERY=true` and the public HTTPS origin in `PUBLIC_BASE_URL`. Configure release signing, encrypted storage and signed configuration before rollout.
2. Replace both occurrences of `updates.example.com` with the device hostname. Install its TLS chain and protected private key at the paths in `nginx.conf`. Use a dedicated Nginx instance with this file as its main config.
3. Run `nginx -t` before starting or reloading. Check certificate renewal separately. The example listens only on 443.

The listener strips incoming cookies, tokens and session headers. It suppresses upstream cookies and redirects. A redirect from the API returns 502. Keep the final HTTPS URL in the binary and enforce the same policy on all preceding load balancers. Some [React Native transports](https://reactnative.dev/docs/network) can follow a redirect before JavaScript can inspect the response.

The 100 KiB request limit and per-IP limits are starting values. Test shared mobile NATs and chunk bursts before rollout. The example expects direct connections. It disables access and error logs to avoid retaining URLs, cookies or secrets. Monitor aggregate API metrics privately.

Run `sh infra/edge/check.sh` from the checkout with Docker, OpenSSL and curl to exercise the listener against a temporary loopback fixture.
