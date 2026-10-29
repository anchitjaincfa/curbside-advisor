import type { IncomingMessage, ServerResponse } from 'node:http';
import { toNodeHandler, fromNodeHeaders } from 'better-auth/node';
import { z, ZodError } from 'zod';
import { validateWorkspace } from '../shared/schema.js';
import { seedWorkspace } from '../shared/seed.js';
import { accountEnabled, sameOrigin } from './config.js';
import { getAuth } from './auth.js';
import { getWorkspace, saveWorkspace, restoreWorkspace, consumeLimit, RevisionConflict, SnapshotConflict, NoPreviousRevision, RequestLimit } from './repository.js';
import { getWeather, validUSCoordinates } from './weather.js';

const MAX_BODY = 2 * 1024 * 1024;
class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
function json(res: ServerResponse, status: number, value: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(value));
}
function securityHeaders(res: ServerResponse) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
}
async function readJson(req: IncomingMessage): Promise<unknown> {
  if (!req.headers['content-type']?.toLowerCase().startsWith('application/json')) throw new HttpError(415, 'Use application/json.');
  if (Number(req.headers['content-length'] || 0) > MAX_BODY) throw new HttpError(413, 'The workspace is too large.');
  const preParsed = (req as IncomingMessage & { body?: unknown }).body;
  if (preParsed !== undefined && (!req.readable || req.readableEnded)) {
    if (Buffer.byteLength(typeof preParsed === 'string' ? preParsed : JSON.stringify(preParsed)) > MAX_BODY) throw new HttpError(413, 'The workspace is too large.');
    try { return typeof preParsed === 'string' ? JSON.parse(preParsed) : preParsed; }
    catch { throw new HttpError(400, 'Invalid JSON.'); }
  }
  const parts: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += part.length;
    if (size > MAX_BODY) throw new HttpError(413, 'The workspace is too large.');
    parts.push(part);
  }
  try { return JSON.parse(Buffer.concat(parts).toString('utf8')); }
  catch { throw new HttpError(400, 'Invalid JSON.'); }
}
async function relay(res: ServerResponse, response: Response) {
  res.statusCode = response.status;
  response.headers.forEach((value, key) => { if (key.toLowerCase() !== 'set-cookie') res.setHeader(key, value); });
  const cookies = response.headers.getSetCookie();
  if (cookies.length) res.setHeader('Set-Cookie', cookies);
  res.end(Buffer.from(await response.arrayBuffer()));
}
const revisionSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const mutationSchema = z.object({
  workspace: z.unknown(),
  revision: revisionSchema,
  replace: z.boolean().optional(),
  confirmation: z.string().optional(),
}).strict();
const recoverySchema = z.object({ revision: revisionSchema }).strict();
const resetSchema = z.object({ revision: revisionSchema, confirmation: z.literal('RESET') }).strict();
const deletionSchema = z.object({ confirmation: z.literal('DELETE'), password: z.string().max(128).optional() }).strict();

