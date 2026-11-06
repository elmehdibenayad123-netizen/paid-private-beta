import { randomBytes, randomUUID } from 'node:crypto';
import { check, command, uuid, fail, sha, canonical } from './validation.mjs';
import { TestProvider, TEST_PROVIDER, RANK, verifyEnvelope } from './test-provider.mjs';

const aed = fils => `AED ${String(Math.floor(fils / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${String(fils % 100).padStart(2, '0')}`;

/**
 * Company payment request → customer checkout attempt → shared receipt.
 *
 * - The payee is the job's company and the amount is the accepted offer total,
 *   both read from the immutable agreement; clients never send either.
 * - Only the company on a completed job can request; only that job's customer
 *   can start or cancel checkout. Nobody can mark a request paid: that happens
 *   only when a provider event verifies (signature, provider reference, amount,
 *   currency, merchant and invoice reference) for the job's live attempt.
 * - Returning to the app, a screenshot or a client flag proves nothing; the
 *   view is always derived from stored provider-verified state.
 * - Job lifecycle and payment are independent; payment never changes job status.
 * - "Payment confirmed" means the provider reported it; bank settlement is not
 *   reported by this flow and is always shown as such. No refunds or payouts.
 */
export class Payments {
  constructor(store, { delayMs, autoDeliver = true, enabled = true } = {}) {
    this.store = store; this.enabled = enabled;
    // Private staging: no simulator, no signing secret, no reconciliation. Every payment
    // view says "not available" and every payment command is refused (503).
    if (!enabled) { this.provider = null; return; }
    // Webhook signing secret shared by the simulator and this verifier; never sent to clients.
    this.secret = randomBytes(32);
    this.provider = new TestProvider(store, { secret: this.secret, delayMs, autoDeliver, deliver: envelope => this.receive(envelope),
      authorizeGuard: intent => this.authorizeRefusal(intent), onClosed: envelope => this.apply(verifyEnvelope(this.secret, envelope)) });
    // Startup recovery: an outcome the provider already reached (an event lost before a restart) is picked up from its signed status.
    for (const { provider_ref: ref } of this.store.all(`SELECT provider_ref FROM payment_attempts WHERE status IN ('requires_payment','pending')`)) this.safeReconcile(ref);
  }
  stop() { this.provider?.stop(); }
  unavailable() { fail(503, 'PAYMENTS_UNAVAILABLE', 'Payments through Paid aren’t available in this private beta yet.'); }

  /**
   * Checked inside the provider's authorise transaction: the job must still be chargeable, the payee
   * eligible, and the intent must still match the request and the agreement exactly. Already-authorised
   * money is never undone by this; it only stops a new authorisation.
   */
  authorizeRefusal(intent) {
    const att = this.store.get('SELECT * FROM payment_attempts WHERE provider=? AND provider_ref=?', TEST_PROVIDER.id, intent.ref);
    if (!att || att.status !== 'requires_payment') return 'This checkout is no longer current. Return to the job. Nothing was charged.';
    const job = this.store.get('SELECT * FROM jobs WHERE id=?', att.job_id), req = this.store.get('SELECT * FROM payment_requests WHERE id=?', att.payment_request_id);
    const a = JSON.parse(job.agreement_json);
    if (req.status !== 'open') return 'This payment request is already settled. Nothing was charged.';
    if (job.status !== 'completed') return 'This job can’t be charged right now: it has an open issue or was cancelled. Nothing was charged.';
    if (!this.store.eligible(job.company_id)) return 'This service company can’t receive payments through Paid right now. Nothing was charged.';
    const same = intent.merchant_id === job.company_id && att.merchant_id === job.company_id && req.company_id === job.company_id && intent.merchant_name === req.payee_name &&
      intent.amount_fils === req.amount_fils && att.amount_fils === req.amount_fils && req.amount_fils === a.offer.priceCents && intent.currency === 'AED' && intent.reference === att.reference;
    return same ? null : 'This checkout no longer matches the payment request. Nothing was charged.';
  }

