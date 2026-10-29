import { betterAuth } from 'better-auth';
import { createAuthMiddleware } from 'better-auth/api';
import { appOrigin } from './config.js';
import { getPool } from './db.js';

export function createAuth(validateSchema = true, migrationOnly = false) {
  const origin = migrationOnly ? 'https://migration.invalid' : appOrigin();
  const secret = migrationOnly ? 'migration-only-dummy-secret-never-used-for-user-sessions' : process.env.BETTER_AUTH_SECRET;
  if (!origin || !secret) throw new Error('Authentication is not configured');
  return betterAuth({
    appName: 'Curbside',
    baseURL: origin,
    basePath: '/api/auth',
    secret,
    database: getPool(),
    trustedOrigins: [origin],
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      requireEmailVerification: false,
      autoSignIn: true,
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
      freshAge: 60 * 60 * 24,
      cookieCache: { enabled: false },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === '/change-password') return {
          context: { ...ctx, body: { ...ctx.body, revokeOtherSessions: true } },
        };
      }),
    },
    user: { deleteUser: { enabled: true } },
    rateLimit: {
      enabled: true,
      storage: 'database',
      window: 60,
      max: 100,
      customRules: {
        '/sign-in/email': { window: 900, max: 8 },
        '/sign-up/email': { window: 900, max: 5 },
        '/change-password': { window: 900, max: 5 },
      },
    },
    advanced: {
      useSecureCookies: origin.startsWith('https://'),
      ipAddress: {
        ipAddressHeaders: [process.env.VERCEL === '1' ? 'x-vercel-forwarded-for' : 'x-real-ip'],
      },
      database: { validateSchema },
      defaultCookieAttributes: { httpOnly: true, sameSite: 'lax', path: '/' },
    },
    logger: { disabled: process.env.NODE_ENV === 'test' },
  });
}
let instance: ReturnType<typeof createAuth> | undefined;
export function getAuth() { return instance ??= createAuth(); }
export function resetAuthForTests() { instance = undefined; }
