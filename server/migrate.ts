import { readFile } from 'node:fs/promises';
import { getMigrations } from 'better-auth/db/migration';
import { createAuth } from './auth.js';
import { getPool } from './db.js';

export async function migrate(): Promise<void> {
  const auth = createAuth(false, true);
  const { runMigrations } = await getMigrations(auth.options);
  await runMigrations();
  const sql = await readFile(new URL('../migrations/001_workspace.sql', import.meta.url), 'utf8');
  await getPool().query(sql);
}
