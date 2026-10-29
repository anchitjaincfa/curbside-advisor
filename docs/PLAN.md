# Curbside — project plan
Source: IdeaBrowser, 28 October 2026, "AI agent sidekick for food trucks". Build an operator's daily decision workspace: where to park, what to prep, why, and when to change course.

## Product and success measures
Primary persona: independent US food-truck owner with one truck, a rotating menu, limited prep capacity, and uneven historical data. Default illustrative demo: Bay Area taco truck. A real account begins empty and must never inherit demo records. Daily workflow: inspect weather and confirmed events → compare eligible locations by contribution → save a plan → execute checklist and prep quantities → log actual sales, waste, and sell-outs → inspect accuracy. Success: time to daily plan under 3 minutes; explainable recommendation; no recommendations for ineligible sites; no fabricated live data; durable own-account edits; usable mobile layout.

## Complete initial release
1. Authenticated cloud workspace: signup/signin/signout and signed-in password change using Better Auth; PostgreSQL owner isolation; database-backed login rate limiting; recovery explicitly unavailable until email configured; session-secured APIs.
2. Offline-capable local demo with labeled sample records, isolated storage, restore sample action, JSON export/import, no API traffic or PII.
3. Truck onboarding/settings: name/cuisine/city, timezone, USD, service window, capacity, baseline demand, labor rate/hours, fuel, commissary costs, processor basis points and fixed fee, brief preference.
4. Location library: searchable cards and schematic map; name/address/coordinates/type, assumed footfall, fees/travel, covered service, allowed weekdays/hours, permit state/expiry, dated verification, notes. Add/edit/delete with reference protection. Location verification is operator attestation, never legal advice or permit verification.
5. Events: date/time and location associations, attendance and uplift assumptions, confirmation, source URL, notes; no invented event discovery. Past/unconfirmed/out-of-window events do not influence forecast.
6. Partnership CRM: prospect/contacted/confirmed/inactive, venue contact notes, next-action/date, commercial terms; no outbound sending.
7. Deterministic forecast engine: filter constraints first; use own uncensored history when sufficient, otherwise labeled priors; hourly weather over service window; explicit event uplift cap; demand ranges labeled planning scenarios, not statistical confidence; capacity/stock constrained prep; explainable factor decomposition; contribution/profit breakdown and break-even servings; stable tie-breaking and all-ineligible empty state.
8. Daily dashboard: dated morning brief, recommended site, backup, operating hours, prep count, expected revenue/contribution, warnings, why this plan, weather provenance/staleness, saved plan snapshot.
9. Prep/menu/inventory: item price/cost/mix/available portions, bounded allocation, on-hand adjustment, waste estimate; ingredient-level purchasing is future scope.
10. Scenario compare: up to three candidate locations with weather/day/event assumptions, downside/base/upside demand, contribution and eligibility; no silently saving scenario overrides into canonical records.
11. Seven-day planner: local dates and weekdays, service commitments, saved daily plan, conflict detection, date navigation; local-day arithmetic robust across DST.
12. Service logs: date/site/menu or aggregate servings, prepped/sold/comped/wasted, revenue/costs, sold-out flag/time, notes, linked forecast snapshot. Reject negative or inconsistent quantities.
13. Analytics: revenue, contribution, waste, location performance, WAPE/bias on uncensored observations, minimum data thresholds and explicit exclusions, no fabricated accuracy percentages.
14. Data import/export: CSV history template, preview/row validation and rejection report, duplicate detection, formula-safe CSV export, versioned JSON backup/import with complete runtime validation and explicit replacement; retain previous state for undo where practical.
15. Brief and outreach drafts: templated owner briefing from computed facts; editable customer draft with character/segment preview, clipboard/download; sending and automation capability statuses remain disabled without verified providers. No customer phone book or silent sends.
16. Checklist: persisted plan preparation tasks and own additions, per-date completion.
17. Integrations/status: live NWS US weather with fixed-host proxy, timeout, server/client cache, timestamps, explicit missing/stale states; optional AI prose adapter and SMS outbox documented and disabled absent credentials; no LLM-generated numerical claims.
18. Accessibility/responsiveness: keyboard operation, semantic forms/dialogs, visible focus, contrast, aria-live notifications, 375px/desktop; loading/error/empty states, sync and conflict visibility, no silent persistence failure.
19. Settings/privacy/data reset: full backup, account workspace reset with deliberate confirmation; demo state isolated; no passwords in exports; no third-party tracking.

## Architecture
React + TypeScript + Vite UI; shared typed domain/schema/engine; Vercel Node catch-all API; Better Auth using PostgreSQL Pool and exact trusted origin; dedicated Neon Free PostgreSQL resource. API database access through owner-scoped repository; workspace document JSONB versioned with optimistic concurrency revision; saved forecasts immutable input/output snapshots. Client demo repository is local-only; authenticated repository GET/PUT workspace with revision check; signout clears in-memory account data. No cloud secrets in browser bundle. Source via atomic Git Data commits to private GitHub repository; all npm install/build/browser tests in GitHub Actions and Vercel, no local checkout.

