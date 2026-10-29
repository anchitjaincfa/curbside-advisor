import { Pool } from 'pg';
let pool: Pool | undefined;

export function getPool(): Pool {
  if (!pool) {
    if (!process.env.DATABASE_URL) throw new Error('Database is not configured');
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 2,
      idleTimeoutMillis: 10000,
      connectionTimeoutMillis: 15000,
      allowExitOnIdle: true,
    });
    pool.on('error', () => console.error('database_connection_error'));
  }
  return pool;
}

export async function closePool(): Promise<void> {
  if (pool) { const previous = pool; pool = undefined; await previous.end(); }
}
