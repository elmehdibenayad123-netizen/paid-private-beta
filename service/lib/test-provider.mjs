import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { canonical, sha, fail } from './validation.mjs';

/**
 * Local, credential-free stand-in for a payment service provider's hosted
 * checkout. Development only: no networking, no card data, no money. It plays
 * the PSP's role at the integration seam a real provider would fill (for
 * example a merchant-OAuth provider creating an AED payment intent in fils,
 * redirecting to hosted checkout and reporting status through signed events):
 *
 *   createIntent()  ← merchant server creates an intent for an exact amount/payee
 *   hosted session  ← the payer opens it (capability secret + their own sign-in here)
 *   events          → HMAC-signed status changes, delivered to the marketplace
 *   retrieve()      → signed current status, for reconciliation after a lost event
 *
 * Minimum amount and channel are this provider's settings, not marketplace rules.
 */
export const TEST_PROVIDER = Object.freeze({
  id: 'test', label: 'Test checkout', method: 'Test card (simulated)', currency: 'AED', minimumFils: 200, testMode: true,
});
export const RANK = Object.freeze({ requires_payment: 0, pending: 1, completed: 2, failed: 2, canceled: 2 });
const SIGNATURE = /^[a-f0-9]{64}$/;

export const signBody = (secret, body) => createHmac('sha256', secret).update(body).digest('hex');
/** Returns the parsed event only when the signature matches; otherwise throws. */
export function verifyEnvelope(secret, envelope) {
  const ok = envelope && typeof envelope.body === 'string' && typeof envelope.signature === 'string' && SIGNATURE.test(envelope.signature) &&
    timingSafeEqual(Buffer.from(signBody(secret, envelope.body), 'hex'), Buffer.from(envelope.signature, 'hex'));
  if (!ok) fail(401, 'BAD_SIGNATURE', 'Provider event signature did not verify.');
  const event = JSON.parse(envelope.body);
  const d = event?.data;
  if (typeof event?.id !== 'string' || event.provider !== TEST_PROVIDER.id || !d || typeof d.ref !== 'string' || !Object.hasOwn(RANK, d.status) ||
      !Number.isSafeInteger(d.amountFils) || typeof d.currency !== 'string' || typeof d.merchantId !== 'string' || typeof d.reference !== 'string') {
    fail(400, 'BAD_EVENT', 'Provider event shape is not recognised.');
  }
  return event;
}

export class TestProvider {
  /**
   * authorizeGuard(intent) → refusal text or null, checked inside the authorise transaction. It stands in for
   * the merchant's standing at the provider (for example a restricted merchant account): a refused
   * authorisation closes the intent unpaid. onClosed(envelope) applies that closure in the same transaction.
   */
  constructor(store, { secret, delayMs = 2500, autoDeliver = true, deliver, authorizeGuard, onClosed }) {
    this.store = store; this.secret = secret; this.delayMs = delayMs; this.autoDeliver = autoDeliver; this.deliver = deliver;
    this.authorizeGuard = authorizeGuard; this.onClosed = onClosed;
    this.outbox = []; this.timers = new Set();
    // A delayed confirmation interrupted by a restart is still delivered.
    const due = store.get("SELECT min(completes_at) AS at FROM test_provider_intents WHERE status='pending'")?.at;
    if (due !== null && due !== undefined) this.schedule(Math.max(0, due - store.clock()));
  }
  stop() { for (const t of this.timers) clearTimeout(t); this.timers.clear(); }
  schedule(ms) {
    if (!this.autoDeliver) return;
    const t = setTimeout(() => { this.timers.delete(t); try { this.settleDue(); } catch (e) { console.error('Test provider:', e?.message); } }, ms);
    t.unref?.(); this.timers.add(t);
  }

  // ── Merchant side (called by the marketplace server) ─────────────────────
  /** Runs inside the caller's transaction. */
  createIntent({ amountFils, currency, merchantId, merchantName, reference, payerId }) {
    if (currency !== TEST_PROVIDER.currency) fail(409, 'PROVIDER_CURRENCY', 'The test provider accepts AED only.');
    if (amountFils < TEST_PROVIDER.minimumFils) fail(409, 'BELOW_PROVIDER_MINIMUM', 'This total is below the test provider’s minimum.');
    const ref = `tp_${randomBytes(12).toString('hex')}`, session = randomBytes(32).toString('hex'), now = this.store.time();
    this.store.run(`INSERT INTO test_provider_intents(ref,session_hash,merchant_id,merchant_name,payer_id,amount_fils,currency,reference,status,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,'requires_payment',?,?)`, ref, sha(session), merchantId, merchantName, payerId, amountFils, currency, reference, now, now);
    return { ref, session, status: 'requires_payment' };
  }
  /** Merchant cancels an unpaid intent (inside the caller's transaction). Returns the signed result, or null if it can no longer be cancelled. */
  cancelIntent(ref) {
    const row = this.store.get('SELECT * FROM test_provider_intents WHERE ref=?', ref);
    if (!row || row.status !== 'requires_payment') return null;
    return this.transition(row, 'canceled');
  }
  /** Signed current status (what a status lookup on a real provider returns). */
  retrieve(ref) {
    this.settleDue();
    const row = this.store.get('SELECT * FROM test_provider_intents WHERE ref=?', ref);
    return row ? this.envelope(row) : null;
  }

