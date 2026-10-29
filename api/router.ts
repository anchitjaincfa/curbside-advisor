import type { IncomingMessage, ServerResponse } from 'node:http';
import { handler } from '../server/handler.js';

export default async function router(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url || '/', 'http://internal.invalid');
  const path = url.searchParams.get('__path');
  if (path !== null) {
    if (!/^[a-zA-Z0-9_/-]*$/.test(path) || path.includes('//')) {
      res.statusCode = 400; res.setHeader('Content-Type','application/json'); res.end(JSON.stringify({error:'Invalid API path.'})); return;
    }
    url.searchParams.delete('__path');
    req.url = '/api/' + path + (url.search ? url.search : '');
  }
  await handler(req, res);
}
