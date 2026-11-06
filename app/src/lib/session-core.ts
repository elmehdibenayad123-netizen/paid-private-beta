import { ApiError, type Identity, type MarketplaceClient, type Session } from './client.ts';
import { isUser, type User } from './types.ts';

export type Me = { user: User; session: Session };
export const isSession = (v: any): v is Session => !!v && typeof v.id === 'string' && ['cookie', 'bearer'].includes(v.transport) && typeof v.expiresAt === 'string';
export const isMe = (v: any): v is Me => isUser(v?.user) && isSession(v?.session);
const BEARER = /^[a-f0-9]{64}$/;

/**
 * ok          the current account was (re)established
 * signed-out  the server has no session for this device (or the account is outside the private beta)
 * failed      the read did not complete; nothing about the account is known or changed
 * superseded  a newer bootstrap, sign-in or sign-out happened meanwhile; this result was discarded
 */
export type Outcome = { outcome: 'ok' | 'signed-out' | 'failed' | 'superseded'; message?: string };
export type ClaimView = { serviceId: string; userId: string | null } | null;
export type Deps = {
  transport: 'cookie' | 'bearer';
  /** Native only: the persisted identity record. */
  load(): Promise<string | null>;
  /** Native: persist/remove the identity. Web: never persists (removes the pre-cookie record). */
  save(identity: Identity | null): Promise<void>;
  /** Removes the guest-draft claim only if `shouldDrop` agrees, decided inside the draft store's queue. */
  dropClaimIf(shouldDrop: (claim: ClaimView) => boolean): Promise<boolean>;
};
const denied = (e: unknown) => e instanceof ApiError && (e.status === 401 || e.code === 'INVITE_REQUIRED');
const failure = (e: unknown) => (e instanceof ApiError ? e.message : 'Couldn’t check your session.');

/**
 * Session discovery, refresh and sign-out with the races closed:
 *  - every bootstrap carries a sequence number; an older reply never overrides a newer one
 *    (and sign-in/sign-out still bump the client generation, which also invalidates it);
 *  - sign-out cleanup applies only while the identity that started it is still the current one,
 *    re-checked after every await, and the claim removal itself is decided inside the draft
 *    store's queue (never removing a claim bound to another account);
 *  - identity saves are serialised, so a late save(null) from an older flow cannot overwrite
 *    the record a newer sign-in just wrote;
 *  - a native record saved before session descriptors existed is hydrated from the server
 *    (bearer /me without binding) before it is trusted or discarded.
 */
export class SessionFlows {
  private seq = 0;
  private saves: Promise<void> = Promise.resolve();
  private client: MarketplaceClient;
  private deps: Deps;
  constructor(client: MarketplaceClient, deps: Deps) { this.client = client; this.deps = deps; }

  /** Serialised persistence: calls complete in the order they were made. */
  persist(identity: Identity | null): Promise<void> {
    const next = this.saves.catch(() => {}).then(() => this.deps.save(identity));
    this.saves = next.catch(() => {});
    return next;
  }
  private adopt(identity: Identity) {
    const cur = this.client.identity;
    if (cur?.session?.id !== identity.session.id || cur.user.id !== identity.user.id) this.client.setIdentity(identity);
    else { this.client.identity = identity; this.client.emit(); }
  }
  async clear() { this.client.setIdentity(null); await this.persist(null).catch(() => {}); }

  /** Re-reads who the current session belongs to. */
  async refresh(): Promise<Outcome> {
    const { client } = this;
    const identity = client.identity;
    if (!identity) return { outcome: 'signed-out' };
    const context = client.context();
    try {
      const me = await client.request<Me>('/v1/me', { validate: isMe });
      if (!client.current(context)) return { outcome: 'superseded' };
      const next: Identity = { ...identity, user: me.user, session: me.session };
      client.identity = next; client.emit();
      await this.persist(next).catch(() => {});
      return { outcome: 'ok' };
    } catch (e) {
      if (!client.current(context)) return { outcome: 'superseded' };
      if (denied(e)) { await this.clear(); return { outcome: 'signed-out', message: (e as ApiError).message }; }
      // SESSION_MISMATCH: client.onMismatch re-bootstraps; everything else leaves the account as it was.
      return { outcome: 'failed', message: failure(e) };
    }
  }

