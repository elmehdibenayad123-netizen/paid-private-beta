import type { Identity } from './client.ts';

/**
 * The four session states the app distinguishes:
 *   bootstrap            the device has not yet established whether a session exists
 *   signed-out           no session (public browsing only)
 *   pending-verification a session exists but the email is not confirmed: own account and
 *                        verification controls only; private activity is refused server-side
 *   authenticated        confirmed account
 */
export type SessionStatus = 'bootstrap' | 'signed-out' | 'pending-verification' | 'authenticated';
export function sessionStatus(ready: boolean, identity: Identity | null): SessionStatus {
  if (!ready) return 'bootstrap';
  if (!identity) return 'signed-out';
  return identity.user.emailVerified ? 'authenticated' : 'pending-verification';
}

/** Only same-app paths are accepted as a return destination. */
export const safeNext = (next?: string | null) => (next && /^\/(?!\/)[\w\-/?=&%.]*$/.test(next) ? next : '/');

/** Token shape issued by the service (32 random bytes, base64url). Anything else is not sent anywhere. */
export const TOKEN = /^[A-Za-z0-9_-]{43}$/;
export const readToken = (value: unknown): string | null => (typeof value === 'string' && TOKEN.test(value) ? value : null);

/**
 * A link's token is held in memory for the screen that received it, so the route
 * can be replaced by the same screen without the token in its parameters (and
 * therefore without it in the address bar, history or any referrer). It lives
 * only in this module, for a few minutes, until it is consumed or replaced.
 */
const held = new Map<string, { token: string; at: number }>();
const HOLD_MS = 10 * 60_000;
export function takeToken(screen: string, fromParams: unknown, now = Date.now()): string | null {
  const fresh = readToken(fromParams);
  if (fresh) { held.set(screen, { token: fresh, at: now }); return fresh; }
  const kept = held.get(screen);
  if (!kept || now - kept.at > HOLD_MS) { held.delete(screen); return null; }
  return kept.token;
}
export const releaseToken = (screen: string) => { held.delete(screen); };

/**
 * Whose address a confirmation link just confirmed, relative to the account this
 * device is signed in as. 'other' means the link belonged to another account:
 * that account is now confirmed on the server, but this device stays as it is.
 */
export function confirmationOutcome(result: { accountId: string }, identity: Identity | null): 'own' | 'other' | 'signed-out' {
  if (!identity) return 'signed-out';
  return identity.user.id === result.accountId ? 'own' : 'other';
}

/** Plain-language outcome of consuming a link, from the service's error code. */
export function linkOutcome(code: string | undefined, what: 'confirmation' | 'reset'): { title: string; body: string; retry: 'request-new' | 'try-again' | null } {
  switch (code) {
    case 'TOKEN_EXPIRED': return { title: `This ${what} link has expired`, body: 'Links work for a limited time. Request a new one and use the latest email.', retry: 'request-new' };
    case 'TOKEN_USED': return { title: `This ${what} link was already used`, body: what === 'confirmation' ? 'If you already confirmed your email, just sign in.' : 'If you already changed your password, sign in with the new one. Otherwise request a new link.', retry: 'request-new' };
    case 'TOKEN_SUPERSEDED': return { title: 'A newer link was sent', body: 'Use the link in the latest email, or request a new one.', retry: 'request-new' };
    case 'TOKEN_INVALID': return { title: `This ${what} link isn’t valid`, body: 'It may have been copied incompletely. Request a new one.', retry: 'request-new' };
    case 'RATE_LIMIT': return { title: 'Too many attempts', body: 'Wait a few minutes and try again.', retry: 'try-again' };
    // The request may have reached Paid and used the link before the answer was lost, so the result is unknown.
    case 'NETWORK': case 'TIMEOUT': return { title: 'Couldn’t confirm the result', body: what === 'reset'
      ? 'Your connection dropped before Paid answered. Try again; if it says the link was already used, your password was changed — sign in with the new one. Otherwise request a fresh link.'
      : 'Your connection dropped before Paid answered. Try again; if it says the link was already used, your email is confirmed — just sign in. Otherwise request a fresh link.', retry: 'try-again' };
    default: return { title: 'This didn’t go through', body: 'Try again, or request a new link.', retry: 'try-again' };
  }
}
