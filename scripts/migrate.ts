import { migrate } from '../server/migrate.js';
import { closePool } from '../server/db.js';

try {
  await migrate();
  console.log('Curbside authentication and workspace migrations completed.');
} catch (error) {
  const category = error instanceof Error ? error.name.replace(/[^A-Za-z0-9_]/g, '').slice(0, 50) : 'UnknownError';
  const rawCode = error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
  const code = /^[A-Z0-9_]{1,20}$/.test(rawCode) ? rawCode : 'NO_CODE';
  console.error('Migration failed (' + category + ', ' + code + '). Check the cloud database connection, permissions and migration schema; no credentials were logged.');
  process.exitCode = 1;
} finally { await closePool(); }
