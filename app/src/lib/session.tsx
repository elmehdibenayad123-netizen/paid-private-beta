import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import * as Crypto from 'expo-crypto';
import { useFocusEffect } from 'expo-router';
import { MarketplaceClient, ApiError, type Context, type Identity } from './client.ts';
import { deviceStorage } from './storage.ts';
import { drafts } from './draft-store.ts';
import { API_URL, TRANSPORT } from './config.ts';
import type { Expectation, Payload, User } from './types.ts';
import { sessionStatus, type SessionStatus } from './auth-state.ts';
import { isMe, SessionFlows, type Me, type Outcome } from './session-core.ts';

export const client = new MarketplaceClient(API_URL, deviceStorage, Crypto.randomUUID, 20000, TRANSPORT);
/** Web identity is never persisted (the HttpOnly cookie is the session); the pre-cookie localStorage copy is removed. */
const LEGACY_WEB_IDENTITY = 'paid-rebuild.identity';
async function saveIdentity(identity: Identity | null) {
  if (TRANSPORT === 'cookie') { try { globalThis.localStorage?.removeItem(LEGACY_WEB_IDENTITY); } catch { /* storage unavailable */ } return; }
  if (identity) await deviceStorage.set('identity', JSON.stringify(identity));
  else await deviceStorage.remove('identity');
}
const flows = new SessionFlows(client, { transport: TRANSPORT, load: () => deviceStorage.get('identity'), save: saveIdentity, dropClaimIf: pred => drafts.dropClaimIf(pred) });
// Other tabs of the same browser learn about sign-in/sign-out at once (they would otherwise find out at their next request).
const channel = TRANSPORT === 'cookie' && typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('paid-rebuild.session') : null;

type SessionValue = {
  user: User | null; status: SessionStatus; ready: boolean; recoveryError: string | null; bootstrapError: string | null; tick: number;
  /** True after the server refused a request because another tab changed the signed-in account; cleared by acknowledgeSwitch or the next sign-in/out. */
  accountSwitched: boolean; acknowledgeSwitch(): void;
  /** beforeActivate runs after the server confirms the account and before the app switches identity. */
  signIn(email: string, password: string, beforeActivate?: (user: User) => Promise<void>): Promise<User>;
  signUp(displayName: string, email: string, password: string, beforeActivate?: (user: User) => Promise<void>): Promise<User>;
  /** Ends the session on the server first; throws (and keeps the session) if that did not happen. */
  signOut(): Promise<void>;
  /** Re-reads the current account; the outcome says whether the read completed. */
  refresh(): Promise<Outcome>;
  bootstrap(): Promise<void>;
  retryRecovery(): Promise<void>;
};
const SessionContext = createContext<SessionValue>(null!);

export function SessionProvider({ children }: React.PropsWithChildren) {
  const [tick, setTick] = useState(0);
  const [ready, setReady] = useState(false);
  const [bootstrapError, setBootstrapError] = useState<string | null>(null);
  const [accountSwitched, setAccountSwitched] = useState(false);
  useEffect(() => client.subscribe(() => setTick(t => t + 1)), []);

  const bootstrap = useCallback(async () => {
    setBootstrapError(null);
    const r = await flows.bootstrap();
    if (r.outcome === 'failed') setBootstrapError(r.message ?? 'Couldn’t check your session.');
  }, []);
  const refresh = useCallback(() => flows.refresh(), []);

  useEffect(() => {
    let active = true;
    client.onMismatch = () => { setAccountSwitched(true); void bootstrap(); };
    const onMessage = () => { void bootstrap(); };
    channel?.addEventListener('message', onMessage);
    (async () => {
      try { await client.initialize(); } catch { /* recoveryError is surfaced; writes stay blocked */ }
      await bootstrap();
      if (active) setReady(true);
    })();
    return () => { active = false; client.onMismatch = null; channel?.removeEventListener('message', onMessage); };
  }, [bootstrap]);

  const establish = async (path: string, body: object, beforeActivate?: (user: User) => Promise<void>) => {
    const result = await client.request<Me & { token?: string }>(path, { method: 'POST', body, public: true, identity: null, validate: v => isMe(v) && (TRANSPORT === 'cookie' ? !('token' in (v as any)) : typeof (v as any).token === 'string') });
    const identity: Identity = { user: result.user, session: result.session, ...(result.token ? { token: result.token } : {}) };
    await beforeActivate?.(result.user);
    await flows.persist(identity); // serialised with every other identity save, so an older flow's late save(null) cannot overwrite it
    client.setIdentity(identity);
    setAccountSwitched(false);
    channel?.postMessage({ type: 'changed' });
    return result.user;
  };
  const value: SessionValue = {
    user: client.identity?.user ?? null, status: sessionStatus(ready, client.identity), ready, recoveryError: client.recoveryError?.message ?? null, bootstrapError, tick, refresh, bootstrap,
    accountSwitched, acknowledgeSwitch: () => setAccountSwitched(false),
    signIn: (email, password, before) => establish('/v1/auth/login', { email, password }, before),
    signUp: (displayName, email, password, before) => establish('/v1/auth/signup', { displayName, email, password }, before),
    async signOut() {
      const result = await flows.signOut();
      if (result === 'signed-out') { setAccountSwitched(false); channel?.postMessage({ type: 'changed' }); }
    },
    async retryRecovery() { try { await client.initialize(); } catch { /* still blocked */ } },
  };
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}
export const useSession = () => useContext(SessionContext);

