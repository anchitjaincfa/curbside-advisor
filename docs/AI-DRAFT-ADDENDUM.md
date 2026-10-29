# Optional Claude phrasing — reviewed scope addendum
The original plan deferred external AI because no provider API keys were available. During implementation, official Vercel documentation confirmed project OIDC authentication to AI Gateway without a separate model-provider key. This addendum supersedes the original no-adapter release wording; it does not change the deterministic forecasting engine.

Primary references:
- [Gateway authentication and OIDC](https://vercel.com/docs/ai-gateway/authentication-and-byok)
- [OpenAI-compatible Gateway REST API](https://vercel.com/docs/ai-gateway/sdks-and-apis/openai-chat-completions)
- Live model catalog verified anthropic/claude-haiku-5.5; no unverified model alias.
- Official @vercel/oidc4.0.4 pinned and lockfile generated in GitHub Actions.

Claude supplementary planning review81c5e4a0-b806-4743-9c7a-cfb380a25dea conditionally approved this extension; actual backend review821ce1ac-fb1a-42e7-9603-da0f9e71fff0 approved core backend and required the AI guards below. Subsequent code review and live verification are recorded in the release evidence.

The action is explicit and optional: Draft with AI, in a signed-in production workspace with an immutable saved, eligible, non-sample forecast and no pending edits. It sends server-constructed categorical forecast facts to Claude through Vercel. It sends no owner/contact/email/phone, free-text notes, CRM records, credentials or customer list. No model tools are enabled.
The numeric forecast, costs, prep, eligibility and saved plan remain unchanged. Output is editable plain text. New numerical/quantitative claims, markup, bidi/control formatting, truncated replies and oversized/invalid output are rejected. A standard deterministic brief is returned and labeled as standard on unavailable credits, timeouts, quota or rejected output.

The server uses a fixed HTTPS host/model, request-aware official OIDC helper,20-second deadline,400-token cap,no automatic provider retries. Atomic attempt quotas:5 per account per UTCday,100 globally, with idempotency on request UUID. Failed attempts count. No automatic top-ups, plan upgrades or background invocations.
AI_DRAFT_ENABLED remains off until cloud tests and a real production request verify the integration. Presence of a credential alone is not proof of availability. Public health exposes configuration and last-success metadata, not secret values or internal provider error details.

Generated results are retained server-side for idempotency/account archive; edits to the displayed draft remain in that page until copied/downloaded. Account deletion cascades associated records. No SMS or scheduled delivery is activated by this addendum.