  // ── Views ──────────────────────────────────────────────────────────────
  requestRow(jobId) { return this.store.get('SELECT * FROM payment_requests WHERE job_id=?', jobId); }
  latestAttempt(jobId) { return this.store.get('SELECT * FROM payment_attempts WHERE job_id=? ORDER BY seq DESC LIMIT 1', jobId); }
  view(u, job) {
    const side = this.store.side(u, job), a = JSON.parse(job.agreement_json);
    const req = this.requestRow(job.id), attempt = this.latestAttempt(job.id);
    const receipt = this.store.get('SELECT * FROM payment_receipts WHERE job_id=?', job.id);
    const amountFils = a.offer.priceCents, completed = job.status === 'completed', eligible = !!this.store.eligible(job.company_id);
    let state;
    if (receipt) state = 'paid';
    else if (attempt?.status === 'pending') state = 'pending'; // money may be moving, whatever the job does next
    else if (!req) state = completed ? 'not_requested' : 'not_due';
    else if (!completed) state = 'on_hold';
    else if (attempt?.status === 'requires_payment') state = 'checkout_open';
    else if (attempt?.status === 'failed') state = 'failed';
    else if (attempt?.status === 'canceled') state = 'canceled';
    else state = 'requested';
    const belowMinimum = amountFils < TEST_PROVIDER.minimumFils;
    const blockedReason = !this.enabled ? 'payments_unavailable'
      : state === 'not_requested' && side === 'company' ? (belowMinimum ? 'below_minimum' : !eligible ? 'company_unavailable' : null)
      : ['requested', 'failed', 'canceled'].includes(state) && !eligible ? 'company_unavailable' : null;
    return {
      state, testMode: this.enabled, amountFils, currency: 'AED', payeeName: a.offer.companyName,
      provider: this.enabled ? { id: TEST_PROVIDER.id, label: TEST_PROVIDER.label, method: TEST_PROVIDER.method, minimumFils: TEST_PROVIDER.minimumFils }
        : { id: 'none', label: 'Payments not available', method: '', minimumFils: 0 },
      canRequest: this.enabled && side === 'company' && state === 'not_requested' && !blockedReason,
      canPay: this.enabled && side === 'customer' && ['requested', 'failed', 'canceled', 'checkout_open'].includes(state) && eligible,
      blockedReason,
      request: req ? { id: req.id, number: `INV-${1000 + req.seq}`, amountFils: req.amount_fils, currency: req.currency, payeeName: req.payee_name, payeeCompanyId: req.company_id,
        offerNumber: req.offer_number, offerVersion: req.offer_version, offerDigest: req.offer_digest, status: req.status, requestedAt: req.created_at, paidAt: req.paid_at } : null,
      attempt: attempt ? { id: attempt.id, number: this.store.get('SELECT count(*) AS n FROM payment_attempts WHERE job_id=? AND seq<=?', job.id, attempt.seq).n,
        status: attempt.status, createdAt: attempt.created_at, updatedAt: attempt.updated_at } : null,
      // Only the payer may resume their own open hosted checkout.
      checkoutSession: this.enabled && side === 'customer' && attempt?.status === 'requires_payment' ? attempt.checkout_session : null,
      receipt: receipt ? { id: receipt.id, number: receipt.number, ...JSON.parse(receipt.snapshot_json) } : null,
    };
  }

