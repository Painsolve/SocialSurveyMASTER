# Deployment Guide — 1 Repo, 2 Branches, 8 Targets

> **App Version:** `v0.1.2.0` · **Last Audited:** `2027-01-02`

One source of truth (edited in AI Studio, synced to GitHub) automatically powers **Test** and **Live**, each split into 4 independent deployments (**8 targets total**):

| Target | `main` branch (`APP_ENV=test`) | `live` branch (`APP_ENV=live`) | Hosting |
| :--- | :--- | :--- | :--- |
| **API** | `api-test.socialsurvey.co.uk` | `api.socialsurvey.co.uk` | Google Cloud Run (`Dockerfile`, `SERVE_STATIC=false`) |
| **Landing UI** | `test.socialsurvey.co.uk` | `socialsurvey.co.uk` | Static CDN (`VITE_APP_TARGET=landing`) |
| **User UI** | `app-test.socialsurvey.co.uk` | `app.socialsurvey.co.uk` | Static CDN (`VITE_APP_TARGET=user`) |
| **Admin UI** | `admin-test.socialsurvey.co.uk` | `administrator.socialsurvey.co.uk` | Static CDN (`VITE_APP_TARGET=admin`) |

Local dev / AI Studio preview continues to run with `VITE_APP_TARGET=all` (default) so User UI and `/admin` work together in one window.

---

## 1. GitHub Branches & Promotion Flow

- **`main` (default)** → **Test**: Every sync/push from here updates all 4 **Test** targets (`test-api`, `test-landing-ui`, `test-user-ui`, `test-admin-ui`).
- **`live`** → **Production**: Protected branch in GitHub (require a Pull Request + passing `verify` CI check before merging).

Workflow:
1. Push changes to **`main`** → CI verifies + deploys all 4 **Test** targets.
2. Verify manually on the Test URLs.
3. Open & merge a PR from **`main` → `live`** → CI verifies + deploys all 4 **Live** targets.

---

## 2. Environment Variables by Target

### API (`test-api` and `live-api` on Cloud Run)
Set `min-instances = 0` and request-based billing in `europe-west1` (Tier 1 region) to maximize the Cloud Run monthly free tier.

| Variable | Test (`test-api`) | Live (`live-api`) |
| :--- | :--- | :--- |
| `APP_ENV` | `test` | `live` |
| `SERVE_STATIC` | `false` | `false` |
| `ALLOW_DEV_SEEDS` | `false` *(treasury prefills only)* | ignored (always off) |
| `JWT_SECRET` | unique `>= 16` char secret | unique `>= 16` char secret |
| `PLATFORM_KEY_MASTER_SECRET` | unique secret | unique secret |
| `IP_HASH_SALT` | unique secret | unique secret |
| `ARENA_SWEEP_SECRET` | unique `>= 16` char secret | unique `>= 16` char secret |
| `MIRROR_SYNC_SECRET` | unique `>= 16` char secret | *leave unset* (disabled in live) |
| `CPX_POSTBACK_SECRET` | sandbox secret | live secret |
| `ADMIN_BOOTSTRAP_PASSCODE` | optional | recommended |
| `APP_URL` | `test-user-ui` origin | `live-user-ui` origin (or comma-separated origins) |
| `ADMIN_APP_URL` | optional | `live-admin-ui` origin |
| `DATABASE_URL` | Test PostgreSQL URL | Live PostgreSQL URL *(required)* |

> **Important:** PostgreSQL is selected automatically whenever `DATABASE_URL` is set (schema in `server/schema.pg.sql` + safe startup migrations). Embedded SQLite (`.data/core_api.db`) is strictly a local/test fallback when `DATABASE_URL` is blank. In `APP_ENV=live`, both `assertProductionSecurityConfig()` (startup) and `getSqliteDb()` (runtime) fail fast if `DATABASE_URL` is missing, so live deployments can never silently fall back to SQLite.
>
> **Schema & Index Ordering Rule:** When adding new columns to existing tables, `server/db.ts` executes `CORE_SCHEMA_SQL` (`CREATE TABLE IF NOT EXISTS`) → `ensureColumn()` safe `ALTER TABLE ADD COLUMN` migrations → `CORE_INDEX_SQL` (`CREATE INDEX IF NOT EXISTS`). Place indexes referencing newly added columns in `CORE_INDEX_SQL` (and at the bottom of `server/schema.pg.sql` after `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`) so legacy databases never crash on startup. All `61` operational tables (`65` total schema tables across SQLite and PostgreSQL, with `51` matching indexes) are synchronized via `MIRROR_TABLE_ORDER` in `server/mirror.ts` (excluding secrets/ephemeral `platform_api_keys`, `platform_external_keys`, `request_nonces`, and `user_sessions`).
>
> **Account Seeding & Security Headers:** Automatic `1000 P` starter balance grants on user registration are disabled across all environments (`local`, `test`, and `live`); `ALLOW_DEV_SEEDS` only governs dev treasury prefills in non-`live` environments. Express (`server.ts`) disables `X-Powered-By` and sends `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Permissions-Policy: camera=(), microphone=(), geolocation=()` on every response.

