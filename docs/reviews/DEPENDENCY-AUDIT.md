# Dependency audit remediation
Cloud run40822235568 passed all68 tests, app/server type checks and build; production dependency audit flagged nested @vercel/cli-config0.3.4 pinning zod4.1.11 (GHSA-mrhx-c7xc-m3w5). Root zod4.6.7 was already patched. A minimal same-major scoped npm override pins only @vercel/cli-config's zod to4.6.7. Lockfile regenerated in GitHub Actions; audit and all tests must pass again before release. No forced downgrade or blanket audit suppression.

Primary advisory: https://github.com/advisories/GHSA-mrhx-c7xc-m3w5
