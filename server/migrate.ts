import { readFile } from 'node:fs/promises';
import { getMigrations } from 'better-auth/db/migration';
import { createAuth } from './auth.js';
import { getPool } from './db.js';

const MIGRATION_LOCK = 183734113;

export async function migrate(): Promise<void> {
  // A dedicated connection owns the lock for the entire run; the library uses the other pooled connection.
  const client = await getPool().connect();
  let transaction = false;
  try {
    await client.query("SET lock_timeout = '30s'");
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK]);
    const auth = createAuth(false, true);
    const { runMigrations } = await getMigrations(auth.options);
    await runMigrations();
    await client.query('BEGIN');
    transaction = true;
    await client.query('CREATE TABLE IF NOT EXISTS curbside_migration (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())');
    for (const name of ['001_workspace', '002_advisor']) {
      const applied = await client.query('SELECT name FROM curbside_migration WHERE name = $1', [name]);
      if (!applied.rows.length) {
        const sql = await readFile(new URL('../migrations/' + name + '.sql', import.meta.url), 'utf8');
        await client.query(sql);
      }
    }
    await client.query('COMMIT');
    transaction = false;
  } catch (error) {
    if (transaction) await client.query('ROLLBACK');
    throw error;
  } finally {
    try { await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK]); }
    finally { client.release(); }
  }
}