  // ── Commands ───────────────────────────────────────────────────────────
  command(token, jobId, action, b) {
    if (!this.enabled) { this.store.auth(token); this.unavailable(); }
    if (action === 'request') { check(b, command); return this.request(token, jobId, b); }
    if (action === 'checkout') { check(b, { ...command, paymentRequestId: uuid }); return this.checkout(token, jobId, b); }
    check(b, { ...command, attemptId: uuid }); return this.cancel(token, jobId, b);
  }
  participant(u, jobId, role) {
    const j = this.store.jobRow(u, jobId), side = this.store.side(u, j);
    if (side !== role) fail(403, 'FORBIDDEN', role === 'company' ? 'Only the company on this job can request its payment.' : 'Only this job’s customer can pay it.');
    return j;
  }
  request(token, jobId, b) {
    return this.store.execute(token, jobId, 'payment:request', b, u => this.participant(u, jobId, 'company'), (u, j) => {
      if (!this.requestRow(j.id)) {
        if (j.status !== 'completed') fail(409, 'JOB_NOT_CHARGEABLE', 'Payment can be requested once the job is completed, with no open issue or cancellation.');
        this.store.requireEligible(j.company_id);
        const a = JSON.parse(j.agreement_json), o = a.offer;
        if (o.priceCents < TEST_PROVIDER.minimumFils) fail(409, 'BELOW_PROVIDER_MINIMUM', `This total is below the test provider’s ${aed(TEST_PROVIDER.minimumFils)} minimum.`);
        this.store.run(`INSERT INTO payment_requests(id,job_id,company_id,customer_id,payee_name,amount_fils,currency,offer_id,offer_number,offer_version,offer_digest,requested_by,status,created_at)
          VALUES(?,?,?,?,?,?,'AED',?,?,?,?,?,'open',?)`, randomUUID(), j.id, j.company_id, j.customer_id, o.companyName, o.priceCents, o.id, o.number, o.version, a.offerDigest, u.id, this.store.time());
        this.store.event(u, 'company', 'job', j.id, 'payment_requested', `${o.companyName} requested payment of ${aed(o.priceCents)} for this job.`, { companyId: j.company_id });
        this.store.notify(u, this.store.get('SELECT * FROM requests WHERE id=?', j.request_id), 'Payment requested', `${o.companyName} requested ${aed(o.priceCents)} for “${a.title}”.`, j.id);
      }
      return { job: this.store.jobView(u, j) };
    });
  }
  checkout(token, jobId, b) {
    // Bring a live attempt up to date with the provider first (a lost or delayed event).
    const live = this.store.tx(() => { const u = this.store.auth(token), j = this.store.jobRow(u, jobId); return this.store.get(`SELECT provider_ref FROM payment_attempts WHERE job_id=? AND status IN ('requires_payment','pending')`, j.id); }, false);
    if (live) this.reconcile(live.provider_ref);
    return this.store.execute(token, jobId, 'payment:checkout', b, u => this.participant(u, jobId, 'customer'), (u, j) => {
      const req = this.requestRow(j.id);
      if (!req || req.id !== b.paymentRequestId) fail(409, 'PAYMENT_REQUEST_CHANGED', 'This payment request isn’t current. Reload the job.');
      const current = this.latestAttempt(j.id);
      // Resume: the same live attempt, never a second one.
      if (req.status === 'paid' || (current && ['pending', 'completed'].includes(current.status))) return { job: this.store.jobView(u, j), checkout: null };
      if (current?.status === 'requires_payment') return { job: this.store.jobView(u, j), checkout: { session: current.checkout_session } };
      if (j.status !== 'completed') fail(409, 'JOB_NOT_CHARGEABLE', 'This job can’t be charged while it has an open issue, a cancellation or isn’t completed.');
      if (!this.store.eligible(j.company_id)) fail(409, 'COMPANY_UNAVAILABLE', 'This company can’t receive payments through Paid right now.');
      const a = JSON.parse(j.agreement_json);
      if (a.offer.priceCents !== req.amount_fils || a.offer.id !== req.offer_id || req.company_id !== j.company_id) fail(409, 'PAYMENT_MISMATCH', 'The payment request no longer matches the agreement.');
      const reference = `INV-${1000 + req.seq}`;
      const intent = this.provider.createIntent({ amountFils: req.amount_fils, currency: req.currency, merchantId: j.company_id, merchantName: req.payee_name, reference, payerId: u.id });
      const now = this.store.time();
      this.store.run(`INSERT INTO payment_attempts(id,payment_request_id,job_id,payer_id,provider,provider_ref,merchant_id,reference,amount_fils,currency,checkout_session,status,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,'requires_payment',?,?)`, randomUUID(), req.id, j.id, u.id, TEST_PROVIDER.id, intent.ref, j.company_id, reference, req.amount_fils, req.currency, intent.session, now, now);
      return { job: this.store.jobView(u, j), checkout: { session: intent.session } };
    });
  }
  cancel(token, jobId, b) {
    return this.store.execute(token, jobId, 'payment:cancel', b, u => this.participant(u, jobId, 'customer'), (u, j) => {
      const att = this.store.get('SELECT * FROM payment_attempts WHERE id=? AND job_id=?', b.attemptId, j.id);
      if (!att) fail(404, 'NOT_FOUND', 'This checkout isn’t part of this job.');
      if (att.status !== 'requires_payment') fail(409, 'STATE_CONFLICT', 'This checkout can no longer be cancelled.');
      const envelope = this.provider.cancelIntent(att.provider_ref);
      if (envelope) this.apply(verifyEnvelope(this.secret, envelope));
      return { job: this.store.jobView(u, j) };
    });
  }
  /** A completed job that leaves "completed" (an issue was raised) closes any unpaid open checkout. Inside the job transaction. */
  jobLeftCompleted(jobId) {
    const att = this.store.get("SELECT * FROM payment_attempts WHERE job_id=? AND status='requires_payment'", jobId);
    const envelope = att && this.provider.cancelIntent(att.provider_ref);
    if (envelope) this.apply(verifyEnvelope(this.secret, envelope));
  }

