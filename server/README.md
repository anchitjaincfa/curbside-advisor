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

## Optional AI draft (supplemental reviewed scope)
- POST /api/advisor accepts only a current saved forecast ID and a UUID requestId, with session and exact Origin. It loads the owner's immutable registry snapshot and has no client-supplied prompt field.
- Default-off AI_DRAFT_ENABLED=true plus VERCEL_ENV=production and per-request AI_GATEWAY_API_KEY or VERCEL_OIDC_TOKEN enable a guarded attempt. Preview/local/sample/ineligible forecasts make zero provider calls. Model is pinned anthropic/claude-haiku-5.5; the endpoint is fixed HTTPS ai-gateway.vercel.sh/v1/chat/completions.
- Native fetch uses redirect:error, a20-second timeout, max_tokens400, bounded response bytes and no retries. Provider receives only allowlisted categorical facts (location type/cover, eligibility, weather/rain-risk category, demand basis, contribution sign and stock constraint); no names, IDs, address, owner, contacts, email, phone, notes, CRM or numeric amounts.
- Output is a plain editable draft. Digits/Unicode numeric characters, spelled number words, currency/percent amounts, markup, links and malformed/long replies are rejected. The deterministic briefing is the fallback; forecasts and workspace never mutate.
- PostgreSQL transactions claim idempotency once per owner/request UUID and atomically cap attempts at5/account/UTCday and100/global/UTCday. Failed or invalid provider calls count. Pending duplicates do not send; completed duplicates return their cached result.
- Health reports aiDraft configured/lastSuccessAt/lastErrorClass metadata; capabilities.ai is true only while configured and a successful stored reply exists without a later provider failure. No API key/token, provider response body or PII is logged. No paid-plan/topup setup is performed.
- Migration002 adds owner-cascaded request/owner-quota records and anonymous daily global usage/status. Account deletion retains only anonymous aggregate global counts.

## Final AI review hardening
- @vercel/oidc4.0.4 resolves the credential from current request context/token file each real attempt. Token-resolution failure fails closed; a separately supplied fake environment is accepted only in NODE_ENV=test.
- AI finish_reason must be stop. Output blocks plural/inflected number words, monetary slang, noon/midnight, Markdown punctuation, backslash and Unicode formatting/bidi controls. Money words use word boundaries so ordinary recent/decent/central/accent prose remains valid.
- Public health caches restricted AI service status for45seconds per instance and exposes only configured/lastSuccessAt/available, omitting internal billing/auth error classes.
- Auth HTTP paths are explicitly allowlisted, blocking encoded/duplicated recovery/deletion route bypasses while internal password-confirmed library deletion remains enabled.
- Account exports have a durable10-per-15-minute owner limit. Full export includes every retained snapshot/draft and never silently truncates. Very large archives may exceed Vercel's single-response limit; a paginated/object-storage export is a documented future requirement before high-volume archive use.
- Top-level demo provenance is rejected by cloud PUT with an explicit error and cannot consume/replace real account records.
