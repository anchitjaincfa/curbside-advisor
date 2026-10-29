# Cloud operations
All project source lives in the private GitHub repository. Do not clone, install project dependencies, build, or download browser binaries onto the owner's Mac. Author with Git Data API atomic commits; run npm and browser checks only on hosted Actions runners or Vercel.

## Environments
Production URL: https://curbside-advisor.vercel.app
Vercel project: curbside-advisor, prj_AEYy6jLXdBydpstu27OLR6mjgxwY.
Dedicated Neon resource: curbside-advisor-db, Free plan, US East, separate from all other applications.
Production-only secrets: DATABASE_URL (pooled), BETTER_AUTH_SECRET; exact APP_ORIGIN and BETTER_AUTH_URL. Preview has none, and is demo-only. Never expose DATABASE_URL via a VITE_ variable. GitHub migration receives production-environment secrets without writing .env files.
Demo data is illustrative. Account data starts empty and lives in PostgreSQL. Browser demo has a separate storage namespace. No cloud-account records are written to localStorage.

## Build and release
1. Bootstrap cloud lockfile once or after intentional dependency changes, review resulting lock diff.
2. Use npm ci in hosted CI. Cloud verification runs TypeScript, schema/domain tests, PostgreSQL API/auth tests, production build, production dependency audit, Playwright desktop/mobile and accessibility checks.
3. Run Production migration workflow after backend schema review and checks. Forward-only migrations are idempotent. Verify auth schema and owner-scoped application tables.
4. Create Vercel deployment from exact Git commit via API; preview first with no secrets. Inspect READY state and logs. Production deployment receives production env only. Check health, demo navigation, signup/login, edit persistence, logout, foreign Origin rejection, and account lifecycle.
5. Keep release evidence and Claude milestone reviews in docs/reviews. Link cloud test artifacts; do not copy browser binaries locally.
6. Roll back Vercel to a previously verified deployment if code breaks. Never reverse schema migrations without an explicit reviewed recovery procedure.

## Provider and scheduling status
NWS hourly forecast is the sole active external data integration, US only. It can be unavailable or stale and must remain labeled. No customer messaging, owner SMS delivery, email verification/recovery, billing, POS feed, or scheduled jobs are activated. Optional AI prose is configured but live verification returned standard fallback; do not claim it active. See RELEASE-EVIDENCE.md. Runtime environment pull supplies decrypted connection URLs; metadata env values may be encrypted and are not database URLs.
Before activating messaging: configure a provider and registration, consent/opt-out handling, verified test deliveries, authenticated signed webhooks, idempotent outbox claims, and delivery reconciliation. Scheduled checks have a documented 30–60 minute timing window when using non-SLA hosted schedules.

## Data recovery
Every normal cloud save uses expected revision; 409 pauses saving. Download pending local changes and reload cloud. Server preserves the previous workspace revision and provides restore endpoint. Replacement import requires a downloaded backup and explicit replacement confirmation. Existing forecast snapshots cannot be rewritten under an existing ID.
Full workspace JSON export contains operational records, not passwords/sessions. Account deletion revokes sessions and deletes associated data. Email password recovery is unavailable; signed-in password changes revoke other sessions. Make backups before logging out if email recovery is unavailable and credentials are uncertain.

## Verification limitations
A forecast is a decision aid, not a revenue promise. Range scenarios are uncalibrated. Location eligibility is owner attestation and must be checked against current permits/venue terms. Net contribution omits tax, debt and depreciation unless included in service costs. Forecast accuracy excludes censored sell-outs in its primary metric, reports the exclusion count and separately labels observed-sales error.
