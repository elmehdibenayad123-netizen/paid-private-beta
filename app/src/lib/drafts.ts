import type { Storage } from './client.ts';

// Unsent request drafts are private to one actor (a signed-in user id, or
// "guest") and one service. A guest draft moves to an account only through the
// one sign-in continuation the guest started with "Sign in to send" (a one-off
// claim token bound before the new identity activates). Another account never
// sees it. Drafts are device-local and removed once the request is sent.
//
// Every operation runs through one ordered queue, so with slow asynchronous
// storage a late save can never overwrite a newer one or resurrect a cleared draft.
export type RequestDraft = { title: string; details: string; area: string; preferredWindow: string; step: number; category?: string; mode?: string };
export const EMPTY_DRAFT: RequestDraft = { title: '', details: '', area: '', preferredWindow: '', step: 0 };
type Claim = { serviceId: string; token: string; at: number; userId: string | null };
const CLAIM_TTL_MS = 30 * 60_000;
const key = (owner: string, serviceId: string) => `draft.request.${owner}.${serviceId}`;
const valid = (d: any): d is RequestDraft => !!d && typeof d.title === 'string' && typeof d.details === 'string' && typeof d.area === 'string' && typeof d.preferredWindow === 'string' && Number.isInteger(d.step);

export class DraftStore {
  private storage: Storage;
  private uuid: () => string;
  private queue: Promise<unknown> = Promise.resolve();
  constructor(storage: Storage, uuid: () => string) { this.storage = storage; this.uuid = uuid; }
  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.catch(() => {}).then(work);
    this.queue = next.catch(() => {});
    return next;
  }
  private async read(k: string): Promise<RequestDraft | null> {
    try { const raw = await this.storage.get(k); const d = raw ? JSON.parse(raw) : null; return valid(d) ? d : null; } catch { return null; }
  }
  private async readClaim(): Promise<Claim | null> {
    try { const c = JSON.parse((await this.storage.get('draft.claim')) || 'null'); return c && typeof c.serviceId === 'string' && typeof c.token === 'string' && Number.isFinite(c.at) ? c : null; } catch { return null; }
  }
  private write(k: string, v: unknown) { return this.storage.set(k, JSON.stringify(v)).catch(() => {}); }
  private remove(k: string) { return this.storage.remove(k).catch(() => {}); }

  /** This actor's draft. A signed-in actor first takes a guest draft whose claim was bound to them for this service. */
  load(owner: string, serviceId: string, now = Date.now()): Promise<RequestDraft> {
    return this.serial(async () => {
      if (owner !== 'guest') {
        const claim = await this.readClaim();
        if (claim && claim.userId === owner && claim.serviceId === serviceId && now - claim.at < CLAIM_TTL_MS) {
          const guest = await this.read(key('guest', serviceId));
          await this.remove('draft.claim');
          if (guest) { await this.write(key(owner, serviceId), guest); await this.remove(key('guest', serviceId)); return guest; }
        }
      }
      return (await this.read(key(owner, serviceId))) ?? { ...EMPTY_DRAFT };
    });
  }
  save(owner: string, serviceId: string, draft: RequestDraft) { return this.serial(() => this.write(key(owner, serviceId), draft)); }
  clear(owner: string, serviceId: string) { return this.serial(() => this.remove(key(owner, serviceId))); }
  /**
   * After a request is confirmed (e.g. by retrying an unknown outcome), clear
   * the draft only if it still holds exactly what was sent; newer edits stay.
   */
  reconcileSent(owner: string, serviceId: string, sent: { title: string; details: string; area: string; preferredWindow: string }): Promise<boolean> {
    return this.serial(async () => {
      const d = await this.read(key(owner, serviceId));
      if (!d) return false;
      const same = d.title.trim() === sent.title && d.details.trim() === sent.details && d.preferredWindow.trim() === sent.preferredWindow && (sent.area === '' || d.area === sent.area);
      if (same) await this.remove(key(owner, serviceId));
      return same;
    });
  }
  /** A guest tapped "Sign in to send": returns the one-off token that sign-in continuation must present. */
  markClaim(serviceId: string, now = Date.now()): Promise<string> {
    return this.serial(async () => { const token = this.uuid(); await this.write('draft.claim', { serviceId, token, at: now, userId: null }); return token; });
  }
  /** Called by that sign-in before the identity activates. A wrong, used, stale or missing token drops the claim. */
  bindClaim(token: string | undefined, userId: string, now = Date.now()): Promise<void> {
    return this.serial(async () => {
      const claim = await this.readClaim();
      if (!token || !claim || claim.token !== token || claim.userId || now - claim.at >= CLAIM_TTL_MS) { await this.remove('draft.claim'); return; }
      await this.write('draft.claim', { ...claim, userId });
    });
  }
  /** On sign-out or any other sign-in, no pending guest claim may pass to the next account. */
  dropClaim(): Promise<void> { return this.serial(() => this.remove('draft.claim')); }
  /**
   * Conditional removal, decided inside this store's own queue against the claim as it is at
   * that moment: a sign-out that completes late never removes a claim another account has
   * since bound. Returns whether anything was removed.
   */
  dropClaimIf(shouldDrop: (claim: { serviceId: string; userId: string | null } | null) => boolean): Promise<boolean> {
    return this.serial(async () => {
      const claim = await this.readClaim();
      if (!claim) return false; // nothing to remove
      if (!shouldDrop({ serviceId: claim.serviceId, userId: claim.userId })) return false;
      await this.remove('draft.claim');
      return true;
    });
  }
}
