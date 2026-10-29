import { isDeepStrictEqual } from 'node:util';
import type { PoolClient } from 'pg';
import type { Workspace, WorkspaceResponse } from '../shared/types.js';
import { seedWorkspace } from '../shared/seed.js';
import { getPool } from './db.js';

export class RevisionConflict extends Error {
  constructor(public current: WorkspaceResponse) { super('Your workspace changed in another session. Download pending changes, then reload the server version.'); }
}
export class SnapshotConflict extends Error {
  constructor() { super('Saved forecast snapshots cannot be changed. Save a new forecast instead.'); }
}
export class NoPreviousRevision extends Error {
  constructor() { super('No previous server revision is available.'); }
}
export class RequestLimit extends Error {
  constructor(public retryAfterSeconds: number) { super('Too many requests. Please try again shortly.'); }
}
export class SnapshotLimit extends Error {
  constructor() { super('This account has reached the 2,000 saved forecast archive limit. Export your data before contacting support.'); }
}
type Row = { document: Workspace; revision: string | number; previous_document: Workspace | null; previous_revision: string | number | null };
function response(row: Row): WorkspaceResponse { return { workspace: row.document, revision: Number(row.revision) }; }
function requireOwner(ownerId: string): void { if (!ownerId || ownerId.length > 256) throw new Error('Owner is required'); }

export async function getWorkspace(ownerId: string): Promise<WorkspaceResponse> {
  requireOwner(ownerId);
  const result = await getPool().query<Row>('SELECT document, revision, previous_document, previous_revision FROM curbside_workspace WHERE owner_id = $1', [ownerId]);
  return result.rows[0] ? response(result.rows[0]) : { workspace: seedWorkspace(false), revision: 0 };
}

async function lockedWorkspace(client: PoolClient, ownerId: string): Promise<Row> {
  await client.query('INSERT INTO curbside_workspace(owner_id, document) VALUES ($1, $2::jsonb) ON CONFLICT DO NOTHING', [ownerId, JSON.stringify(seedWorkspace(false))]);
  const { rows } = await client.query<Row>('SELECT document, revision, previous_document, previous_revision FROM curbside_workspace WHERE owner_id = $1 FOR UPDATE', [ownerId]);
  return rows[0]!;
}

async function registerSnapshots(client: PoolClient, ownerId: string, workspace: Workspace): Promise<void> {
  // The immutable registry survives removal/reset/import of workspace plans. It only vanishes with account deletion.
  const forecasts = new Map<string, Workspace['plans'][number]['forecast']>();
  for (const plan of workspace.plans) {
    // Normalize precisely to the JSON representation PostgreSQL JSONB stores.
    const forecast = JSON.parse(JSON.stringify(plan.forecast)) as typeof plan.forecast;
    const existing = forecasts.get(forecast.id);
    if (existing && !isDeepStrictEqual(existing, forecast)) throw new SnapshotConflict();
    forecasts.set(forecast.id, forecast);
  }
  const count = await client.query<{ count: string }>('SELECT count(*) AS count FROM curbside_forecast_snapshot WHERE owner_id = $1', [ownerId]);
  let archived = Number(count.rows[0]?.count ?? 0);
  for (const [id, forecast] of forecasts) {
    const { rows } = await client.query<{ document: unknown }>('SELECT document FROM curbside_forecast_snapshot WHERE owner_id = $1 AND forecast_id = $2', [ownerId, id]);
    if (rows[0] && !isDeepStrictEqual(rows[0].document, forecast)) throw new SnapshotConflict();
    if (!rows[0]) {
      if (archived >= 2000) throw new SnapshotLimit();
      await client.query('INSERT INTO curbside_forecast_snapshot(owner_id, forecast_id, document) VALUES ($1, $2, $3::jsonb)', [ownerId, id, JSON.stringify(forecast)]);
      archived += 1;
    }
  }
}

