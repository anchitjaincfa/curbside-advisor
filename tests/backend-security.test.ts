import type { IncomingMessage } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { accountEnabled, appOrigin, sameOrigin } from '../server/config.js';
function req(host: string, origin?: string) { return { headers: { host, ...(origin ? { origin } : {}) } } as IncomingMessage; }
afterEach(() => vi.unstubAllEnvs());
describe('deployment isolation and exact origin', () => {
  it('disables accounts on previews even if secrets were accidentally inherited', () => {
    vi.stubEnv('APP_ORIGIN', 'https://curbside-advisor.vercel.app');
    vi.stubEnv('DATABASE_URL', 'postgres://configured');
    vi.stubEnv('BETTER_AUTH_SECRET', 'a'.repeat(40));
    vi.stubEnv('VERCEL_ENV', 'preview');
    expect(accountEnabled(req('preview.vercel.app'))).toBe(false);
  });
  it('requires the exact production Host and Origin without wildcard trust', () => {
    vi.stubEnv('APP_ORIGIN', 'https://curbside-advisor.vercel.app');
    vi.stubEnv('DATABASE_URL', 'postgres://configured');
    vi.stubEnv('BETTER_AUTH_SECRET', 'a'.repeat(40));
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('VERCEL', '1');
    expect(accountEnabled(req('curbside-advisor.vercel.app'))).toBe(true);
    expect(accountEnabled(req('other.vercel.app'))).toBe(false);
    expect(sameOrigin(req('curbside-advisor.vercel.app', 'https://curbside-advisor.vercel.app'))).toBe(true);
    expect(sameOrigin(req('curbside-advisor.vercel.app'))).toBe(false);
    expect(sameOrigin(req('curbside-advisor.vercel.app', 'https://curbside-advisor.vercel.app.evil.example'))).toBe(false);
  });
  it('rejects noncanonical or insecure production origins', () => {
    vi.stubEnv('VERCEL', '1');
    for (const origin of ['http://curbside-advisor.vercel.app', 'https://user:pw@curbside-advisor.vercel.app', 'https://curbside-advisor.vercel.app/path', 'bad']) {
      vi.stubEnv('APP_ORIGIN', origin);
      expect(appOrigin()).toBe('');
    }
  });
});
