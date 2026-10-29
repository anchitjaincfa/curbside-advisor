# Claude M1 domain review
Actual domain/schema/seed/CSV/test source reviewed by Claude CLI, session3f14e07c-ae0e-489f-a12c-cb81b273d32b.
Findings corrected on domain heads573a6ef/7d70a453:
- Grade accuracy only from forecasts saved before service, exclude sample and late weather; disclose exclusion counts.
- CSVv1 atomic rejection on any row error, capped reports, duplicate date/site and forecast links, formula-control protection.
- Actual dates bounded to local today; strict ISO offset-bearing timestamps and validated IANA zones.
- Common model/version/fingerprint consistency; overlapping weather rejected; missing/mismatched sources unknown.
- Rain scenarios retain wide uncertainty and explicit override attribution; zero priors preserved; modeled quantities clamped.
Cloud evidence initial full run40820910906: root/server type checks and migrations passed, domain suite passed; backend fixture failures were separately assigned. Latest suite34tests to be revalidated with final integration.