export async function saveWorkspace(ownerId: string, workspace: Workspace, revision: number): Promise<WorkspaceResponse> {
  requireOwner(ownerId);
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const current = await lockedWorkspace(client, ownerId);
    if (Number(current.revision) !== revision) throw new RevisionConflict(response(current));
    await registerSnapshots(client, ownerId, workspace);
    const { rows } = await client.query<Row>(
      'UPDATE curbside_workspace SET previous_document = document, previous_revision = revision, document = $2::jsonb, revision = revision + 1, updated_at = now() WHERE owner_id = $1 RETURNING document, revision, previous_document, previous_revision',
      [ownerId, JSON.stringify(workspace)],
    );
    await client.query('COMMIT');
    return response(rows[0]!);
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
}

export async function restoreWorkspace(ownerId: string, revision: number): Promise<WorkspaceResponse> {
  requireOwner(ownerId);
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const current = await lockedWorkspace(client, ownerId);
    if (Number(current.revision) !== revision) throw new RevisionConflict(response(current));
    if (!current.previous_document) throw new NoPreviousRevision();
    const { rows } = await client.query<Row>(
      'UPDATE curbside_workspace SET document = previous_document, previous_document = document, previous_revision = revision, revision = revision + 1, updated_at = now() WHERE owner_id = $1 RETURNING document, revision, previous_document, previous_revision',
      [ownerId],
    );
    await client.query('COMMIT');
    return response(rows[0]!);
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
}

export async function consumeLimit(ownerId: string, bucket: string, max: number, windowSeconds: number): Promise<void> {
  requireOwner(ownerId);
  const windowStart = Math.floor(Date.now() / (windowSeconds * 1000));
  const { rows } = await getPool().query<{ count: number }>(
    'INSERT INTO curbside_request_limit(owner_id,bucket,window_start,count) VALUES ($1,$2,$3,1) ON CONFLICT(owner_id,bucket) DO UPDATE SET count = CASE WHEN curbside_request_limit.window_start = EXCLUDED.window_start THEN LEAST(curbside_request_limit.count + 1, $4) ELSE 1 END, window_start = EXCLUDED.window_start RETURNING count',
    [ownerId, bucket, windowStart, max + 1],
  );
  if ((rows[0]?.count ?? max + 1) > max) throw new RequestLimit(Math.max(1, Math.ceil((windowStart + 1) * windowSeconds - Date.now() / 1000)));
}

export async function getSavedForecast(ownerId: string, forecastId: string): Promise<Workspace['plans'][number]['forecast'] | null> {
  requireOwner(ownerId);
  const { rows } = await getPool().query<{ document: Workspace['plans'][number]['forecast'] }>(
    'SELECT document FROM curbside_forecast_snapshot WHERE owner_id = $1 AND forecast_id = $2',
    [ownerId, forecastId],
  );
  return rows[0]?.document ?? null;
}

export async function exportAccount(ownerId: string) {
  requireOwner(ownerId);
  const current = await getWorkspace(ownerId);
  const archive = await getPool().query<{ forecast_id: string; document: Workspace['plans'][number]['forecast']; created_at: Date }>(
    'SELECT forecast_id,document,created_at FROM curbside_forecast_snapshot WHERE owner_id = $1 ORDER BY created_at,forecast_id', [ownerId],
  );
  const drafts = await getPool().query<{ request_id: string; forecast_id: string; state: string; result: unknown; created_at: Date; finished_at: Date | null }>(
    'SELECT request_id,forecast_id,state,result,created_at,finished_at FROM curbside_ai_request WHERE owner_id = $1 ORDER BY created_at,request_id', [ownerId],
  );
  return {
    exportVersion: 1,
    exportedAt: new Date().toISOString(),
    workspace: current.workspace,
    forecastArchive: archive.rows.map((row) => ({ forecastId: row.forecast_id, forecast: row.document, createdAt: row.created_at.toISOString() })),
    advisorDrafts: drafts.rows.map((row) => ({
      requestId: row.request_id, forecastId: row.forecast_id, state: row.state, result: row.result,
      createdAt: row.created_at.toISOString(), finishedAt: row.finished_at?.toISOString() ?? null,
    })),
  };
}