export async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  securityHeaders(res);
  const pathname = new URL(req.url || '/', 'http://internal.invalid').pathname.replace(/\/$/, '') || '/';
  const method = req.method || 'GET';
  try {
    if (pathname === '/api/health' && method === 'GET') {
      const enabled = accountEnabled(req);
      json(res, 200, { ok: true, capabilities: { database: enabled, auth: enabled, weather: enabled, sms: false, ai: false }, demoOnly: !enabled });
      return;
    }
    if (!accountEnabled(req)) throw new HttpError(503, 'Cloud accounts are unavailable on this deployment. The local demo remains available.');
    if (method !== 'GET' && method !== 'HEAD' && !sameOrigin(req)) throw new HttpError(403, 'Request origin is not allowed.');
    if (pathname.startsWith('/api/auth/')) {
      if (Number(req.headers['content-length'] || 0) > 16384) throw new HttpError(413, 'Authentication request is too large.');
      const authPath = pathname.slice('/api/auth'.length);
      if (['/request-password-reset', '/forget-password', '/reset-password', '/send-verification-email', '/change-email'].includes(authPath)) {
        throw new HttpError(404, 'Email recovery and verification are not configured.');
      }
      // This is intentionally before our JSON reader: the maintained Node adapter owns the raw stream.
      // Better Call also handles Vercel's pre-parsed req.body when the stream is already consumed.
      if (process.env.VERCEL !== '1') req.headers['x-real-ip'] = req.socket.remoteAddress || '127.0.0.1';
      await toNodeHandler(getAuth())(req, res);
      return;
    }
    const auth = getAuth();
    const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    if (!session?.user?.id) throw new HttpError(401, 'Sign in to access your cloud workspace.');
    const ownerId = session.user.id;
    if (pathname === '/api/workspace' && method === 'GET') {
      json(res, 200, await getWorkspace(ownerId)); return;
    }
    if (pathname === '/api/workspace' && method === 'PUT') {
      await consumeLimit(ownerId, 'workspace-save', 120, 60);
      const body = mutationSchema.parse(await readJson(req));
      if (body.replace && body.confirmation !== 'REPLACE') throw new HttpError(400, 'Download a backup and confirm replacement first.');
      const workspace = validateWorkspace(body.workspace);
      json(res, 200, await saveWorkspace(ownerId, workspace, body.revision)); return;
    }
    if (pathname === '/api/workspace/restore' && method === 'POST') {
      const body = recoverySchema.parse(await readJson(req));
      json(res, 200, await restoreWorkspace(ownerId, body.revision)); return;
    }
    if (pathname === '/api/workspace/reset' && method === 'POST') {
      const body = resetSchema.parse(await readJson(req));
      json(res, 200, await saveWorkspace(ownerId, seedWorkspace(false), body.revision)); return;
    }
    if (pathname === '/api/account/export' && method === 'GET') {
      res.setHeader('Content-Disposition', 'attachment; filename="curbside-workspace.json"');
      json(res, 200, (await getWorkspace(ownerId)).workspace); return;
    }
    if (pathname === '/api/account' && method === 'DELETE') {
      const body = deletionSchema.parse(await readJson(req));
      const response = await auth.api.deleteUser({
        headers: fromNodeHeaders(req.headers),
        body: body.password ? { password: body.password } : {},
        asResponse: true,
      });
      await relay(res, response); return;
    }
    if (pathname === '/api/weather' && method === 'GET') {
      await consumeLimit(ownerId, 'weather', 30, 600);
      const query = new URL(req.url || '/', 'http://internal.invalid').searchParams;
      const lat = Number(query.get('lat')), lon = Number(query.get('lon')), locationId = query.get('locationId') || '';
      if (!query.has('lat') || !query.has('lon') || !validUSCoordinates(lat, lon) || !/^[A-Za-z0-9_-]{1,100}$/.test(locationId)) throw new HttpError(400, 'Provide a location ID and valid US coordinates.');
      const workspace = await getWorkspace(ownerId);
      const location = workspace.workspace.locations.find((item) => item.id === locationId);
      if (!location || Math.abs(location.lat - lat) > 0.0001 || Math.abs(location.lon - lon) > 0.0001) throw new HttpError(404, 'Location not found in your workspace.');
      json(res, 200, await getWeather(locationId, lat, lon)); return;
    }
    throw new HttpError(404, 'Endpoint not found.');
  } catch (error) {
    if (res.headersSent) { res.end(); return; }
    if (error instanceof RevisionConflict) {
      json(res, 409, { error: error.message, code: 'REVISION_CONFLICT', revision: error.current.revision, workspace: error.current.workspace }); return;
    }
    if (error instanceof SnapshotConflict) { json(res, 409, { error: error.message, code: 'SNAPSHOT_IMMUTABLE' }); return; }
    if (error instanceof NoPreviousRevision) { json(res, 404, { error: error.message }); return; }
    if (error instanceof RequestLimit) { res.setHeader('Retry-After', '60'); json(res, 429, { error: error.message }); return; }
    if (error instanceof ZodError) { json(res, 400, { error: 'Invalid workspace data.', issues: error.issues.slice(0, 20).map((issue) => ({ path: issue.path.join('.'), message: issue.message })) }); return; }
    if (error instanceof HttpError) { json(res, error.status, { error: error.message }); return; }
    // Library API errors expose a safe status/body; never leak SQL, connection strings or stacks.
    if (error && typeof error === 'object' && 'statusCode' in error) {
      const statusCode = Number((error as { statusCode: unknown }).statusCode);
      if (statusCode >= 400 && statusCode < 500) { json(res, statusCode, { error: 'Account operation failed. Check your current password and sign in again.' }); return; }
    }
    console.error('api_request_failed');
    json(res, 503, { error: 'The cloud service is temporarily unavailable. Your pending changes have not been saved.' });
  }
}