### Landing UI (`test-landing-ui` and `live-landing-ui`)
Static host building `npm run build` → `dist/` (pure static, **zero API calls** and no `VITE_API_BASE_URL` needed, so it can move between static hosts freely):
- `VITE_APP_TARGET=landing`
- `VITE_APP_URL=<optional app URL, defaults to https://app-test.socialsurvey.co.uk or https://app.socialsurvey.co.uk>`
- `VITE_APP_ENV=<'test' or 'live'; defaults to noindex unless explicitly 'live'>`

### User UI (`test-user-ui` and `live-user-ui`)
Static host (Cloudflare Pages, Firebase Hosting, or Netlify) building `npm run build` → `dist/`:
- `VITE_APP_TARGET=user` *(locks out Admin view & hides Staff Portal link)*
- `VITE_HIDE_ADMIN_LINK=true`
- `VITE_API_BASE_URL=<test-api or live-api HTTPS URL>`
- `VITE_TURNSTILE_SITE_KEY=<optional public Turnstile site key>`
- `VITE_APP_ENV=<'test' or 'live'; defaults to noindex unless explicitly 'live'>`

### Admin UI (`test-admin-ui` and `live-admin-ui`)
Static host building `npm run build` → `dist/`:
- `VITE_APP_TARGET=admin` *(boots straight into `AdminConsole` at `/` with Back/Exit hidden; always `noindex`)*
- `VITE_ADMIN_API_BASE_URL=<test-api or live-api HTTPS URL>`
- `VITE_TURNSTILE_SITE_KEY=<optional public Turnstile site key>`
- `VITE_APP_ENV=<'test' or 'live'>`

> **Search Indexing, Share Embeds & PWA Installability:** Non-live builds, **all** Admin builds, API-only servers (`SERVE_STATIC=false`), and `/v1/*` routes automatically block search engines (`<meta name="robots" content="noindex, nofollow, noarchive" />`, `X-Robots-Tag`, and `robots.txt` `Disallow: /`). Full SEO/AEO (structured data, sitemaps, canonicals) is intentionally deferred until pre-launch and will apply only to live non-admin targets. `vite.config.ts` generates `manifest.json` and PWA meta tags per target (`SocialSurveys` for live user, `SS - Admin` for live admin, `(T)SocialSurveys` for test user, `(T)SS - Admin` for test admin). **Landing** (`VITE_APP_TARGET=landing`) and **API** (`SERVE_STATIC=false`) targets omit manifest/SW/install meta tags and are not installable as PWAs; Landing builds also unregister any previously cached `social-surveys-*` service workers.

*(Remember to add both the User UI and Admin UI origins to each platform's `web_origins` allowlist in Admin Studio so CORS works in `APP_ENV=live`. The shared app version stamp in `src/version.ts` renders next to the environment badge in Admin and in the footer across local/test/live.)*

---

## 3. Scheduled Arena Sweeps on Scale-to-Zero Cloud Run

Because Cloud Run pauses background `setInterval` timers while idle, create one **Cloud Scheduler** HTTP job per API service (e.g. every 2–5 minutes):

- **Method:** `POST`
- **URL:** `https://<your-api-url>/v1/system/arena-sweep`
- **Headers:** `Content-Type: application/json`, `X-Sweep-Secret: <ARENA_SWEEP_SECRET>`
- **Body:** `{}` *(or `{"platformId":"ss"}` to target one platform)*

> **Social Economy Auto-Settlement:** Friend Streaks and Friend Vaults settle idempotently on server startup (`+5s`), every `15` minutes while warm via `server.ts`, on 60s-throttled lazy checks when users fetch `GET /v1/friends/streaks` or `GET /v1/friend-vaults`, and manually via `POST /v1/admin/:platformId/friends/settle` (Leaderboards settle lazily on fetch after window close or manually via `POST /v1/admin/:platformId/leaderboards/settle`; Group Drops evaluate event-driven on clean survey completions).

---

## 4. Local Dev Mirroring Test DB

In your local `.env`:
```env
APP_ENV=local
TEST_DB_MIRROR_URL=https://<test-api-url>
MIRROR_SYNC_SECRET=<same value as test-api>
```

---

## 5. Activating GitHub Actions Auto-Deploy

`.github/workflows/ci-deploy.yml` runs `npm run lint` plus all three split UI builds (`user`, `landing`, `admin`) in `verify` on every push/PR to `main` or `live`. When `DEPLOY_ENABLED=true`, push runs trigger `deploy-api`, `deploy-user-ui`, and `deploy-admin-ui` (connect `landing-ui` directly to your static host or add a matching deploy job if needed).

To turn on the deploy jobs once GCP & your static hosts are created:
1. In GitHub **Settings → Environments**, create **`test`** and **`live`**.
2. In each environment, add:
   - Secret: `GCP_SA_KEY` (service account JSON with Cloud Run deploy permissions)
   - Variable: `CLOUD_RUN_API_SERVICE` (`test-api` / `live-api`)
   - Variable: `GCP_REGION` (`europe-west1`)
   - Variable: `API_BASE_URL` (the Cloud Run URL for that env)
   - Variable: `TURNSTILE_SITE_KEY` (optional)
3. Connect your static host (Cloudflare Pages / Firebase Hosting / Netlify) directly to the same repo for each of the 4 UI projects (`main` branch for Test UIs, `live` branch for Live UIs), or replace the `upload-artifact` step with your host's deploy action.
4. Set repository/environment variable `DEPLOY_ENABLED=true`.
