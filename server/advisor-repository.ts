import type { AdvisorDraft, AdvisorErrorClass } from './advisor.js';
import { getPool } from './db.js';

export class AdvisorRequestReuse extends Error {
  constructor() { super('This request ID belongs to a different saved forecast. Use a new request ID.'); }
}
type ClaimResult = { kind: 'claimed' } | { kind: 'cached'; result: AdvisorDraft | null };
function ownerRequired(ownerId: string) { if (!ownerId || ownerId.length > 256) throw new Error('Owner is required'); }

export async function claimAdvisorAttempt(
  ownerId: string, requestId: string, forecastId: string, utcDay: string, quotaFallback: AdvisorDraft,
): Promise<ClaimResult> {
  ownerRequired(ownerId);
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const inserted = await client.query(
      "INSERT INTO curbside_ai_request(owner_id,request_id,forecast_id,utc_day,state) VALUES ($1,$2,$3,$4,'pending') ON CONFLICT DO NOTHING RETURNING request_id",
      [ownerId, requestId, forecastId, utcDay],
    );
    if (!inserted.rows.length) {
      const existing = await client.query<{ forecast_id: string; result: AdvisorDraft | null }>(
        'SELECT forecast_id,result FROM curbside_ai_request WHERE owner_id = $1 AND request_id = $2', [ownerId, requestId],
      );
      if (existing.rows[0]?.forecast_id !== forecastId) throw new AdvisorRequestReuse();
      await client.query('COMMIT');
      return { kind: 'cached', result: existing.rows[0]?.result ?? null };
    }
    // All claims acquire global then owner locks in this order, avoiding quota races/deadlocks.
    await client.query('INSERT INTO curbside_ai_global_daily(utc_day) VALUES ($1) ON CONFLICT DO NOTHING', [utcDay]);
    const global = await client.query<{ attempts: number }>('SELECT attempts FROM curbside_ai_global_daily WHERE utc_day = $1 FOR UPDATE', [utcDay]);
    await client.query('INSERT INTO curbside_ai_owner_daily(owner_id,utc_day) VALUES ($1,$2) ON CONFLICT DO NOTHING', [ownerId, utcDay]);
    const owner = await client.query<{ attempts: number }>('SELECT attempts FROM curbside_ai_owner_daily WHERE owner_id = $1 AND utc_day = $2 FOR UPDATE', [ownerId, utcDay]);
    if (global.rows[0]!.attempts >= 100 || owner.rows[0]!.attempts >= 5) {
      await client.query("UPDATE curbside_ai_request SET state = 'quota', result = $3::jsonb, finished_at = now() WHERE owner_id = $1 AND request_id = $2", [ownerId, requestId, JSON.stringify(quotaFallback)]);
      await client.query('COMMIT');
      return { kind: 'cached', result: quotaFallback };
    }
    // Every claimed provider attempt counts, including timeouts, rejected drafts and billing failures.
    await client.query('UPDATE curbside_ai_global_daily SET attempts = attempts + 1 WHERE utc_day = $1', [utcDay]);
    await client.query('UPDATE curbside_ai_owner_daily SET attempts = attempts + 1 WHERE owner_id = $1 AND utc_day = $2', [ownerId, utcDay]);
    await client.query('COMMIT');
    return { kind: 'claimed' };
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
}

export async function finishAdvisorAttempt(
  ownerId: string, requestId: string, result: AdvisorDraft, errorClass: AdvisorErrorClass | null,
): Promise<void> {
  ownerRequired(ownerId);
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query(
      'UPDATE curbside_ai_request SET state = $3, result = $4::jsonb, finished_at = now() WHERE owner_id = $1 AND request_id = $2',
      [ownerId, requestId, result.status, JSON.stringify(result)],
    );
    if (result.source === 'ai' && result.status === 'success') {
      await client.query('INSERT INTO curbside_ai_status(id,last_success_at,last_error_class) VALUES (1,now(),NULL) ON CONFLICT(id) DO UPDATE SET last_success_at = now(), last_error_class = NULL');
    } else if (errorClass) {
      await client.query('INSERT INTO curbside_ai_status(id,last_error_class) VALUES (1,$1) ON CONFLICT(id) DO UPDATE SET last_error_class = EXCLUDED.last_error_class', [errorClass]);
    }
    await client.query('COMMIT');
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
}

export async function advisorServiceStatus(): Promise<{ lastSuccessAt: string | null; lastErrorClass: AdvisorErrorClass | null }> {
  const { rows } = await getPool().query<{ last_success_at: Date | null; last_error_class: AdvisorErrorClass | null }>('SELECT last_success_at,last_error_class FROM curbside_ai_status WHERE id = 1');
  return { lastSuccessAt: rows[0]?.last_success_at?.toISOString() ?? null, lastErrorClass: rows[0]?.last_error_class ?? null };
}