  // ── Hosted checkout (the payer's side) ──────────────────────────────────
  /** The payer must hold the session secret and be signed in as the intent's payer. */
  session(token, session) {
    const u = this.store.auth(token);
    const row = typeof session === 'string' && /^[a-f0-9]{64}$/.test(session) ? this.store.get('SELECT * FROM test_provider_intents WHERE session_hash=?', sha(session)) : undefined;
    if (!row || row.payer_id !== u.id) fail(404, 'NOT_FOUND', 'This test checkout isn’t available to your account.');
    return row;
  }
  sessionView(row) {
    return { checkout: { provider: TEST_PROVIDER.label, testMode: true, method: TEST_PROVIDER.method, merchantName: row.merchant_name, amountFils: row.amount_fils,
      currency: row.currency, reference: row.reference, status: row.status, providerRef: row.ref } };
  }
  read(token, session) { return this.store.tx(() => this.sessionView(this.session(token, session)), false); }
  act(token, session, action) {
    let envelope = null, refused = null;
    const view = this.store.tx(() => {
      const row = this.session(token, session);
      if (action === 'authorize' && row.status !== 'requires_payment') {
        if (row.status === 'pending' || row.status === 'completed') return this.sessionView(row); // repeat tap: same outcome
        fail(409, 'CHECKOUT_CLOSED', 'This checkout is closed. Return to the job to start again.');
      }
      if (action !== 'authorize' && row.status !== 'requires_payment') fail(409, 'CHECKOUT_CLOSED', 'This checkout is already finished.');
      if (action === 'authorize' && (refused = this.authorizeGuard?.(row) || null)) {
        // Close it unpaid and commit that, then report the refusal.
        this.onClosed?.(this.transition(row, 'canceled'));
        return null;
      }
      envelope = this.transition(row, { authorize: 'pending', decline: 'failed', cancel: 'canceled' }[action]);
      return this.sessionView(this.store.get('SELECT * FROM test_provider_intents WHERE ref=?', row.ref));
    });
    if (refused) fail(409, 'CHECKOUT_UNAVAILABLE', refused);
    if (action === 'authorize' && envelope) this.schedule(this.delayMs);
    return view;
  }

  // ── Internals ───────────────────────────────────────────────────────────
  /** Delayed confirmation: an authorised intent completes once its time has come. */
  settleDue() {
    const due = this.store.all("SELECT * FROM test_provider_intents WHERE status='pending' AND completes_at<=?", this.store.clock());
    if (due.length) this.store.tx(() => { for (const row of due) this.transition(row, 'completed'); });
  }
  transition(row, status) {
    const completesAt = status === 'pending' ? this.store.clock() + this.delayMs : row.completes_at;
    this.store.run('UPDATE test_provider_intents SET status=?,completes_at=?,updated_at=? WHERE ref=?', status, completesAt, this.store.time(), row.ref);
    const envelope = this.envelope({ ...row, status });
    this.emit(envelope);
    return envelope;
  }
  envelope(row) {
    const body = canonical({ id: sha(`${row.ref}:${row.status}`), provider: TEST_PROVIDER.id, type: 'payment_intent.status', testMode: true, createdAt: this.store.time(),
      data: { ref: row.ref, status: row.status, amountFils: row.amount_fils, currency: row.currency, merchantId: row.merchant_id, reference: row.reference } });
    return { body, signature: signBody(this.secret, body) };
  }
  /** Events are delivered after the current transaction, as a webhook would be. Tests may deliver the outbox themselves, in any order. */
  emit(envelope) {
    this.outbox.push(envelope);
    if (this.autoDeliver) setImmediate(() => { try { this.deliver(envelope); } catch (e) { console.error('Test provider delivery:', e?.message); } });
  }
}
