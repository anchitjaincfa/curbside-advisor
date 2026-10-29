import type { IncomingMessage } from 'node:http';

export function appOrigin(): string {
  const raw = process.env.APP_ORIGIN || process.env.BETTER_AUTH_URL || '';
  try {
    const url = new URL(raw);
    if (url.pathname !== '/' || url.search || url.hash || url.username || url.password) return '';
    if (url.protocol !== 'https:' && !(process.env.VERCEL !== '1' && ['127.0.0.1', 'localhost'].includes(url.hostname) && url.protocol === 'http:')) return '';
    return url.origin;
  } catch { return ''; }
}

export function accountEnabled(req?: IncomingMessage): boolean {
  if (process.env.VERCEL_ENV === 'preview') return false;
  const origin = appOrigin();
  if (!origin || !process.env.DATABASE_URL || !process.env.BETTER_AUTH_SECRET || process.env.BETTER_AUTH_SECRET.length < 32) return false;
  if (req && process.env.VERCEL === '1' && req.headers.host !== new URL(origin).host) return false;
  return true;
}

export function sameOrigin(req: IncomingMessage): boolean {
  return typeof req.headers.origin === 'string' && req.headers.origin === appOrigin();
}
