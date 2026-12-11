# Deployment (VPS)

## Quick deploy

On the server (app root, e.g. `/var/www/kcjewellers`):

```bash
./deploy.sh
```

Optional:

- `KC_FORCE_CLIENT_BUILD=1 ./deploy.sh` — always rebuild Next.js (after UI changes).
- `KC_FORCE_CLIENT_CLEAN=1` — wipe staging `.next` before build.

## Health checks

After deploy:

```bash
curl -sS http://127.0.0.1:4000/health
pm2 status
pm2 logs kc-backend --lines 30
```

Backend should show stable uptime (not a crash loop).

## Environment (server only — not in git)

Key variables (see `.env.example`):

| Variable | Purpose |
|----------|---------|
| `PORT` | Backend listen (e.g. `4000`) |
| `CLIENT_URL` | Public site URL for CORS/cookies |
| `API_PROXY_TARGET` | Next rewrites to `http://127.0.0.1:4000` on same host |
| `NEXT_PUBLIC_API_URL` | Browser should use **same origin** (e.g. `https://kcjewellers.co.in`) |

`client/.env.production` on the server should match your public site origin (not a separate API subdomain unless nginx proxies both).

## Low-memory builds (2 GB VPS)

- Client build uses staging dir `.next-staging` so the live site stays up during compile.
- `NODE_OPTIONS=--max-old-space-size=1536` is set in `deploy.sh`.
- If build is slow, wait several minutes; do not Ctrl+C unless you intend to abort.
- Backend-only deploy: omit `KC_FORCE_CLIENT_BUILD` when only `services/` / `server.js` changed.

## Windows ERP print agent

Install SumatraPDF for silent PDF printing:

```powershell
winget install -e --id SumatraPDF.SumatraPDF
```

See `scripts/erp-print-service/` for the local print agent.

## Nginx / reseller domains

Add `server_name` blocks that proxy to the frontend port (e.g. `3001`). Test with `nginx -t` before reload. Use certbot for TLS.