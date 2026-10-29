# Claude M2 client data review
Actual code supplied to Claude CLI (model claude-opus-5-5), session e3c90448-3c67-452d-b513-24def1e301b2.
Findings: reload could clear pending edits before failed GET; in-app mode switching needed a pending-change guard; a committed PUT with lost response could create a false conflict; transient saves stalled; cloud could show demo for a frame; reload/reset needed serialization; API error formatting/Headers/Intl compatibility.
Fixes implemented:
- Reload keeps same-account pending document until GET succeeds; failed load is explicit.
- Cloud initialization is blank, layout transition hides demo/other-account documents; no account browser-storage cache.
- Hook exposes hasPendingChanges/loadFailed/retrySave; UI guards signout/mode switch and offers pending backup.
- Lost PUT response is reconciled by re-reading and comparing server document; adopts matching committed revision.
- Bounded backoff for network/5xx/429, distinct expired-session guidance.
- Reload/reset/restore wait for submitted saves, mutation operations are serialized through hook; conflicts stop saving.
- Safe error strings and Headers handling; USD Intl fraction minimum/maximum set consistently.
Pending validation: cloud E2E against actual UI/API and independent final audit.
