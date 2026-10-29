# Claude M2/M3 backend/weather review
Actual backend/auth/repository/migration/weather and tests reviewed by Claude CLI session1f4db89d-9625-43ca-a607-4d1972e00516.
Corrected: canonical NWS coordinates; fixed-host/time/size caps; canceled error response bodies; mandatory password-confirmed account deletion and durable attempt limit; bounded raw auth stream with production NODEJS_HELPERS=0; registry cap2000 and JSONB normalization; accurate RetryAfter/reset/restore limits; serialized/versioned migrations; stronger tenant and snapshot tests.
No authentication, secret, or database on preview. Existing snapshots remain immutable even after removal from active plans. Additional optional AI adapter reviewed separately; no SMS/cron.
Cloud initial lane40820571621:39/40passed; followup40820910906:49/51passed. Remaining failures were invalid test fixtures with orphan forecast references; fixes pending final suite.