## Model and invariants
All monetary values integer cents. Food cost covers every prepped serving once; contribution = revenue − food − processor fees − labor − travel/fuel − venue fees − fixed service costs. Label owner salary/tax/depreciation omissions. Forecast range endpoints ordered; worse rain cannot increase demand for identical location; fees never increase profit; stock/capacity never exceeded; no negative allocations; cold-start labels below minimum historical services. Sold-out is a censored observation and excluded from demand fitting/accuracy unless explicitly modeled. Weather missing is unknown, never sunny by default. Model version and input fingerprint persisted. Relative dates derive from truck IANA timezone.

## API and security
GET /api/health exposes only capability booleans; /api/auth/* handled by Better Auth; GET/PUT /api/workspace requires session and owner-scoped repository; PUT accepts schema-validated document and expected revision, rejects cross-origin requests, returns 409 conflict rather than overwrite. GET /api/weather validates US coordinates, fixed NWS HTTPS origins, follows only validated provider URLs, timeout/size caps, no arbitrary fetch. API errors omit stack/SQL/secrets. Parameterized SQL, payload limits, HttpOnly secure production cookies, CSP and security headers. Test unauthenticated 401, CSRF 403, owner separation, malformed requests, concurrent edits and DB downtime.

## Cloud execution milestones
M0 private repo, shared contracts, CI bootstrap/lockfile, Vercel/Neon isolated provisioning.
M1 domain/schema/engine + money/eligibility/time/stock tests.
M2 account APIs/migrations/auth + owner isolation and concurrency tests.
M3 live weather adapter + provenance/failure tests.
M4 complete responsive UI and data CRUD/import/export.
M5 brief/planner/scenarios/analytics/CRM and persistence wiring.
M6 cloud typecheck/unit/integration/build and Playwright Chromium+mobile+axe; screenshots uploaded as cloud artifacts; dependency audit.
M7 Claude independent release audit; fix blockers; production deploy and live checks; give private repo, plan/reviews and Vercel links.
Claude reviews each milestone's actual diff/test evidence, not just descriptions. Run domain, backend/weather, frontend agents in parallel after planning; root owns integration, CI, documentation, reviews and deployment.

## Release gates and limitations
Do not claim done while core flows fail, an unauthorized row can be read, numbers are inconsistent, weather is mislabeled, data edits silently vanish, cloud checks fail, or Vercel is not ready. External provider absence is an explicit limitation, not a fake integration. SMS delivery, scheduled SMS, payment/billing, POS imports, multi-truck/team RBAC, paid global weather, automated event feeds, account email recovery, push/native apps, ingredient procurement and calibrated ML appear in roadmap with dependencies; no activation until configured and verified.

## Roadmap
Phase 2: provider-backed email verification/reset, optional LLM narrative constrained to forecast JSON, paid global weather, account export/deletion, observability and backup drills.
Phase 3: registered SMS sender, consent/STOP ledger, signed webhooks, unique outbox claims and reconciled delivery, timezone-aware scheduler with documented timing precision; GitHub Actions scheduler optional and never represented as an exact-time SLA.
Phase 4: Square/Toast, verified event feeds, venue discovery, learned per-day/weather factors with out-of-sample evaluation, censored-demand modeling from genuine hourly observations.
Phase 5: multiple trucks/roles, collaborative calendar, purchasing, billing, native/push, route and staffing optimization.

## Final Round 4 resolutions — binding release requirements
- Account export/deletion are initial-release features; deletion cascades. Signed-in password change revokes other sessions. Signup explicitly discloses email recovery unavailable.
- Only production exact APP_ORIGIN supports account APIs. Previews are demo-only and receive no database/auth secrets.
- Better Auth sees the raw stream before JSON handling; pg Pool max=2.
- History baseline requires 8 comparable uncensored prior-date services; comps are not demand, still incur food cost. Report observed-sales error separately and count sellouts/comped exclusions. Ranges explicitly uncalibrated.
- Each forecast input snapshot includes as-of hourly weather, generated/fetched timestamps and source. Prep buffer scenario is user-controlled, bounded by menu stock/capacity, with underage/overage tradeoff explained.
- 409 blocks autosave until reload-server; user can download local pending backup. No account localStorage cache; download before replacement import; undo/revert revision maintained server-side.
- No active LLM adapter, SMS delivery, or cron in this release. The advisor is deterministic, labeled. Activation roadmap uses 30–60 minute scheduler precision only after provider configuration.
- Proxy only requests HTTPS api.weather.gov; reject redirects/foreign origins. Workspace never falls back to sample weather.
- Server rejects rewrites of existing saved forecast IDs, including nested forecast values; removal/import replacement has explicit reset/backup semantics. Store a previous workspace revision before each successful replacement.
- JSON import runtime-validates the entire workspace, referential consistency, dates, cents and bounded record counts. Invalid input never mutates state.
