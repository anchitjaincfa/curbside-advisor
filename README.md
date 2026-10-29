# curbside.
A daily planning and operations workspace for independent food trucks, inspired by IdeaBrowser's 28 October 2026 food-truck sidekick idea.

[Open Curbside](https://curbside-advisor.vercel.app) to explore the clearly labeled local demo. Choose Sign in → Create account for a separate, empty cloud workspace.

## What is included
- Parking recommendations with dated, operator-confirmed availability, permit expiry, service hours, fees and travel costs.
- US hourly NWS weather, service-window risk, source timestamps and explicit unavailable/stale states.
- Transparent demand scenarios, cents-based service contribution and break-even estimates, menu stock/capacity limits and prep allocation.
- Daily briefs, seven-day plans, location comparison, hypothetical rain/demand/prep scenarios, immutable saved inputs and deliberate plan replacement/removal.
- Location, menu, event and partnership management; checklists; actual sales/comps/waste with forecast-versus-actual analytics.
- Versioned all-or-nothing CSV imports, JSON backup/restore, conflict recovery, complete account archives and account deletion.
- Optional explicitly invoked Claude phrasing through Vercel AI Gateway. The language model never calculates or changes numerical forecasts.
- Responsive desktop/mobile UI, keyboard navigation, focus-managed forms and accessibility checks.

## Data and decisions
The default demo makes no account or weather API requests until sign-in is explicitly requested. Its records and forecasts are illustrative. Demo provenance is enforced in backups and CSV transfers; sample records cannot replace an owned cloud workspace through the normal import flow.
Cloud workspaces use Better Auth and dedicated Neon PostgreSQL. SQL is scoped to the signed-in account. Revision checks stop conflicting saves; previous revisions and immutable forecast archives support recovery. No account data is cached in browser storage.
The forecast engine uses conservative operator priors until sufficient comparable uncensored history exists. Scenario ranges are uncalibrated, not statistical prediction intervals. Sell-outs, sample data, after-the-fact forecasts and mismatched as-of weather are excluded from primary accuracy reporting. Contribution includes entered costs; tax, depreciation and unentered owner pay are excluded.

## Provider limits
SMS delivery and scheduled messages are not enabled. Briefs can be copied or downloaded. Account email verification and forgotten-password recovery are not configured; signup discloses this and signed-in password change is available. Keep your password and workspace backups safe.
NWS is US-only and may be unavailable. Events and partnership information are entered by the operator. Eligibility is an operator attestation, not permit verification.
**Current AI status:** the live external-prose check returned the standard fallback, so Claude-written output is not reported as verified. Numerical planning and standard briefs are verified live.
AI phrasing requires production configuration and available Vercel Gateway credits, with fixed model/host, strict output validation, idempotency and bounded daily quotas. Generated results are retained in the account archive; edits to the displayed draft are local to that screen. No automatic credit top-ups or background AI calls.

## Cloud development and release
No local checkout, project dependency installation or build was used. Source was authored with atomic GitHub API commits. Node24 installs, type checks, PostgreSQL tests, browser binaries and builds run in GitHub Actions/Vercel.
The Cloud verification workflow runs reproducible npm ci, app and NodeNext server type checks, migrations, domain/API/provider tests, production build, dependency audit and desktop/mobile Playwright/axe checks. Production migrations use a main-only GitHub environment with a direct database secret; previews receive no DB/auth secrets and remain demo-only. The Production smoke workflow verifies deployed accounts, weather, archives and the optional Claude response using disposable accounts; repeating deployed browser checks is optional.

## Project records
- [Detailed plan and roadmap](docs/PLAN.md)
- [Four Claude planning debates](docs/CLAUDE-PLANNING-DEBATES.md)
- [Implementation reviews](docs/reviews/)
- [AI scope addendum](docs/AI-DRAFT-ADDENDUM.md)
- [Operations](docs/OPERATIONS.md) and [privacy](docs/PRIVACY.md)
- [Release evidence](docs/RELEASE-EVIDENCE.md)
