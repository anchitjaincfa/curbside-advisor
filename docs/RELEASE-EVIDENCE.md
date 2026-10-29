# Release evidence
Production: https://curbside-advisor.vercel.app
Private repository: https://github.com/anchitjaincfa/curbside-advisor
Deployed application commit: c5c119a16106df6b3586f97c2653f73ac8856ba6
Vercel deployment: dpl_D4U5UTwB7fN9nwQXMGksg7UYg9x5, READY.
PR1 merged; the source repository remains private.

## Automated verification
[Cloud verification40823965761](https://github.com/anchitjaincfa/curbside-advisor/actions/runs/40823965761): SUCCESS.
- App TypeScript and NodeNext server checks passed.
- Real disposable PostgreSQL migrations passed.
- All68 domain/auth/tenant/revision/weather/advisor tests passed; no skipped database suite.
- Production build and production dependency audit passed.
- All6 desktop/mobile Playwright checks passed, including axe contrast/accessibility, local-demo API isolation, editing/focus/persistence, JSON transfer, account lifecycle, lost-response reconciliation, revision conflicts and session recovery.

[Production migration40824423827](https://github.com/anchitjaincfa/curbside-advisor/actions/runs/40824423827): SUCCESS (attempt3, after correcting the deployment secret to the actual decrypted direct database URL).
No pre-release production workspace records existed before the initial schema/provenance release.

## Built UI and runtime
Manual Browser verification covered the deployed built UI on desktop and390px, mobile navigation and console errors. No console errors observed. Service-window weather display and small-text contrast were corrected.
Live nested-auth routing was corrected to one explicit Vercel API router; malformed signup now returns handler JSON400 instead of platform404. Claude reviewed this exact fix (session e6bcbedc-e686-41ba-8a92-230353cfdb5d): no critical routing/security bugs.

## Live production smoke
[Production smoke40825094063](https://github.com/anchitjaincfa/curbside-advisor/actions/runs/40825094063):
- Health200, signup200, workspace/snapshot persistence200.
- Weather200 with source nws.
- Advisor did not change workspace or saved forecast.
- Full account archive200 with1 saved forecast and1 draft record.
- Disposable account deletion/cleanup200.
- Optional external AI prose: standard fallback, status unavailable. Therefore the strict AI verification gate failed and remains visible; AI prose is not represented as verified or working. This does not disable the verified deterministic planner or standard briefing.
No automatic model retry, credit purchase, SMS sending, scheduled messages or email recovery is activated.

## Review and execution
Four actual Claude planning debates preceded implementation. Three parallel implementation agents delivered domain, backend and UI code; root integrated, reviewed and deployed. Actual source/diffs were reviewed at milestones; records are in docs/reviews and docs/CLAUDE-PLANNING-DEBATES.md.
M7 smoke-script review f3b1d448-025b-4b50-8117-a852059fa354 required successful before/after reads and nonzero failure on incomplete fixture cleanup; both were implemented.
All project source, dependency installations, browser binaries and builds stayed in GitHub/Vercel cloud infrastructure. No local checkout or project build was created.
