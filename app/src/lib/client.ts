import { verifyMutation, type Expectation, type Payload, type User } from './types.ts';

export class ApiError extends Error {
  code: string; status: number; confirmed?: unknown;
  constructor(message: string, code = 'NETWORK', status = 0) { super(message); this.code = code; this.status = status; }
}
/** True when the server may or may not have saved the write (timeout, network, 5xx, unreadable reply). */
export const isUncertain = (e: ApiError | null | undefined) => !!e && (!e.status || e.status >= 500 || ['UNVERIFIED_RESPONSE', 'TIMEOUT', 'NETWORK'].includes(e.code));
export type Storage = { get(key: string): Promise<string | null>; set(key: string, value: string): Promise<void>; remove(key: string): Promise<void> };
/** Server-issued session descriptor: an opaque id (not a secret) that requests echo so they can never run under another account. */
export type Session = { id: string; transport: 'cookie' | 'bearer'; expiresAt: string };
/**
 * Who this device is signed in as. On native the bearer secret (`token`) is
 * held in SecureStore. On the web there is no secret here: the session lives
 * in an HttpOnly cookie the page cannot read, and nothing is persisted.
 */
export type Identity = { user: User; session: Session; token?: string };
export type Transport = 'cookie' | 'bearer';
export type PendingStatus = 'ready' | 'sending' | 'unknown' | 'conflict' | 'rejected' | 'key-conflict';
/**
 * A write whose command identity is secured on the device before it is sent.
 * `unknown` means it may or may not have committed: it is never resent
 * automatically, and an explicit retry reuses the exact original payload.
 */
export type Pending = { id: string; actorId: string; path: string; method: 'POST' | 'PUT'; payload: Payload; expected: Expectation; label: string; createdAt: string; status: PendingStatus; wasUncertain: boolean; error?: string; context?: Payload };
export type Context = { generation: number; actorId: string | null };
const STATUSES: PendingStatus[] = ['ready', 'sending', 'unknown', 'conflict', 'rejected', 'key-conflict'];
const deepFreeze = <T,>(v: T): T => { if (v && typeof v === 'object') { Object.values(v).forEach(deepFreeze); Object.freeze(v); } return v; };

export class MarketplaceClient {
  baseUrl: string; storage: Storage; identity: Identity | null = null; generation = 0;
  pending: Pending[] = []; recoveryReady = false; recoveryError: ApiError | null = null;
  timeoutMs: number; transport: Transport;
  /** Called when the server refused a request because the ambient session no longer matches the account it was prepared under. */
  onMismatch: (() => void) | null = null;
  private listeners = new Set<() => void>();
  private queue: Promise<void> = Promise.resolve();
  private uuid: () => string;
  constructor(baseUrl: string, storage: Storage, uuid: () => string, timeoutMs = 20000, transport: Transport = 'bearer') {
    this.baseUrl = baseUrl.replace(/\/$/, ''); this.storage = storage; this.uuid = uuid; this.timeoutMs = timeoutMs; this.transport = transport;
  }
  subscribe(fn: () => void) { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }
  emit() { this.listeners.forEach(fn => fn()); }
  setIdentity(identity: Identity | null) { this.generation++; this.identity = identity; this.emit(); }
  context(): Context { return { generation: this.generation, actorId: this.identity?.user.id ?? null }; }
  current(c: Context) { return c.generation === this.generation && c.actorId === (this.identity?.user.id ?? null); }
  /** Pending actions belonging to the signed-in account only; never another actor's recovery state. */
  mine() { const me = this.identity?.user.id; return me ? this.pending.filter(p => p.actorId === me) : []; }

  async initialize() {
    this.recoveryReady = false;
    try {
      const stored = await this.storage.get('pending');
      const values = stored ? JSON.parse(stored) : [];
      const valid = Array.isArray(values) && values.every((v: Pending) => v && typeof v.id === 'string' && typeof v.actorId === 'string' && v.path?.startsWith('/v1/') &&
        ['POST', 'PUT'].includes(v.method) && v.payload?.commandId === v.id && typeof v.expected?.key === 'string' && STATUSES.includes(v.status));
      if (!valid) throw new Error('invalid');
      // Anything that was mid-flight when the app stopped has an unknown outcome.
      this.pending = (values as Pending[]).map(v => ({ ...v, payload: deepFreeze(v.payload), expected: deepFreeze(v.expected),
        status: v.status === 'ready' || v.status === 'sending' ? 'unknown' : v.status, wasUncertain: v.wasUncertain || v.status === 'ready' || v.status === 'sending' }));
      this.recoveryReady = true; this.recoveryError = null;
    } catch {
      this.recoveryError = new ApiError('Saved action records on this device could not be read. Nothing will be sent until this is resolved.', 'STORAGE_ERROR');
      throw this.recoveryError;
    } finally { this.emit(); }
  }
  private requireRecovery() { if (!this.recoveryReady) throw this.recoveryError || new ApiError('Device recovery must finish before saving.', 'STORAGE_ERROR'); }
  private persist() {
    const snapshot = JSON.stringify(this.pending);
    const next = this.queue.catch(() => {}).then(() => this.storage.set('pending', snapshot));
    this.queue = next; return next;
  }

