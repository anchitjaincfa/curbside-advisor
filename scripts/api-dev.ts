import { createServer } from 'node:http';
import { handler } from '../server/handler.js';
import { closePool } from '../server/db.js';

const port = Number(process.env.API_PORT || 4174);
const server = createServer((req, res) => { void handler(req, res); });
server.listen(port, '127.0.0.1', () => console.log('Curbside API listening on 127.0.0.1:' + port));
async function stop() { server.close(); await closePool(); process.exit(0); }
process.on('SIGTERM', () => { void stop(); });
process.on('SIGINT', () => { void stop(); });
