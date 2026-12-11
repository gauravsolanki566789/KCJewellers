# Security — KC Jewellers

Production secrets **never** belong in git. Only `.env.example` (placeholders) is tracked.

## If credentials were exposed (screenshot, chat, log)

Rotate in this order:

1. **Database** — change PostgreSQL password; update server `.env` only; `pm2 restart kc-backend --update-env`.
2. **`SESSION_SECRET`** — new random 32+ byte hex; invalidates all sessions (expected).
3. **Razorpay** — regenerate API key/secret in dashboard; update webhooks if needed.
4. **Google** — OAuth client secret, Maps/Analytics keys, Gemini API keys.
5. **Meta / WhatsApp** — app secret and tokens.
6. **SMS (O3 / Twilio)** — API keys.
7. **Replicate / other AI** — API tokens.
8. **Developer API keys** stored in DB — revoke via admin and re-issue.

After rotation, grep the repo (not `.env`) for accidental pastes:

```bash
git grep -i 'password\|secret\|api_key' -- ':!*.example' ':!docs/'
```

## Server hygiene

- SSH: key-based login; disable password auth when possible.
- `.env` permissions: `chmod 600 .env` on the VPS.
- Do not paste `.env` in tickets, README, or screenshots.
- Enable GitHub **secret scanning** and dependabot on the repository.

## Deploy safety

- `master` is production. `./deploy.sh` resets to `origin/master` and runs `node scripts/verify-backend-syntax.js` before building.
- Backend-only changes: deploy skips Next.js build unless `client/` changed (set `KC_FORCE_CLIENT_BUILD=1` when you need a full frontend rebuild).

## Branch hygiene

- Do not merge stale feature branches (e.g. old `cursor/*` branches) into `master` without review.
- Never `git push --force` to `master`.