  /**
   * One HTTP call. Every request declares its transport; a bearer identity adds
   * Authorization, a cookie identity relies on the browser's credentialed fetch.
   * Whenever an identity is known, the request also names the session and
   * account it was prepared under (X-Paid-Session / X-Paid-Actor); the server
   * refuses it before doing anything if the ambient session is now another
   * account's. `bootstrap` is the one read that establishes identity and so
   * carries no binding.
   */
  async request<T>(path: string, options: { method?: string; body?: unknown; public?: boolean; validate?: (v: unknown) => boolean; identity?: Identity | null; bootstrap?: boolean } = {}): Promise<T> {
    const identity = options.identity === undefined ? this.identity : options.identity;
    if (!options.public && !identity) throw new ApiError('Sign in to continue.', 'AUTH_REQUIRED', 401);
    const write = !!options.method && options.method !== 'GET';
    const headers: Record<string, string> = {
      Accept: 'application/json', 'X-Paid-Transport': this.transport,
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(identity?.token && this.transport === 'bearer' ? { Authorization: `Bearer ${identity.token}` } : {}),
      ...(identity?.session && !options.bootstrap ? { 'X-Paid-Session': identity.session.id, 'X-Paid-Actor': identity.user.id } : {}),
    };
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, this.timeoutMs);
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${path}`, { method: options.method || 'GET', headers, credentials: this.transport === 'cookie' ? 'include' : 'omit',
        ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}), signal: controller.signal });
    } catch {
      clearTimeout(timer);
      throw new ApiError(timedOut ? (write ? 'Paid took too long to answer. Your action may still have gone through.' : 'Paid took too long to answer. Try again.') : 'Can’t reach Paid right now. Check your connection.', timedOut ? 'TIMEOUT' : 'NETWORK');
    }
    let data: any;
    try { data = await response.json(); } catch { throw new ApiError('Paid’s answer could not be read.', 'UNVERIFIED_RESPONSE', response.status); } finally { clearTimeout(timer); }
    if (!response.ok) {
      const error = new ApiError(data?.error?.message || 'This could not be completed.', data?.error?.code || 'SERVER_ERROR', response.status);
      if (error.code === 'SESSION_MISMATCH') this.onMismatch?.();
      throw error;
    }
    if (options.validate && !options.validate(data)) throw new ApiError('Paid returned something unexpected. Reload before continuing.', 'UNVERIFIED_RESPONSE');
    return data as T;
  }

  /** context is local-only (never sent): e.g. which actor's draft this write came from, for reconciliation after recovery. */
  async prepare(path: string, method: 'POST' | 'PUT', payload: Payload, expected: Expectation, label: string, context?: Payload): Promise<Pending> {
    this.requireRecovery();
    const identity = this.identity;
    if (!identity) throw new ApiError('Sign in to continue.', 'AUTH_REQUIRED', 401);
    if (this.mine().some(v => ['ready', 'sending', 'unknown', 'key-conflict'].includes(v.status))) {
      throw new ApiError('An earlier action still needs to be resolved first.', 'PENDING_UNRESOLVED');
    }
    // Settled failures for this actor are replaced by the new intent.
    this.pending = this.pending.filter(v => v.actorId !== identity.user.id || !['conflict', 'rejected'].includes(v.status));
    const id = this.uuid();
    const entry: Pending = { id, actorId: identity.user.id, path, method, payload: deepFreeze({ ...JSON.parse(JSON.stringify(payload)), commandId: id }), expected: deepFreeze({ ...expected }), label, createdAt: new Date().toISOString(), status: 'ready', wasUncertain: false, ...(context ? { context: deepFreeze({ ...context }) } : {}) };
    this.pending.push(entry);
    try { await this.persist(); } catch {
      this.pending = this.pending.filter(v => v !== entry);
      throw new ApiError('This device couldn’t save the action safely, so nothing was sent.', 'STORAGE_ERROR');
    }
    this.emit(); return entry;
  }

  async send(entry: Pending): Promise<any> {
    this.requireRecovery();
    const context = this.context(), identity = this.identity;
    if (!identity || identity.user.id !== entry.actorId) throw new ApiError('Sign in to the account that started this action.', 'AUTH_REQUIRED', 401);
    if (!this.pending.includes(entry)) throw new ApiError('This action is no longer current.', 'STALE_CONTEXT');
    if (entry.status === 'sending') throw new ApiError('This action is already being sent.', 'IN_FLIGHT');
    if (entry.status === 'key-conflict') throw new ApiError('This action conflicts with saved details. Contact Paid support rather than resending.', 'COMMAND_CONFLICT', 409);
    entry.status = 'sending'; entry.error = undefined;
    try { await this.persist(); } catch {
      entry.status = entry.wasUncertain ? 'unknown' : 'ready'; this.emit();
      throw new ApiError('This device couldn’t record the attempt, so nothing was sent.', 'STORAGE_ERROR');
    }
    if (!this.current(context)) { entry.status = entry.wasUncertain ? 'unknown' : 'ready'; this.emit(); throw new ApiError('The account changed before sending. The original action is kept.', 'STALE_CONTEXT'); }
    this.emit();
    try {
      const data = await this.request(entry.path, { method: entry.method, body: entry.payload, identity, validate: v => verifyMutation(v, entry.expected) });
      // Committed on the server: drop the recovery record. A failed local cleanup never undoes the success.
      this.pending = this.pending.filter(v => v !== entry);
      try { await this.persist(); } catch { /* A leftover confirmed entry is retried idempotently and returns the same receipt. */ }
      this.emit();
      // The account changed while this was in flight: the earlier actor's private result must not reach the current view.
      if (!this.current(context)) throw new ApiError('The account changed while this was being sent.', 'STALE_CONTEXT');
      return data;
    } catch (error) {
      if (error instanceof ApiError && error.code === 'STALE_CONTEXT' && !this.pending.includes(entry)) throw error;
      const e = error instanceof ApiError ? error : new ApiError('The outcome couldn’t be confirmed.');
      if (e.code === 'SESSION_MISMATCH') {
        // Refused before any write because the browser's session now belongs to another account:
        // the record stays with its own actor, exactly as prepared, and nothing is shown to the other account.
        entry.status = entry.wasUncertain ? 'unknown' : 'ready'; entry.error = undefined;
        try { await this.persist(); } catch { /* the pre-send record is unchanged */ }
        this.emit();
        throw new ApiError('The signed-in account changed on this device. Nothing was sent; the action is kept for the account that started it.', 'STALE_CONTEXT', 409);
      }
      if (e.code === 'COMMAND_CONFLICT') entry.status = 'key-conflict';
      else if (entry.wasUncertain || !e.status || e.status >= 500 || e.code === 'UNVERIFIED_RESPONSE') { entry.status = 'unknown'; entry.wasUncertain = true; }
      else entry.status = e.status === 409 ? 'conflict' : 'rejected';
      entry.error = e.message;
      try { await this.persist(); } catch { /* The pre-send record still allows the same retry after restart. */ }
      this.emit();
      // Classification stays with the original actor's record; the switched view gets no details.
      if (!this.current(context)) throw new ApiError('The account changed while this was being sent.', 'STALE_CONTEXT');
      throw e;
    }
  }

  async dismiss(entry: Pending) {
    this.requireRecovery();
    if (this.identity?.user.id !== entry.actorId) throw new ApiError('Sign in to the account that started this action.', 'AUTH_REQUIRED', 401);
    if (!['rejected', 'conflict'].includes(entry.status)) throw new ApiError('This outcome is still unknown. Retry it or check the record first.', 'PENDING_UNRESOLVED');
    this.pending = this.pending.filter(v => v !== entry); await this.persist(); this.emit();
  }
  /** After the user has checked the record and confirmed the outcome themselves. */
  async acknowledge(entry: Pending) {
    this.requireRecovery();
    if (this.identity?.user.id !== entry.actorId) throw new ApiError('Sign in to the account that started this action.', 'AUTH_REQUIRED', 401);
    this.pending = this.pending.filter(v => v !== entry); await this.persist(); this.emit();
  }
  async mutate(path: string, method: 'POST' | 'PUT', payload: Payload, expected: Expectation, label: string, context?: Payload) {
    return this.send(await this.prepare(path, method, payload, expected, label, context));
  }
}
