import { migrate } from '../server/migrate.js';
import { closePool } from '../server/db.js';

try {
  await migrate();
  console.log('Curbside authentication and workspace migrations completed.');
} catch {
  console.error('Migration failed. Review restricted cloud logs and database configuration.');
  process.exitCode = 1;
} finally { await closePool(); }