  /** Establishes identity for this device. The newest call wins over any older one still in flight. */
  async bootstrap(): Promise<Outcome> {
    const my = ++this.seq, generation = this.client.generation;
    const stale = () => this.seq !== my || this.client.generation !== generation;
    if (this.deps.transport === 'cookie') {
      try {
        const me = await this.client.request<Me>('/v1/me', { public: true, bootstrap: true, identity: null, validate: isMe });
        if (stale()) return { outcome: 'superseded' };
        this.adopt({ user: me.user, session: me.session });
        await this.persist(null).catch(() => {});
        return { outcome: 'ok' };
      } catch (e) {
        if (stale()) return { outcome: 'superseded' };
        if (denied(e)) { if (this.client.identity) await this.clear(); else await this.persist(null).catch(() => {}); return { outcome: 'signed-out' }; }
        return { outcome: 'failed', message: failure(e) };
      }
    }
    let saved: any = null;
    try { const raw = await this.deps.load(); saved = raw ? JSON.parse(raw) : null; } catch { saved = null; }
    if (stale()) return { outcome: 'superseded' };
    if (!saved || typeof saved.token !== 'string' || !BEARER.test(saved.token)) {
      if (saved) await this.persist(null).catch(() => {}); // unreadable record
      return { outcome: 'signed-out' };
    }
    if (isUser(saved.user) && isSession(saved.session)) {
      this.adopt(saved);
      const r = await this.refresh();
      return r.outcome === 'superseded' || stale() ? { outcome: 'superseded' } : r;
    }
    // Pre-descriptor record {token,user}: ask the server what this still-valid token is before deciding.
    try {
      const me = await this.client.request<Me>('/v1/me', { bootstrap: true, identity: { token: saved.token } as Identity, validate: isMe });
      if (stale()) return { outcome: 'superseded' };
      const identity: Identity = { token: saved.token, user: me.user, session: me.session };
      this.adopt(identity);
      await this.persist(identity).catch(() => {});
      return { outcome: 'ok' };
    } catch (e) {
      if (stale()) return { outcome: 'superseded' };
      if (denied(e)) { await this.persist(null).catch(() => {}); return { outcome: 'signed-out' }; }
      return { outcome: 'failed', message: failure(e) }; // kept on disk; tried again at the next start
    }
  }

  /**
   * Ends the session on the server first. Throws (and keeps the session) when that did not happen.
   * Every cleanup step applies only while the identity that started the sign-out is still current;
   * the claim is removed inside the draft store's queue, and only if it is unbound or bound to
   * this account (never a claim another account has since bound).
   */
  async signOut(): Promise<'signed-out' | 'superseded'> {
    const { client } = this;
    const identity = client.identity;
    if (!identity) return 'signed-out';
    const context = client.context();
    try { await client.request('/v1/auth/logout', { method: 'POST', body: {}, identity }); }
    catch (e) {
      if (!client.current(context)) return 'superseded';
      // 401: the session was already gone. 409 (binding refused): the account changed; the mismatch handler re-bootstraps.
      if (!(e instanceof ApiError && e.status === 401)) {
        throw e instanceof ApiError && e.status !== 409 ? new ApiError(`Couldn’t sign out: ${e.message} Your session may still be active on this device.`, e.code, e.status) : e;
      }
    }
    if (!client.current(context)) return 'superseded';
    await this.deps.dropClaimIf(claim => client.current(context) && (!claim || claim.userId === null || claim.userId === identity.user.id));
    if (!client.current(context)) return 'superseded';
    client.setIdentity(null);
    await this.persist(null).catch(() => {});
    return 'signed-out';
  }
}
