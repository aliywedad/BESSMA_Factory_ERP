# Development

Requirements: Node 22, pnpm 10, a PostgreSQL 17 server (the local `pgadmin-postgres-1` container), Google Chrome for E2E.

## Database

The app uses its own role and databases inside the existing Postgres container:

| Database | Used by |
|---|---|
| `bessma_erp` | dev server |
| `bessma_erp_test` | API integration tests and Playwright E2E (wiped on every run) |

Connection strings live in `.env` (not committed; template in `.env.example`).

## Commands

```bash
pnpm install
pnpm db:migrate        # apply db/migrations/*.sql to the dev database
pnpm db:seed           # dev seed — accounts in actors.md
pnpm db:reset          # drop + migrate the dev database (then db:seed)
pnpm dev               # API on :4100, web on :5180 (proxies /api)
pnpm test              # unit + API integration tests (real Postgres, test DB)
pnpm typecheck
pnpm e2e               # Playwright: own API :4199 + web :5199 on the test DB; screenshots in e2e/screenshots
```

Open http://localhost:5180 and sign in with an account from `actors.md` (every seed account uses `1234`).

On every start the API applies pending migrations, then fills in anything a company is missing that the app can't work without (system ledger accounts, warehouses, lorry locations, driver cash accounts, and default units and expense categories if there are none): `apps/api/src/db/ensure-defaults.ts`. It only adds missing records, so a production database that was not created by the seed still works. Everything else (units, suppliers, expense categories, cash boxes and wallets, factories, lorries) is maintained by admins on the Settings page.

### On a phone

Phone and computer on the same Wi-Fi, `pnpm dev` running, then open `http://<computer-LAN-IP>:5180` on the phone
(find the IP with `ip -4 addr show`; at the time of writing it was `10.205.62.185`).
Only port 5180 needs to be reachable: the API stays on 127.0.0.1 and is reached through Vite's `/api` proxy.
If ufw is active and the phone cannot connect, allow the LAN only:

```bash
sudo ufw allow from 10.205.62.0/24 to any port 5180 proto tcp
```

Plain `http://` on an IP is not a secure context: `crypto.randomUUID`, service workers and install prompts are unavailable there.
The app already falls back for UUIDs (`apps/web/src/lib/uuid.ts`); PWA install (M6) will need HTTPS.

## Rules worth knowing

- Every list endpoint takes `q`, `from`, `to`, `all`, `cursor`, `limit`. Transactional lists default to the last 24 h on the server; `all=1` is needed for everything.
- Every non-GET request needs the `x-bessma: 1` header (CSRF) and posting endpoints need an `Idempotency-Key`.
- Permissions come from custom roles (`custom_role`, `user_custom_role`); `x.manage` implies `x.view`; super admin has all.
- Secret minimums: production 6-digit PIN / 10-char password, development and test 4 (`env.secretPolicy`).
- Search text is normalised the same way in SQL (`norm_search`) and TypeScript (`normSearch`) — change both together.

## Tutorial videos

`pnpm tutorial:record` resets the **test** database and records the four tutorial chapters (Arabic captions) into `tutorial/videos/`, then joins them into `BESSMA-tutorial-full.mp4` with merged `.srt` subtitles. It uses the same ports as the E2E run (4199/5199), so don't run both at once. Needs `ffmpeg` and Chrome. Scripts and captions: `tutorial/scenes/*.spec.ts`; the stage (frame, captions, cursor, recorder): `tutorial/stage.ts`. To re-record one chapter only, run `TUTORIAL_ONLY=04 pnpm tutorial:record`: the earlier chapters replay quickly without recording to rebuild the data. The videos are not committed. The user guide is [TUTORIAL.md](TUTORIAL.md).
