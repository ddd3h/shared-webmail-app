import { expect, request } from '@playwright/test';
import { AUTH, BASE_URL, PASSWORD, ROLES, USERS } from './constants';

/**
 * Log the saved test users in again (the files in e2e/.auth that most specs open their pages with).
 * A spec that ends the sessions of those people on purpose (a lock, "log out everywhere", a password change) calls this when it is done:
 * the server now checks that a session is still alive on every request, so a saved login that was ended is a login that is gone.
 */
export async function refreshSavedLogins() {
  for (const role of ROLES) {
    // an empty jar on purpose: a new context otherwise inherits the storageState of the describe block it runs in, and that person's session would be saved under this name
    const ctx = await request.newContext({ baseURL: BASE_URL, storageState: { cookies: [], origins: [] } });
    // The server remembers its security rules for a moment (SECURITY_CACHE_TTL_MS). Right after a spec has switched "password + 2FA" off again,
    // a login is still answered with 200 and "set up the second step", without a session. So: ask again until there is one.
    await expect.poll(async () => {
      await ctx.post('/api/auth/login', { data: { email: USERS[role].email, password: PASSWORD } });
      return (await ctx.storageState()).cookies.some(c => c.name === 'sid');
    }, { message: `${role} can log in again`, intervals: [100, 200, 300], timeout: 10_000 }).toBe(true);
    await ctx.storageState({ path: AUTH[role] });
    await ctx.dispose();
  }
}