  // ── Provider events (private adapter boundary; no HTTP route) ──────────
  reconcile(ref) {
    const envelope = this.provider.retrieve(ref);
    if (!envelope) return { outcome: 'unknown_attempt' };
    // Nothing new at the provider: don't log a no-op on every reopen or poll.
    const att = this.store.get('SELECT status FROM payment_attempts WHERE provider=? AND provider_ref=?', TEST_PROVIDER.id, ref);
    if (att && att.status === JSON.parse(envelope.body).data.status) return { outcome: 'unchanged' };
    return this.receive(envelope);
  }
  safeReconcile(ref) { try { return this.reconcile(ref); } catch (e) { console.error('Payment reconcile:', e?.message); return { outcome: 'error' }; } }
  /**
   * Reopen recovery: only after the reader's access to the job is confirmed, ask the provider for the
   * live attempt's signed status. Never starts an attempt. Access errors are left for the read to report.
   */
  reconcileForReader(token, jobId) {
    if (!this.enabled) return;
    let live;
    try { live = this.store.tx(() => { const u = this.store.auth(token), j = this.store.jobRow(u, jobId); return this.store.get(`SELECT provider_ref FROM payment_attempts WHERE job_id=? AND status IN ('requires_payment','pending')`, j.id); }, false); }
    catch { return; }
    if (live) this.safeReconcile(live.provider_ref);
  }
  /** Verify the signature, then apply in one transaction. */
  receive(envelope) {
    const event = verifyEnvelope(this.secret, envelope);
    return this.store.tx(() => this.apply(event));
  }
  /**
   * Inside a transaction. Every event is logged. Only an event that matches its attempt (applied, or stale
   * when it is out of order) takes the dedupe key, so a mismatched or unknown input can't block the later
   * valid event or status lookup with the same id. A repeat with different content is flagged.
   */
  apply(event) {
    const d = event.data, provider = event.provider, dataHash = sha(canonical(d));
    const done = outcome => {
      this.store.run('INSERT INTO payment_event_log(provider,event_id,provider_ref,status,data_hash,outcome,received_at) VALUES(?,?,?,?,?,?,?)', provider, event.id, d.ref, d.status, dataHash, outcome, this.store.time());
      if (outcome === 'applied' || outcome === 'stale') this.store.run('INSERT INTO payment_provider_events(provider,event_id,provider_ref,status,outcome,received_at) VALUES(?,?,?,?,?,?)', provider, event.id, d.ref, d.status, outcome, this.store.time());
      return { outcome };
    };
    if (this.store.get('SELECT 1 FROM payment_provider_events WHERE provider=? AND event_id=?', provider, event.id)) {
      const original = this.store.get("SELECT data_hash FROM payment_event_log WHERE provider=? AND event_id=? AND outcome IN ('applied','stale') ORDER BY seq LIMIT 1", provider, event.id);
      return done(original && original.data_hash !== dataHash ? 'conflicting_duplicate' : 'duplicate');
    }
    const att = this.store.get('SELECT * FROM payment_attempts WHERE provider=? AND provider_ref=?', provider, d.ref);
    let outcome;
    if (!att) outcome = 'unknown_attempt';
    else {
      const req = this.store.get('SELECT * FROM payment_requests WHERE id=?', att.payment_request_id), job = this.store.get('SELECT * FROM jobs WHERE id=?', att.job_id);
      const a = JSON.parse(job.agreement_json);
      const matches = d.amountFils === att.amount_fils && att.amount_fils === req.amount_fils && req.amount_fils === a.offer.priceCents &&
        d.currency === 'AED' && att.currency === 'AED' && d.merchantId === att.merchant_id && att.merchant_id === job.company_id && req.company_id === job.company_id &&
        d.reference === att.reference && att.reference === `INV-${1000 + req.seq}`;
      if (!matches) outcome = 'rejected_mismatch';
      else if (RANK[d.status] <= RANK[att.status]) outcome = 'stale'; // out of order, or a different final outcome after one is recorded
      else {
        const now = this.store.time();
        this.store.run('UPDATE payment_attempts SET status=?,updated_at=? WHERE id=?', d.status, now, att.id);
        if (d.status === 'completed') this.recordReceipt(req, att, job, a, now);
        outcome = 'applied';
      }
    }
    return done(outcome);
  }
  recordReceipt(req, att, job, a, at) {
    this.store.run("UPDATE payment_requests SET status='paid',paid_at=? WHERE id=?", at, req.id);
    const number = `RCP-${1000 + req.seq}`;
    const snapshot = {
      jobId: job.id, jobNumber: `J-${1000 + job.seq}`, jobTitle: a.title, invoiceNumber: `INV-${1000 + req.seq}`,
      amountFils: req.amount_fils, currency: req.currency, payee: { companyId: req.company_id, name: req.payee_name },
      offer: { number: req.offer_number, version: req.offer_version, digest: req.offer_digest },
      provider: { id: att.provider, label: `${TEST_PROVIDER.label} (local simulator)`, reference: att.provider_ref, method: TEST_PROVIDER.method },
      paymentStatus: 'confirmed', settlement: 'not_reported', testMode: true, confirmedAt: at,
    };
    this.store.run('INSERT INTO payment_receipts(id,number,payment_request_id,attempt_id,job_id,snapshot_json,confirmed_at) VALUES(?,?,?,?,?,?,?)', randomUUID(), number, req.id, att.id, job.id, JSON.stringify(snapshot), at);
    const request = this.store.get('SELECT * FROM requests WHERE id=?', job.request_id);
    this.store.notify({ id: null }, request, 'Payment confirmed', `${aed(req.amount_fils)} to ${req.payee_name} for “${a.title}” · receipt ${number} · test checkout, no money moved.`, job.id);
  }

  // ── Hosted test checkout routes (development simulator) ────────────────
  route(method, path, token, body) {
    if (!this.enabled) return null; // the HTTP layer already refuses /dev/* outside development; this is the second, independent gate
    const m = /^\/dev\/test-provider\/sessions\/([^/]+)(?:\/(authorize|decline|cancel))?$/.exec(path);
    if (!m || (method === 'GET') === !!m[2] || !['GET', 'POST'].includes(method)) return null;
    if (method === 'GET') return { status: 200, body: this.provider.read(token, m[1]) };
    check(body, {});
    return { status: 200, body: this.provider.act(token, m[1], m[2]) };
  }
}