/**
 * Reads a resource for the current account. Results from an earlier account or
 * path are never shown; a failed refresh keeps the last good data visible
 * (except for access errors) so a failed read is not mistaken for "empty".
 */
export function useResource<T>(path: string | null, validate: (data: any) => boolean, { isPublic = false, keepPrevious = false } = {}) {
  const { user } = useSession();
  type Snap = { key: string; data: T | null; error: ApiError | null };
  const owner = `${client.generation}|${user?.id ?? ''}|`;
  const key = `${owner}${path}`;
  const [snap, setSnap] = useState<Snap | null>(null);
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);
  const validator = useRef(validate);
  useEffect(() => { validator.current = validate; }, [validate]);
  const reload = useCallback(async () => {
    const mine = ++seq.current, context = client.context();
    if (!path || (!isPublic && !client.identity)) { setSnap(null); setLoading(false); return; }
    setLoading(true);
    try {
      const data = await client.request<T>(path, { public: isPublic, validate: v => validator.current(v) });
      if (seq.current === mine && client.current(context)) setSnap({ key, data, error: null });
    } catch (e) {
      if (seq.current !== mine || !client.current(context)) return;
      const err = e instanceof ApiError ? e : new ApiError('This couldn’t be loaded.');
      setSnap(old => ({ key, data: old?.key === key && ![401, 403, 404].includes(err.status) ? old.data : null, error: err }));
    } finally { if (seq.current === mine) setLoading(false); }
  }, [path, isPublic, key]);
  useFocusEffect(useCallback(() => { void reload(); return () => { seq.current++; }; }, [reload]));
  const visible = snap?.key === key ? snap : null;
  // keepPrevious: while a new path loads, keep showing the same account's previous result (e.g. search typing).
  const previous = keepPrevious && !visible && snap?.key.startsWith(owner) ? snap.data : null;
  return { data: visible?.data ?? previous ?? null, error: visible?.error ?? null, loading: loading || (!visible && !!path && (isPublic || !!user)), reload };
}

/** Runs one durable, idempotent write at a time for this view. */
export function useMutation() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [owner, setOwner] = useState<Context | null>(null);
  useSession(); // re-render on identity change so a stale error disappears
  const running = useRef(false);
  const run = async <R,>(path: string, method: 'POST' | 'PUT', payload: Payload, expected: Expectation, label: string, localContext?: Payload): Promise<R | null> => {
    if (running.current) return null;
    const context = client.context();
    running.current = true; setBusy(true); setError(null); setOwner(context);
    try {
      const result = await client.mutate(path, method, payload, expected, label, localContext) as R;
      return client.current(context) ? result : null;
    } catch (e) {
      // After an identity switch, show nothing from the earlier actor's attempt.
      if (client.current(context)) setError(e instanceof ApiError ? e : new ApiError('The outcome couldn’t be confirmed.'));
      return null;
    } finally { running.current = false; setBusy(false); }
  };
  // Hide an error that belonged to an earlier account or session generation.
  const visibleError = owner && client.current(owner) ? error : null;
  return { run, busy, error: visibleError, clear: () => setError(null) };
}
