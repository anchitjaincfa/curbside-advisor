# Cloud backend
- Node 24, Better Auth 1.7.14, node-postgres Pool max=2 using DATABASE_URL (Neon pooled runtime URL).
- Runtime requires APP_ORIGIN, BETTER_AUTH_SECRET (>=32 chars), DATABASE_URL. Only the exact production Host serves accounts. VERCEL_ENV=preview always disables them, even if a secret is accidentally inherited.
- Production-only Vercel environment variables. No client database key; no auth secret in VITE variables.
- Migrations: npx tsx scripts/migrate.ts in a main-only cloud job with DATABASE_URL set to the unpooled migration URL. Auth migration uses a fixed migration-only dummy secret and origin; the real auth secret is unnecessary. Programmatic official getMigrations creates library tables, then migrations/001_workspace.sql creates owner-scoped data. Never migrate at request startup.
- Local cloud CI API server: npx tsx scripts/api-dev.ts (4174 default); frontend 4173 proxies /api to4174 and sets APP_ORIGIN=http://127.0.0.1:4173.
- Integration tests only run with TEST_DATABASE_URL or an explicitly local DATABASE_URL. No production tests execute via accidental inherited production DATABASE_URL.
- Better Auth owns password hashing, sessions, signed cookies, raw auth request handling, rate limits and CSRF. A before hook forces session revocation on every password change. Account email is intentionally unverified and recovery is unavailable until a mail provider is configured; UI must disclose this.
- Auth rate limits are stored in the library rateLimit table; they are IP+endpoint abuse records, not account-owned records. Owner-scoped request limits/workspace/forecast registry cascade on account deletion. No customer phone book or sending provider is present.
- API custom mutations reject missing/foreign Origin. Owner identity only comes from the session. All workspace SQL takes ownerId. Normal saves retain the previous revision. The append-only forecast registry prevents rewrites of reused IDs even after removing plans/resetting/importing.
- Health capability flags reflect deployment configuration (not a database reachability probe), and never reveal secrets.
- NWS requests require an authenticated location that belongs to the owner. The proxy only requests HTTPS api.weather.gov, rejects redirects, includes User-Agent, applies 8-second timeout/2MiB response cap, and keeps at most256 coordinate caches. Fresh TTL10min; stale fallback max6h is explicitly labeled and preserves original fetchedAt/issue time. Unsupported/unavailable coverage returns no sample data.
- No cron, AI network adapter or SMS sending exists. Those capability flags are false.

## Reviewed hardening
- Production sets NODEJS_HELPERS=0. Custom JSON is read from the raw stream; auth bodies are capped at16KiB including chunked transfer, then the exact string is passed to the maintained Node adapter's consumed-body fallback.
- Direct /api/auth/delete-user routes are blocked so the custom account endpoint cannot be bypassed. Account deletion always requires the current password and a deliberate DELETE confirmation. A durable five-per-15-minute owner limit protects this server-side library API operation.
- Reset and restore share a durable20-per-15-minute owner limit. Retry-After uses the actual remaining bucket duration.
- The immutable forecast registry is capped at2,000 entries per owner, checked under the workspace transaction lock. JSON-normalized snapshots compare correctly against JSONB; normal PUT cannot bypass the cap.
- Migrations hold one PostgreSQL advisory lock connection across the library migration and wrap own versioned migrations in a transaction after checking the applied marker. Lock waits are bounded30seconds; failures log a safe class/code only.
- NWS /points coordinates omit trailing decimal zeros, while cache coordinates retain four-decimal rounding. Non-OK/oversized provider bodies are canceled.
