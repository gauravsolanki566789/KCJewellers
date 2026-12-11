# KC Jewellers

Enterprise jewellery platform: catalog, SIP, reseller white-label, ERP (stock, billing, RFID, kumudu sync).

## Stack

- **Backend:** Node.js (Express), PostgreSQL, Socket.io — `server.js`
- **Frontend:** Next.js (App Router), Tailwind, Shadcn — `client/`
- **Payments:** Razorpay

## Local development

1. Copy `.env.example` → `.env` (root) and configure `client/.env.local` from `client/.env.example` if present.
2. `npm install` (root) and `cd client && npm install`
3. `npm run migrate`
4. `node server.js` and `cd client && npm run dev`

## Production (VPS)

**On the server, only run `./deploy.sh`** — it `git fetch` + `reset --hard` to `origin/master` (do not `git pull` manually; that leaves local edits and blocks updates).

```bash
cd /var/www/kcjewellers
./deploy.sh
```

If the storefront shows 502 after a build: `bash scripts/vps-fix-frontend-now.sh`

Full guide: **[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)**

Security: **[docs/SECURITY.md](docs/SECURITY.md)** — never commit `.env` or uploads.

## License

Proprietary — Gaurav Softwares