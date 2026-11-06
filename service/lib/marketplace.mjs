import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { assertDatabaseLeaf, assertNoLinks } from './paths.mjs';
import { randomBytes, randomUUID } from 'node:crypto';
import { schema, NAMESPACE, SCHEMA_VERSION, APPLICATION_ID, paymentsSchema, PAYMENTS_VERSION, accountsSchema, accountsColumns, ACCOUNTS_VERSION } from './schema.mjs';
import { Payments } from './payments.mjs';
import { credentials, hashPassword, verifyPassword, DUMMY_HASH, requireNewPassword, normalizeEmail, EMAIL, TOKEN, SESSION_TOKEN, newToken, tokenHash, newSessionToken } from './auth.mjs';
import { memoryMailer, verificationMessage, resetMessage } from './mail.mjs';
import { check, str, one, bool, uuid, command, update, serviceFields, requestFields, offerFields, acceptFields, canonical, sha, payloadHash, fail, NEW_WORK_MODES } from './validation.mjs';

const parse = row => JSON.parse(row.data_json);
/** Session lifetime: fixed 30 days from issue, never extended in place; a new sign-in issues a new secret. */
const SESSION_MS = 30 * 86_400_000;
const VERIFY_TTL_MS = 24 * 3_600_000;
const RESET_TTL_MS = 30 * 60_000;
// Commands an account may run before its email is confirmed: its own account
// settings, deletion request and notification read-marks. Everything that
// creates private marketplace activity (requests, messages, offers, company
// work, payments, operations) needs a verified address.
const UNVERIFIED_OK = new Set(['account', 'deletion', 'read_notification', 'read_all']);
const MAX_OFFER_MS = 60 * 86_400_000;
const OPEN_REQUEST = ['submitted', 'with_company', 'offer_available'];
const CREATED = new Set(['create_request', 'apply_company', 'create_service', 'send_message', 'report', 'deletion']);
const JOB_ACTIONS = ['propose_arrangement', 'confirm_arrangement', 'start', 'report_completion', 'confirm_completion',
  'request_cancellation', 'withdraw_cancellation', 'confirm_cancellation', 'raise_issue', 'resolve_issue'];
// Actions that stay available while a company is suspended, so either party can
// still leave safely, and Paid operations can settle an open issue.
const SAFE_JOB_ACTIONS = new Set(['request_cancellation', 'withdraw_cancellation', 'confirm_cancellation', 'raise_issue', 'resolve_issue']);
const STATUS_WORDS = {
  agreed: 'agreed', arrangements_proposed: 'arrangements proposed', scheduled: 'scheduled', in_progress: 'in progress',
  completion_reported: 'completion reported', completed: 'completed', cancellation_requested: 'cancellation requested',
  cancelled: 'cancelled', issue_open: 'issue open',
};

export class Marketplace {
  /**
   * accounts: { mailer, linkOrigin, inviteOnly, paymentsEnabled } — the mail
   * transport and the trusted origin used in e-mailed links come from validated
   * runtime configuration only (never from a request). With inviteOnly, signup
   * is refused for any address not in `invites`. With paymentsEnabled false, the
   * payment simulator is not constructed and every payment command is refused.
   */
  constructor(dbPath, { clock = () => Date.now(), payments = {}, accounts = {} } = {}) {
    if (dbPath !== ':memory:') {
      // The directory and the leaf (and its WAL/SHM sidecars) must be real, link-free paths before SQLite touches them.
      assertNoLinks(dirname(resolve(dbPath)), 'database directory');
      mkdirSync(dirname(resolve(dbPath)), { recursive: true });
      assertDatabaseLeaf(dbPath);
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA busy_timeout=15000'); // wait for another process's write lock instead of failing
    this.clock = clock;
    // Decide "fresh" from the opened file itself under an exclusive lock, not a
    // pre-open existsSync, so a database that appears in between is never adopted.
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const tables = this.db.prepare("SELECT count(*) AS n FROM sqlite_master").get().n;
      const appId = this.db.prepare('PRAGMA application_id').get().application_id;
      const userVersion = this.db.prepare('PRAGMA user_version').get().user_version;
      if (tables > 0) {
        const meta = this.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='meta'").get();
        const ns = meta && this.db.prepare("SELECT value FROM meta WHERE key='namespace'").get();
        if (ns?.value !== NAMESPACE || (appId !== 0 && appId !== APPLICATION_ID)) throw new Error('Refusing to open a database outside the paid-rebuild namespace.');
        if (appId === 0) this.db.exec(`PRAGMA application_id=${APPLICATION_ID}`); // earlier rebuild dev DB: stamp it
      } else {
        // A tableless file is adopted only when nothing else has claimed it.
        if (appId !== 0 || userVersion !== 0) throw new Error('Refusing to open a database outside the paid-rebuild namespace (foreign application_id/user_version).');
        this.db.exec(`PRAGMA application_id=${APPLICATION_ID}`);
        this.db.exec("CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL)");
        this.run("INSERT INTO meta(key,value) VALUES('namespace',?)", NAMESPACE);
      }
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); this.db.close(); throw error; }
    this.db.exec(schema);
    this.run('INSERT OR IGNORE INTO migrations(version,applied_at) VALUES(?,?)', SCHEMA_VERSION, this.time());
    this.db.exec(paymentsSchema);
    this.run('INSERT OR IGNORE INTO migrations(version,applied_at) VALUES(?,?)', PAYMENTS_VERSION, this.time());
    this.migrateAccounts();
    this.accounts = { mailer: memoryMailer(), linkOrigin: null, inviteOnly: false, paymentsEnabled: true, ...accounts };
    this.mailLog = [];
    this.payments = new Payments(this, { ...payments, enabled: this.accounts.paymentsEnabled !== false });
  }
  /** Migration 3 (additive, idempotent, under the write lock): see schema.mjs. */
  migrateAccounts() {
    this.tx(() => {
      this.db.exec(accountsSchema);
      for (const [table, column, type] of accountsColumns) {
        if (this.all(`PRAGMA table_info(${table})`).some(c => c.name === column)) continue;
        this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
        // Accounts and sessions that predate verification keep working: fixtures are
        // fictional and already signed in; nothing new is granted by this.
        if (table === 'users' && column === 'email_verified_at') this.run('UPDATE users SET email_verified_at=created_at WHERE email_verified_at IS NULL');
        if (table === 'sessions' && column === 'id') this.run('UPDATE sessions SET id=lower(hex(randomblob(16))) WHERE id IS NULL');
        if (table === 'sessions' && column === 'created_at') this.run('UPDATE sessions SET created_at=? WHERE created_at IS NULL', this.time());
      }
      this.db.exec('CREATE UNIQUE INDEX IF NOT EXISTS session_id ON sessions(id)');
      this.run('INSERT OR IGNORE INTO migrations(version,applied_at) VALUES(?,?)', ACCOUNTS_VERSION, this.time());
    });
  }
  close() { this.payments?.stop(); if (this.db.isOpen) this.db.close(); }
  time() { return new Date(this.clock()).toISOString(); }
  get(sql, ...args) { return this.db.prepare(sql).get(...args); }
  all(sql, ...args) { return this.db.prepare(sql).all(...args); }
  run(sql, ...args) { return this.db.prepare(sql).run(...args); }
  tx(work, write = true) {
    this.db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN');
    try { const result = work(); this.db.exec('COMMIT'); return result; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }

  // ── Identity ────────────────────────────────────────────────────────────
  user(id) {
    const user = this.get('SELECT * FROM users WHERE id=? AND active=1', id);
    if (!user) fail(401, 'AUTH_REQUIRED', 'Sign in with an active account.');
    user.member = this.get(`SELECT m.company_id, m.role, c.status, c.name FROM memberships m JOIN companies c ON c.id=m.company_id
      WHERE m.user_id=? AND m.active=1`, id);
    user.ops = !!this.get('SELECT user_id FROM operations_grants WHERE user_id=? AND active=1', id);
    user.verified = !!user.email_verified_at;
    return user;
  }
  userView(u) {
    return { id: u.id, displayName: u.display_name, email: u.email, emailVerified: !!u.email_verified_at, companyId: u.member?.company_id || null, companyName: u.member?.name || null,
      companyStatus: u.member?.status || null, companyRole: u.member?.role || null, isOperations: u.ops };
  }
  me(u) {
    return { user: this.userView(u), preferences: { notificationsEnabled: !!u.notifications_enabled },
      ...(u.session ? { session: u.session } : {}), verification: { required: !u.verified } };
  }
  /**
   * Authenticates one request. `cred` is the credential the HTTP layer extracted:
   *   { secret, transport: 'bearer'|'cookie', bindSession?, bindActor? }
   * A session is accepted only through the transport it was issued for, only
   * while the account's credential version is unchanged (every password reset
   * voids older sessions), and — when the client echoes its binding — only if
   * the session id and account id are the ones that client prepared under. The
   * binding never grants access; it only refuses a request made under a
   * different account than the one it was prepared for, before anything runs.
   */
  auth(cred) {
    const c = cred && typeof cred === 'object' ? cred : { secret: cred, transport: 'bearer' };
    if (typeof c.secret !== 'string' || !SESSION_TOKEN.test(c.secret)) fail(401, 'AUTH_REQUIRED', 'Sign in to continue.');
    const s = this.get(`SELECT s.id, s.user_id, s.transport, s.credential_version, s.expires_at, u.credential_version AS current_version
      FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?`, sha(c.secret), this.clock());
    if (!s) fail(401, 'AUTH_REQUIRED', 'Your session has ended. Sign in again.');
    if (s.transport !== (c.transport || 'bearer')) fail(401, 'AUTH_REQUIRED', 'This session can’t be used this way. Sign in again.');
    if (s.credential_version !== s.current_version) fail(401, 'SESSION_REVOKED', 'Your password was changed. Sign in again with the new password.');
    // A cookie session is ambient (the browser attaches it to every tab's requests), so every authenticated
    // cookie request except the bootstrap read must name the session and account it was prepared under.
    if (s.transport === 'cookie' && !c.bootstrap && (c.bindSession === undefined || c.bindActor === undefined)) fail(400, 'BINDING_REQUIRED', 'Reload the app before continuing.');
    if (c.bindSession !== undefined && c.bindSession !== s.id) fail(409, 'SESSION_MISMATCH', 'The signed-in account changed on this device. Nothing was sent. Reload to continue as the current account.');
    const u = this.user(s.user_id);
    if (c.bindActor !== undefined && c.bindActor !== u.id) fail(409, 'SESSION_MISMATCH', 'The signed-in account changed on this device. Nothing was sent. Reload to continue as the current account.');
    // Invite-only participation is checked on every authenticated request, not only at signup: an account that
    // predates the list, or whose invitation was withdrawn, keeps only the ability to sign out.
    if (!c.allowUninvited) this.requireInvited(u);
    u.session = { id: s.id, transport: s.transport, expiresAt: new Date(s.expires_at).toISOString() };
    return u;
  }
  invited(email) { return !!this.get('SELECT email FROM invites WHERE email=?', normalizeEmail(email)); }
  /** Operations accounts are provisioned deliberately by the operator (CLI, local disk access) and are not gated by invitations. */
  requireInvited(u) {
    if (this.accounts.inviteOnly && !u.ops && !this.invited(u.email)) fail(403, 'INVITE_REQUIRED', 'Paid is in a private beta. This account isn’t on the invitation list yet.');
  }
  /** Local operator provisioning only (no HTTP route): grants Paid operations access to an existing verified account. */
  grantOperations(email) {
    const e = normalizeEmail(email);
    const u = this.get('SELECT id,email_verified_at FROM users WHERE email=? AND active=1', e);
    if (!u) throw new Error(`No active account for ${e}. The person signs up (invited) and confirms their email first.`);
    if (!u.email_verified_at) throw new Error(`${e} has not confirmed their email yet.`);
    const r = this.run('INSERT OR IGNORE INTO operations_grants(user_id,active) VALUES(?,1)', u.id);
    if (!r.changes) this.run('UPDATE operations_grants SET active=1 WHERE user_id=?', u.id);
    return { email: e, granted: true };
  }
  /** Inside a transaction. Returns the secret once; only its hash is stored. */
  newSession(userId, transport = 'bearer') {
    if (!['bearer', 'cookie'].includes(transport)) fail(400, 'VALIDATION', 'Unknown session transport.');
    const user = this.get('SELECT credential_version FROM users WHERE id=? AND active=1', userId);
    if (!user) fail(401, 'AUTH_REQUIRED', 'Sign in with an active account.');
    const secret = newSessionToken(), id = randomUUID(), expiresAt = this.clock() + SESSION_MS;
    this.run('INSERT INTO sessions(token_hash,user_id,expires_at,id,transport,credential_version,created_at) VALUES(?,?,?,?,?,?,?)', sha(secret), userId, expiresAt, id, transport, user.credential_version, this.time());
    const u = this.user(userId);
    u.session = { id, transport, expiresAt: new Date(expiresAt).toISOString() };
    return { secret, session: u.session, user: this.userView(u), verification: { required: !u.verified } };
  }
  /**
   * Signup creates an unverified customer account and a pending-verification
   * session. In invite-only mode the address must be on the reviewed list.
   * Company membership and operations access are never assignable here.
   */
  async signup(body, transport = 'bearer') {
    const input = credentials(body, true);
    const passwordHash = await hashPassword(input.password);
    const issued = this.tx(() => {
      if (this.accounts.inviteOnly && !this.get('SELECT email FROM invites WHERE email=?', input.email)) fail(403, 'INVITE_REQUIRED', 'Paid is in a private beta. This email address isn’t on the invitation list yet.');
      if (this.get('SELECT id FROM users WHERE email=?', input.email)) fail(409, 'ACCOUNT_EXISTS', 'An account already uses this email. Sign in instead.');
      const id = randomUUID();
      this.run('INSERT INTO users(id,email,display_name,password_hash,created_at,credential_version) VALUES(?,?,?,?,?,1)', id, input.email, input.displayName, passwordHash, this.time());
      const u = this.user(id);
      return { session: this.newSession(id, transport), mail: this.issueVerification(u) };
    });
    this.deliver(issued.mail);
    return issued.session;
  }
  /**
   * The password is verified asynchronously against the hash read first; the
   * session is then issued only if the account's credential version is still the
   * one that hash belonged to. A reset committed in between (even after the old
   * password verified) therefore never yields a session. `hooks.afterVerify` is
   * a test seam for exactly that interleaving.
   */
  async login(body, transport = 'bearer', hooks = {}) {
    const input = credentials(body);
    const row = this.get('SELECT id,password_hash,credential_version FROM users WHERE email=? AND active=1', input.email);
    const ok = await verifyPassword(input.password, row?.password_hash || DUMMY_HASH);
    if (!ok || !row) fail(401, 'AUTH_REQUIRED', 'That email and password did not match an account.');
    await hooks.afterVerify?.();
    return this.tx(() => {
      const now = this.get('SELECT credential_version,active FROM users WHERE id=?', row.id);
      if (!now?.active || now.credential_version !== row.credential_version) fail(401, 'AUTH_REQUIRED', 'That email and password did not match an account.');
      this.requireInvited(this.user(row.id)); // only after the password matched: the invitation list is not an account oracle
      return this.newSession(row.id, transport);
    });
  }
  /** Sign-in rotation: the session a browser presented while signing in again is retired (best effort, by secret). */
  revokeSecret(secret) {
    if (typeof secret === 'string' && SESSION_TOKEN.test(secret)) this.run('DELETE FROM sessions WHERE token_hash=?', sha(secret));
  }
  /** Deletes exactly the authenticated session (binding checked first). */
  logout(cred) {
    return this.tx(() => {
      const u = this.auth({ ...cred, allowUninvited: true });
      this.run('DELETE FROM sessions WHERE id=? AND user_id=?', u.session.id, u.id);
      return { signedOut: true };
    });
  }

  // ── Verification and recovery tokens ────────────────────────────────────
  /** Inside a transaction: any earlier live token of the same purpose is superseded; the new secret is returned once. */
  issueToken(u, purpose, ttlMs) {
    const now = this.time();
    this.run('UPDATE account_tokens SET superseded_at=? WHERE user_id=? AND purpose=? AND consumed_at IS NULL AND superseded_at IS NULL', now, u.id, purpose);
    const token = newToken();
    this.run('INSERT INTO account_tokens(token_hash,purpose,user_id,email,credential_version,created_at,expires_at) VALUES(?,?,?,?,?,?,?)',
      tokenHash(token), purpose, u.id, u.email, u.credential_version, now, this.clock() + ttlMs);
    return token;
  }
  link(path, token) {
    const origin = this.accounts.linkOrigin;
    if (typeof origin !== 'string' || !/^https?:\/\/[^/?#]+$/.test(origin)) throw new Error('Account mail cannot be sent: no trusted link origin is configured.');
    return `${origin}${path}?token=${encodeURIComponent(token)}`;
  }
  issueVerification(u) {
    const token = this.issueToken(u, 'verify_email', VERIFY_TTL_MS);
    return verificationMessage({ to: u.email, displayName: u.display_name, link: this.link('/verify', token), hours: VERIFY_TTL_MS / 3_600_000 });
  }
  /**
   * Delivery runs after the current transaction and off the request path, so a
   * caller's response time does not depend on whether a message was composed.
   * Failures are logged without the message (the link is never written to a log).
   */
  deliver(message) {
    if (!message) return;
    setImmediate(() => {
      Promise.resolve().then(() => this.accounts.mailer.send(message))
        .then(r => this.mailLog.push({ to: message.to, subject: message.subject, at: this.time(), id: r?.id ?? null }))
        .catch(e => console.error('Account mail not delivered:', e?.message?.replace(/token=[^\s&]+/g, 'token=…')));
    });
  }
  /** Re-sends the verification link to the signed-in, still unverified account (older links stop working). */
  requestVerification(cred) {
    const message = this.tx(() => {
      const u = this.auth(cred);
      if (u.verified) return null;
      return this.issueVerification(u);
    });
    this.deliver(message);
    return { sent: !!message, alreadyVerified: !message };
  }
  /** Consumes a verification token exactly once (conditional UPDATE under the write lock). */
  confirmEmail(body) {
    check(body, { token: v => typeof v === 'string' && TOKEN.test(v) });
    return this.tx(() => {
      const row = this.liveToken(body.token, 'verify_email', 'confirmation');
      this.consume(row);
      const user = this.get('SELECT id,email,active FROM users WHERE id=?', row.user_id);
      if (!user?.active || user.email !== row.email) fail(400, 'TOKEN_INVALID', 'This confirmation link isn’t valid for this account. Sign in and request a new one.');
      this.run('UPDATE users SET email_verified_at=coalesce(email_verified_at,?) WHERE id=?', this.time(), user.id);
      // The caller holds the link (and so the address it was sent to); naming the confirmed account lets a
      // signed-in client tell "my address" from "someone else's link opened in my browser".
      return { verified: true, accountId: user.id, email: user.email };
    });
  }
  /**
   * Neutral: the response is the same whether or not an account exists, no token
   * is ever created for an unknown address, and delivery happens off the request path.
   */
  forgotPassword(body) {
    check(body, { email: str(254) });
    const email = normalizeEmail(body.email);
    if (!EMAIL.test(email)) fail(400, 'VALIDATION', 'Enter a valid email address.');
    const message = this.tx(() => {
      const u = this.get('SELECT * FROM users WHERE email=? AND active=1', email);
      if (!u) return null;
      const token = this.issueToken(u, 'reset_password', RESET_TTL_MS);
      return resetMessage({ to: u.email, displayName: u.display_name, link: this.link('/reset-password', token), minutes: RESET_TTL_MS / 60_000 });
    });
    this.deliver(message);
    return { accepted: true };
  }
  /**
   * One transaction: consume the token exactly once, change the password, bump the
   * credential version (which voids every session and every in-flight login
   * bound to the old hash), delete all sessions, supersede other live tokens.
   * No session is issued: the customer signs in with the new password.
   */
  async resetPassword(body) {
    check(body, { token: v => typeof v === 'string' && TOKEN.test(v), password: v => typeof v === 'string' });
    // The new-password policy is checked before anything else: a non-compliant attempt costs nothing —
    // no hash is computed, the token stays live and unconsumed, no session is touched, and a compliant retry works.
    requireNewPassword(body.password);
    const passwordHash = await hashPassword(body.password);
    return this.tx(() => {
      const row = this.liveToken(body.token, 'reset_password', 'reset');
      this.consume(row);
      const user = this.get('SELECT id,email,active,credential_version FROM users WHERE id=?', row.user_id);
      if (!user?.active || user.email !== row.email || user.credential_version !== row.credential_version) fail(400, 'TOKEN_INVALID', 'This reset link is no longer valid. Request a new one.');
      const now = this.time();
      this.run('UPDATE users SET password_hash=?, credential_version=credential_version+1, email_verified_at=coalesce(email_verified_at,?) WHERE id=?', passwordHash, now, user.id);
      this.run('DELETE FROM sessions WHERE user_id=?', user.id);
      this.run('UPDATE account_tokens SET superseded_at=? WHERE user_id=? AND consumed_at IS NULL AND superseded_at IS NULL', now, user.id);
      return { reset: true };
    });
  }
  liveToken(token, purpose, what) {
    const row = this.get('SELECT * FROM account_tokens WHERE token_hash=? AND purpose=?', tokenHash(token), purpose);
    if (!row) fail(400, 'TOKEN_INVALID', `This ${what} link isn’t valid. Request a new one.`);
    if (row.consumed_at) fail(400, 'TOKEN_USED', `This ${what} link was already used. Request a new one if you still need it.`);
    if (row.superseded_at) fail(400, 'TOKEN_SUPERSEDED', `A newer ${what} link was sent. Use the latest email, or request a new one.`);
    if (row.expires_at <= this.clock()) fail(400, 'TOKEN_EXPIRED', `This ${what} link has expired. Request a new one.`);
    return row;
  }
  consume(row) {
    const r = this.run('UPDATE account_tokens SET consumed_at=? WHERE token_hash=? AND consumed_at IS NULL AND superseded_at IS NULL AND expires_at>?', this.time(), row.token_hash, this.clock());
    if (r.changes !== 1) fail(400, 'TOKEN_USED', 'This link was already used. Request a new one if you still need it.');
  }

  // ── Private-beta invitations (reviewed addresses; no public route) ───────
  invite(email, note = '') {
    const e = normalizeEmail(email);
    if (!EMAIL.test(e)) throw new Error('Invite: enter a valid email address.');
    const r = this.run('INSERT OR IGNORE INTO invites(email,note,created_at) VALUES(?,?,?)', e, String(note).slice(0, 200), this.time());
    return { email: e, added: r.changes === 1 };
  }
  invites() { return this.all('SELECT email,note,created_at AS createdAt FROM invites ORDER BY created_at'); }

  // ── Authorization helpers ──────────────────────────────────────────────
  requireOps(u) { if (!u.ops) fail(403, 'FORBIDDEN', 'This action needs Paid operations access.'); }
  companyOwner(u) {
    if (!u.member || u.member.role !== 'owner') fail(403, 'FORBIDDEN', 'This action needs company owner access.');
    return this.get('SELECT * FROM companies WHERE id=?', u.member.company_id);
  }
  /** Current eligibility for new transactions: published company with at least one active member. */
  eligible(companyId) {
    return companyId ? this.get(`SELECT c.* FROM companies c WHERE c.id=? AND c.status='published' AND EXISTS
      (SELECT 1 FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.company_id=c.id AND m.active=1 AND u.active=1)`, companyId) : undefined;
  }
  requireEligible(companyId) { if (!this.eligible(companyId)) fail(409, 'COMPANY_UNAVAILABLE', 'This company cannot take on new work right now.'); }
  /** Participant role is derived per record. Ownership is checked first so a company member can also be a customer elsewhere. */
  side(u, row) {
    if (row.customer_id === u.id) return 'customer';
    if (row.company_id && u.member?.company_id === row.company_id) return 'company';
    if (u.ops) return 'operations';
    return null;
  }
  actorLabel(u, side, companyId) {
    if (side === 'company') return this.get('SELECT name FROM companies WHERE id=?', companyId)?.name || 'Company';
    return side === 'operations' ? 'Paid operations' : 'Customer';
  }
  expect(row, expected) { if (row.revision !== expected) fail(409, 'REVISION_CONFLICT', 'This changed since you opened it. Review the latest version.'); }

  // ── Views ──────────────────────────────────────────────────────────────
  isSample(provenance) { return String(provenance).startsWith('fictional'); }
  companyView(row) { return { id: row.id, name: row.name, description: row.description, status: row.status, revision: row.revision, sample: this.isSample(row.provenance) }; }
  serviceView(row) {
    const c = this.get('SELECT name,provenance FROM companies WHERE id=?', row.company_id);
    return { id: row.id, companyId: row.company_id, companyName: c.name, ...parse(row), priceBasis: 'quote', status: row.status, revision: row.revision, updatedAt: row.updated_at, sample: this.isSample(c.provenance) };
  }
  companyBundle(row) {
    return { company: this.companyView(row), services: this.all('SELECT * FROM services WHERE company_id=? ORDER BY seq', row.id).map(r => this.serviceView(r)) };
  }
  /** Offered to customers: published, eligible company, and not an older provider-location listing (Paid has no premises customers visit). */
  offered(row) { return row && this.eligible(row.company_id) && this.serviceView(row).mode !== 'provider_location'; }
  publicService(id) {
    const row = uuid(id) ? this.get("SELECT * FROM services WHERE id=? AND status='published'", id) : undefined;
    if (!this.offered(row)) fail(404, 'NOT_FOUND', 'This service is not currently available.');
    return row;
  }
  history(kind, id) {
    return this.all(`SELECT kind,text,note,from_status AS fromStatus,to_status AS toStatus,actor_side AS actorSide,actor_label AS actorLabel,at
      FROM events WHERE resource_kind=? AND resource_id=? ORDER BY seq`, kind, id);
  }
  event(u, side, resourceKind, resourceId, kind, text, { note = null, from = null, to = null, companyId = null } = {}) {
    this.run(`INSERT INTO events(resource_kind,resource_id,kind,text,note,from_status,to_status,actor_id,actor_side,actor_label,at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`, resourceKind, resourceId, kind, text, note, from, to, u.id, side, this.actorLabel(u, side, companyId), this.time());
  }
  offerRows(requestId) { return this.all('SELECT * FROM offers WHERE request_id=? ORDER BY version DESC', requestId); }
  latestOffer(requestId) { return this.get('SELECT * FROM offers WHERE request_id=? ORDER BY version DESC LIMIT 1', requestId); }
  offerState(row, latest, request) {
    if (row.id !== latest.id) return 'replaced';
    if (request.status === 'accepted') return 'accepted';
    return request.status === 'offer_available' ? 'current' : 'closed';
  }
  summary(u, row) {
    const d = parse(row), company = row.company_id ? this.get('SELECT name FROM companies WHERE id=?', row.company_id) : null;
    const viewerRole = this.side(u, row), latest = this.latestOffer(row.id), offer = latest && JSON.parse(latest.snapshot_json);
    const last = this.get('SELECT sender_side,created_at FROM messages WHERE request_id=? ORDER BY seq DESC LIMIT 1', row.id);
    const job = this.get('SELECT id FROM jobs WHERE request_id=?', row.id);
    return {
      id: row.id, number: `R-${1000 + row.seq}`, title: d.title, category: d.category, mode: d.mode, area: d.area, preferredWindow: d.preferredWindow,
      status: row.status, revision: row.revision, createdAt: row.created_at, updatedAt: row.updated_at,
      companyId: row.company_id || null, companyName: company?.name || null, companyEligible: !!this.eligible(row.company_id),
      serviceId: d.serviceSnapshot?.id || null, serviceTitle: d.serviceSnapshot?.title || null,
      latestOffer: offer ? { version: offer.version, priceCents: offer.priceCents, validUntil: offer.validUntil, expired: Date.parse(offer.validUntil) <= this.clock() } : null,
      messageCount: this.get('SELECT count(*) AS n FROM messages WHERE request_id=?', row.id).n,
      lastMessageAt: last?.created_at || null,
      awaitingReply: !!last && ['customer', 'company'].includes(viewerRole) && last.sender_side !== viewerRole && OPEN_REQUEST.concat('accepted').includes(row.status),
      jobId: job?.id || null, viewerRole,
    };
  }
  requestView(u, row) {
    const rows = this.offerRows(row.id), latest = rows[0], job = this.get('SELECT * FROM jobs WHERE request_id=?', row.id);
    const offers = rows.map(o => {
      const offer = JSON.parse(o.snapshot_json);
      return { offer, digest: o.digest, state: this.offerState(o, latest, row), expired: Date.parse(offer.validUntil) <= this.clock() };
    });
    return { ...this.summary(u, row), details: parse(row).details, offer: latest ? JSON.parse(latest.snapshot_json) : null, offerDigest: latest?.digest || null,
      offers, job: job ? this.jobView(u, job) : null, history: this.history('request', row.id), serverTime: this.time() };
  }
  requestRow(u, id) {
    const row = uuid(id) ? this.get('SELECT * FROM requests WHERE id=?', id) : undefined;
    if (!row || !this.side(u, row)) fail(404, 'NOT_FOUND', 'This request is not available to your account.');
    return row;
  }
  jobRow(u, id) {
    const row = uuid(id) ? this.get('SELECT * FROM jobs WHERE id=?', id) : undefined;
    if (!row || !this.side(u, row)) fail(404, 'NOT_FOUND', 'This job is not available to your account.');
    return row;
  }
  jobView(u, row) {
    const a = JSON.parse(row.agreement_json), life = JSON.parse(row.lifecycle_json);
    return {
      id: row.id, number: `J-${1000 + row.seq}`, requestId: row.request_id, title: a.title, companyId: row.company_id, companyName: a.offer.companyName,
      companyEligible: !!this.eligible(row.company_id), status: row.status, previousStatus: life.previousStatus || null, revision: row.revision,
      acceptedAt: row.accepted_at, updatedAt: row.updated_at, offer: a.offer, offerDigest: a.offerDigest,
      agreement: { requestedDetails: a.requestedDetails, mode: a.mode, area: a.area },
      arrangement: life.arrangement || null, cancellationRequestedBy: life.cancellationRequestedBy || null, issueRaisedBy: life.issueRaisedBy || null,
      viewerRole: this.side(u, row), history: this.history('job', row.id), payment: this.payments.view(u, row),
    };
  }
  visibleRows(table, u) {
    // Scoped in SQL first; side() then re-derives role per row.
    const rows = u.ops ? this.all(`SELECT * FROM ${table} ORDER BY seq DESC`)
      : this.all(`SELECT * FROM ${table} WHERE customer_id=? OR company_id=? ORDER BY seq DESC`, u.id, u.member?.company_id ?? '');
    return rows.filter(row => !!this.side(u, row));
  }
  notificationView(row) { return { id: row.id, title: row.title, body: row.body, requestId: row.request_id, jobId: row.job_id, createdAt: row.created_at, readAt: row.read_at }; }
  visibleNotifications(u, notificationId = null) {
    // A stored notification may outlive the recipient's company membership; re-check record access on read.
    return this.all(`
      SELECT n.* FROM notifications n
      LEFT JOIN jobs j ON j.id = n.job_id
      LEFT JOIN requests r ON r.id = coalesce(n.request_id, j.request_id)
      WHERE n.user_id = $userId AND ($notificationId IS NULL OR n.id = $notificationId)
        AND ((n.request_id IS NULL AND n.job_id IS NULL) OR
             (r.id IS NOT NULL AND ($ops OR r.customer_id = $userId OR r.company_id = $companyId)))
      ORDER BY n.created_at DESC, n.rowid DESC LIMIT 200`, {
      userId: u.id, companyId: u.member?.company_id ?? null, ops: Number(u.ops), notificationId,
    });
  }
  notify(actor, request, title, body, jobId = null) {
    const recipients = new Set([request.customer_id]);
    if (request.company_id) for (const m of this.all('SELECT user_id FROM memberships WHERE company_id=? AND active=1', request.company_id)) recipients.add(m.user_id);
    else for (const g of this.all('SELECT user_id FROM operations_grants WHERE active=1')) recipients.add(g.user_id);
    recipients.delete(actor.id);
    for (const id of recipients) {
      if (!this.get('SELECT id FROM users WHERE id=? AND active=1 AND notifications_enabled=1', id)) continue;
      this.run('INSERT INTO notifications(id,user_id,title,body,request_id,job_id,created_at) VALUES(?,?,?,?,?,?,?)', randomUUID(), id, title, body, request.id, jobId, this.time());
    }
  }
  blocked(u, requestId) {
    return {
      blocked: !!this.get('SELECT user_id FROM blocks WHERE request_id=? AND blocked=1', requestId),
      blockedByMe: !!this.get('SELECT user_id FROM blocks WHERE request_id=? AND user_id=? AND blocked=1', requestId, u.id),
    };
  }
  messageView(u, row) { return { id: row.id, text: row.text, senderSide: row.sender_side, senderLabel: row.sender_label, isOwn: row.sender_id === u.id, createdAt: row.created_at }; }
  activeJobs(userId) {
    const member = this.get('SELECT company_id FROM memberships WHERE user_id=? AND active=1', userId);
    return this.get("SELECT count(*) AS n FROM jobs WHERE (customer_id=? OR company_id=?) AND status NOT IN ('completed','cancelled')", userId, member?.company_id || '').n;
  }

  // ── Idempotent command execution ───────────────────────────────────────
  /**
   * One transaction: authenticate, re-check current authority, then either
   * replay the stored receipt for an identical command or mutate and store a
   * receipt. A changed payload reusing a command identity is a conflict.
   */
  execute(token, resource, action, body, authorize, mutate) {
    return this.tx(() => {
      const u = this.auth(token);
      if (!u.verified && !UNVERIFIED_OK.has(action)) fail(403, 'EMAIL_UNVERIFIED', 'Confirm your email address first. Open the link Paid sent you, or resend it from your profile.');
      const context = authorize(u);
      const { commandId, ...payload } = body, hash = payloadHash(payload);
      const receipt = this.get('SELECT * FROM receipts WHERE user_id=? AND resource=? AND action=? AND command_id=?', u.id, resource, action, commandId);
      if (receipt) {
        if (receipt.payload_hash !== hash) fail(409, 'COMMAND_CONFLICT', 'This action identity belongs to different details. Keep the original action.');
        const result = JSON.parse(receipt.response_json);
        if (action === 'create_request') this.requestRow(u, result.request.id);
        if ((action === 'apply_company' || action === 'edit_company') && u.member?.company_id !== result.company.id) fail(403, 'FORBIDDEN', 'Company access is no longer available.');
        if (action === 'create_service' && u.member?.company_id !== result.service.companyId) fail(403, 'FORBIDDEN', 'Company access is no longer available.');
        return { status: receipt.status_code, body: result, replayed: true };
      }
      const result = mutate(u, context);
      const status = CREATED.has(action) ? 201 : 200;
      this.run(`INSERT INTO receipts(user_id,resource,action,command_id,payload_hash,expected_revision,response_json,status_code,at)
        VALUES(?,?,?,?,?,?,?,?,?)`, u.id, resource, action, commandId, hash, body.expectedRevision ?? null, JSON.stringify(result), status, this.time());
      return { status, body: result };
    });
  }

  // ── Routing ────────────────────────────────────────────────────────────
  /**
   * `token` is the request credential object built by the HTTP layer
   * ({ secret, transport, bindSession, bindActor }); `token.transport` also
   * names the transport a new session should be issued for. Sign-in results
   * carry the session secret separately (`session`) so the HTTP layer can put it
   * in an HttpOnly cookie (web) or in the JSON body (native bearer).
   */
  async handle(method, path, params, token, body) {
    let m;
    const transport = token?.transport || 'bearer';
    if (method === 'POST' && path === '/v1/auth/signup') return this.issued(201, await this.signup(body, transport));
    if (method === 'POST' && path === '/v1/auth/login') return this.issued(200, await this.login(body, transport));
    if (method === 'POST' && path === '/v1/auth/logout') { check(body, {}); return { status: 200, body: this.logout(token), clearSession: true }; }
    if (method === 'POST' && path === '/v1/auth/verify/request') { check(body, {}); return { status: 200, body: this.requestVerification(token) }; }
    if (method === 'POST' && path === '/v1/auth/verify/confirm') return { status: 200, body: this.confirmEmail(body) };
    if (method === 'POST' && path === '/v1/auth/password/forgot') return { status: 200, body: this.forgotPassword(body) };
    if (method === 'POST' && path === '/v1/auth/password/reset') return { status: 200, body: await this.resetPassword(body) };
    if (method === 'GET' && path === '/v1/catalog') return { status: 200, body: this.tx(() => this.catalog(params), false) };
    if (method === 'GET' && (m = /^\/v1\/services\/([^/]+)$/.exec(path))) return { status: 200, body: this.tx(() => this.serviceDetail(m[1]), false) };
    if (method === 'GET' && (m = /^\/v1\/companies\/([^/]+)$/.exec(path))) return { status: 200, body: this.tx(() => this.companyDetail(m[1]), false) };
    // Development-only hosted test checkout (the server refuses to run outside development).
    if (path.startsWith('/dev/test-provider/')) return this.payments.route(method, path, token, body) || fail(404, 'NOT_FOUND', 'This endpoint is unavailable.');
    // Reopening a job picks up a payment outcome the provider already reached (permission-checked first).
    if (method === 'GET' && (m = /^\/v1\/jobs\/([^/]+)$/.exec(path))) this.payments.reconcileForReader(token, m[1]);
    if (method === 'GET') return { status: 200, body: this.tx(() => this.read(path, this.auth(token)), false) };
    return this.mutate(method, path, token, body);
  }
  /** A sign-in result: the body never carries the secret; the HTTP layer decides where it goes. */
  issued(status, result) {
    const { secret, ...body } = result;
    return { status, body, session: { secret, ...result.session } };
  }

  catalog(params) {
    const norm = v => v.trim().toLowerCase();
    const query = norm(params.get('query') || ''), category = norm(params.get('category') || ''), mode = params.get('mode') || '', area = norm(params.get('area') || '');
    if (query.length > 200 || category.length > 80 || area.length > 160 || (mode && !NEW_WORK_MODES.includes(mode))) fail(400, 'VALIDATION', 'Use valid catalog filters.');
    const terms = query.split(/\s+/).filter(Boolean);
    const rows = this.all(`SELECT s.*, c.description AS company_description FROM services s JOIN companies c ON c.id=s.company_id
      WHERE s.status='published' AND c.status='published' ORDER BY s.seq DESC`).filter(s => this.offered(s));
    const all = rows.map(r => ({ view: this.serviceView(r), companyDescription: r.company_description }));
    const matched = all.filter(({ view: s, companyDescription }) => {
      const text = norm(`${s.title} ${s.description} ${s.category} ${s.companyName} ${companyDescription}`);
      return terms.every(t => text.includes(t)) && (!category || norm(s.category) === category) &&
        (!mode || s.mode === mode) && (!area || s.mode === 'remote' || s.areas.some(a => norm(a) === area));
    });
    const services = matched.map(x => x.view);
    // One public identity per company with a matching service (same eligibility filter), so company results need no extra reads.
    const companies = [...new Map(matched.map(({ view, companyDescription }) => [view.companyId, { id: view.companyId, name: view.companyName, description: companyDescription }])).values()];
    // Map, not {}: raw category text such as "__proto__" or "constructor" must stay an ordinary key.
    const counts = new Map();
    for (const { view } of all) counts.set(view.category, (counts.get(view.category) || 0) + 1);
    return {
      services,
      companies,
      categories: [...counts].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([name, count]) => ({ name, count })),
      areas: [...new Set(all.flatMap(x => x.view.areas))].sort(),
      total: all.length,
    };
  }
  serviceDetail(id) {
    const s = this.publicService(id), company = this.eligible(s.company_id);
    const others = this.all("SELECT * FROM services WHERE company_id=? AND status='published' AND id<>? ORDER BY seq", company.id, s.id).filter(r => this.offered(r)).map(r => this.serviceView(r));
    return { service: this.serviceView(s), company: this.companyView(company), otherServices: others };
  }
  companyDetail(id) {
    const c = uuid(id) ? this.eligible(id) : undefined;
    if (!c) fail(404, 'NOT_FOUND', 'This company is not currently listed.');
    return { company: this.companyView(c), services: this.all("SELECT * FROM services WHERE company_id=? AND status='published' ORDER BY seq", c.id).filter(r => this.offered(r)).map(s => this.serviceView(s)) };
  }

  read(path, u) {
    let m;
    if (path === '/v1/me') return this.me(u);
    if (path === '/v1/company') {
      if (!u.member) fail(404, 'NO_COMPANY', 'This account is not part of a company.');
      return { ...this.companyBundle(this.get('SELECT * FROM companies WHERE id=?', u.member.company_id)), role: u.member.role };
    }
    if (path === '/v1/requests') return { requests: this.visibleRows('requests', u).filter(r => u.ops || this.side(u, r) !== 'operations').map(r => this.summary(u, r)) };
    if (path === '/v1/jobs') return { jobs: this.visibleRows('jobs', u).filter(r => u.ops || this.side(u, r) !== 'operations').map(j => this.jobView(u, j)) };
    if (path === '/v1/notifications') {
      const rows = this.visibleNotifications(u);
      return { notifications: rows.map(n => this.notificationView(n)), unread: rows.filter(n => !n.read_at).length };
    }
    if (path === '/v1/ops') return this.opsQueue(u);
    if ((m = /^\/v1\/requests\/([^/]+)$/.exec(path))) return { request: this.requestView(u, this.requestRow(u, m[1])) };
    if ((m = /^\/v1\/requests\/([^/]+)\/messages$/.exec(path))) {
      this.requestRow(u, m[1]);
      return { messages: this.all('SELECT * FROM messages WHERE request_id=? ORDER BY seq', m[1]).map(row => this.messageView(u, row)), ...this.blocked(u, m[1]) };
    }
    if ((m = /^\/v1\/jobs\/([^/]+)$/.exec(path))) return { job: this.jobView(u, this.jobRow(u, m[1])) };
    fail(404, 'NOT_FOUND', 'This endpoint is unavailable.');
  }
  opsQueue(u) {
    this.requireOps(u);
    return {
      companies: this.all('SELECT * FROM companies ORDER BY created_at DESC').map(c => ({ ...this.companyView(c), provenance: c.provenance,
        // Current eligibility for new assignments, and what they publish, so routing can be informed.
        eligible: !!this.eligible(c.id),
        categories: [...new Set(this.all("SELECT data_json FROM services WHERE company_id=? AND status='published'", c.id).map(s => parse(s).category))].sort(),
        members: this.all('SELECT m.user_id AS userId, u.display_name AS displayName, m.role, m.active, m.revision FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.company_id=?', c.id)
          .map(x => ({ ...x, active: !!x.active })) })),
      requests: this.all('SELECT * FROM requests ORDER BY seq DESC').map(r => this.summary(u, r)),
      issues: this.all("SELECT * FROM jobs WHERE status='issue_open' ORDER BY seq DESC").map(j => this.jobView(u, j)),
      // Private console only: each report is correlated with its request, reporter side, message and messaging state.
      reports: this.all('SELECT * FROM reports ORDER BY created_at DESC').map(rep => {
        const req = this.get('SELECT * FROM requests WHERE id=?', rep.request_id);
        const msg = rep.message_id ? this.get('SELECT text,sender_side,sender_label,created_at FROM messages WHERE id=?', rep.message_id) : null;
        const side = req.customer_id === rep.reporter_id ? 'customer' : 'company';
        return { id: rep.id, requestId: rep.request_id, requestNumber: `R-${1000 + req.seq}`, requestTitle: parse(req).title, companyName: req.company_id ? this.get('SELECT name FROM companies WHERE id=?', req.company_id)?.name ?? null : null,
          reporterSide: side, messageId: rep.message_id, message: msg ? { text: msg.text, senderSide: msg.sender_side, senderLabel: msg.sender_label, createdAt: msg.created_at } : null,
          messagingBlocked: !!this.get('SELECT 1 FROM blocks WHERE request_id=? AND blocked=1', rep.request_id),
          reason: rep.reason, status: rep.status, revision: rep.revision, resolution: rep.resolution, createdAt: rep.created_at };
      }),
      deletionRequests: this.all('SELECT id,user_id AS userId,reason,status,created_at AS createdAt FROM deletion_requests').map(d => ({ ...d, activeJobs: this.activeJobs(d.userId) })),
    };
  }

  mutate(method, path, token, b) {
    let m;
    if (method === 'POST' && path === '/v1/company/application') return this.applyCompany(token, b);
    if (method === 'PUT' && path === '/v1/company') return this.editCompany(token, b);
    if (method === 'POST' && path === '/v1/company/services') return this.saveService(token, null, b);
    if (method === 'PUT' && (m = /^\/v1\/company\/services\/([^/]+)$/.exec(path))) return this.saveService(token, m[1], b);
    if (method === 'POST' && path === '/v1/requests') return this.createRequest(token, b);
    if (method === 'POST' && (m = /^\/v1\/requests\/([^/]+)\/(route|decline|withdraw|offers|accept|messages|block|reports)$/.exec(path))) return this.requestCommand(token, m[1], m[2], b);
    if (method === 'POST' && (m = /^\/v1\/jobs\/([^/]+)\/actions$/.exec(path))) return this.jobCommand(token, m[1], b);
    if (method === 'POST' && (m = /^\/v1\/jobs\/([^/]+)\/payment\/(request|checkout|cancel)$/.exec(path))) return this.payments.command(token, m[1], m[2], b);
    if (method === 'POST' && (m = /^\/v1\/ops\/companies\/([^/]+)\/status$/.exec(path))) return this.companyStatus(token, m[1], b);
    if (method === 'POST' && (m = /^\/v1\/ops\/memberships\/([^/]+)\/status$/.exec(path))) return this.membershipStatus(token, m[1], b);
    if (method === 'POST' && (m = /^\/v1\/ops\/reports\/([^/]+)\/resolve$/.exec(path))) return this.resolveReport(token, m[1], b);
    if (method === 'PUT' && path === '/v1/account') return this.saveAccount(token, b);
    if (method === 'POST' && path === '/v1/account/deletion') return this.requestDeletion(token, b);
    if (method === 'POST' && path === '/v1/notifications/read-all') return this.readAll(token, b);
    if (method === 'POST' && (m = /^\/v1\/notifications\/([^/]+)\/read$/.exec(path))) return this.readNotification(token, m[1], b);
    this.auth(token);
    fail(404, 'NOT_FOUND', 'This endpoint is unavailable.');
  }

  // ── Company ────────────────────────────────────────────────────────────
  applyCompany(token, b) {
    check(b, { ...command, name: str(120), description: str(2000) });
    return this.execute(token, 'company', 'apply_company', b, u => u, u => {
      if (u.member) fail(409, 'STATE_CONFLICT', 'This account already belongs to a company.');
      if (u.ops) fail(409, 'STATE_CONFLICT', 'Paid operations accounts cannot apply as a company.');
      const id = randomUUID();
      this.run("INSERT INTO companies(id,name,description,status,revision,created_at) VALUES(?,?,?,'pending',1,?)", id, b.name.trim(), b.description.trim(), this.time());
      this.run(`INSERT INTO memberships(user_id,company_id,role,active,revision) VALUES(?,?,'owner',1,1)
        ON CONFLICT(user_id) DO UPDATE SET company_id=excluded.company_id, role='owner', active=1, revision=memberships.revision+1`, u.id, id);
      this.event(u, 'company', 'company', id, 'application', 'Company application submitted for review.', { companyId: id });
      return { ...this.companyBundle(this.get('SELECT * FROM companies WHERE id=?', id)), role: 'owner' };
    });
  }
  editCompany(token, b) {
    check(b, { ...update, name: str(120), description: str(2000) });
    return this.execute(token, 'company', 'edit_company', b, u => this.companyOwner(u), (u, c) => {
      this.expect(c, b.expectedRevision);
      this.run('UPDATE companies SET name=?,description=?,revision=revision+1 WHERE id=?', b.name.trim(), b.description.trim(), c.id);
      this.event(u, 'company', 'company', c.id, 'profile_updated', 'Company profile updated.', { companyId: c.id });
      return { ...this.companyBundle(this.get('SELECT * FROM companies WHERE id=?', c.id)), role: 'owner' };
    });
  }
  saveService(token, id, b) {
    check(b, id ? { ...update, ...serviceFields, status: one('draft', 'published', 'paused') } : { ...command, ...serviceFields });
    if (b.mode !== 'remote' && !b.areas.length) fail(400, 'VALIDATION', 'Add at least one area you cover for this service.');
    return this.execute(token, id || 'services', id ? 'edit_service' : 'create_service', b, u => {
      const c = this.companyOwner(u);
      const s = id ? (uuid(id) && this.get('SELECT * FROM services WHERE id=? AND company_id=?', id, c.id)) : null;
      if (id && !s) fail(404, 'NOT_FOUND', 'This service is not part of your company.');
      return { c, s };
    }, (u, { c, s }) => {
      if (s) this.expect(s, b.expectedRevision);
      if (b.status === 'published') this.requireEligible(c.id);
      const data = { title: b.title.trim(), description: b.description.trim(), category: b.category.trim(), mode: b.mode, areas: b.mode === 'remote' ? [] : b.areas.map(a => a.trim()) };
      const serviceId = id || randomUUID();
      if (s) this.run('UPDATE services SET data_json=?,status=?,revision=revision+1,updated_at=? WHERE id=?', JSON.stringify(data), b.status, this.time(), id);
      else this.run("INSERT INTO services(id,company_id,data_json,status,revision,updated_at) VALUES(?,?,?,'draft',1,?)", serviceId, c.id, JSON.stringify(data), this.time());
      const verb = !s ? 'created as a draft' : s.status !== b.status ? `set to ${b.status}` : 'updated';
      this.event(u, 'company', 'company', c.id, 'service_saved', `Service “${data.title}” ${verb}.`, { companyId: c.id });
      return { service: this.serviceView(this.get('SELECT * FROM services WHERE id=?', serviceId)) };
    });
  }
  companyStatus(token, id, b) {
    check(b, { ...update, status: one('published', 'suspended'), reason: str(2000) });
    return this.execute(token, id, 'company_status', b, u => {
      this.requireOps(u);
      const c = uuid(id) && this.get('SELECT * FROM companies WHERE id=?', id);
      if (!c) fail(404, 'NOT_FOUND', 'Company not found.');
      return c;
    }, (u, c) => {
      this.expect(c, b.expectedRevision);
      if (c.status === b.status) fail(409, 'STATE_CONFLICT', `This company is already ${b.status}.`);
      this.run('UPDATE companies SET status=?,revision=revision+1 WHERE id=?', b.status, id);
      const text = b.status === 'published' ? (c.status === 'pending' ? 'Company approved by Paid operations.' : 'Company reinstated by Paid operations.') : 'Company suspended by Paid operations.';
      this.event(u, 'operations', 'company', id, 'status_changed', text, { note: b.reason.trim(), from: c.status, to: b.status });
      return { company: this.companyView(this.get('SELECT * FROM companies WHERE id=?', id)) };
    });
  }
  membershipStatus(token, userId, b) {
    check(b, { ...update, active: bool, reason: str(2000) });
    return this.execute(token, userId, 'membership_status', b, u => {
      this.requireOps(u);
      const mem = uuid(userId) && this.get('SELECT * FROM memberships WHERE user_id=?', userId);
      if (!mem) fail(404, 'NOT_FOUND', 'Membership not found.');
      return mem;
    }, (u, mem) => {
      this.expect(mem, b.expectedRevision);
      if (!!mem.active === b.active) fail(409, 'STATE_CONFLICT', 'The membership already has this status.');
      this.run('UPDATE memberships SET active=?,revision=revision+1 WHERE user_id=?', Number(b.active), userId);
      this.event(u, 'operations', 'company', mem.company_id, 'membership_changed', b.active ? 'Company membership restored.' : 'Company membership revoked.', { note: b.reason.trim() });
      const next = this.get('SELECT * FROM memberships WHERE user_id=?', userId);
      return { membership: { userId, companyId: next.company_id, role: next.role, active: !!next.active, revision: next.revision } };
    });
  }

  // ── Requests ───────────────────────────────────────────────────────────
  createRequest(token, b) {
    check(b, requestFields);
    if (b.mode !== 'remote' && !b.area.trim()) fail(400, 'VALIDATION', 'Add the area where the service is needed.');
    return this.execute(token, 'requests', 'create_request', b, u => {
      if (u.ops) fail(403, 'FORBIDDEN', 'Paid operations accounts cannot submit customer requests.');
    }, u => {
      let service = null, companyId = null;
      if (b.serviceId) {
        const row = this.publicService(b.serviceId);
        service = this.serviceView(row); companyId = row.company_id;
        const areaOk = b.mode === 'remote' || service.areas.some(a => a.toLowerCase() === b.area.trim().toLowerCase());
        if (service.mode !== b.mode || service.category.toLowerCase() !== b.category.trim().toLowerCase() || !areaOk) fail(409, 'SERVICE_CHANGED', 'This service’s mode, category or coverage no longer matches. Review the service again.');
        if (u.member?.company_id === companyId) fail(409, 'OWN_COMPANY', 'You can’t request a service from your own company.');
      }
      const id = randomUUID(), now = this.time();
      const data = { title: b.title.trim(), details: b.details.trim(), category: b.category.trim(), mode: b.mode, area: b.mode === 'remote' ? '' : b.area.trim(), preferredWindow: b.preferredWindow.trim(), serviceSnapshot: service };
      this.run('INSERT INTO requests(id,customer_id,company_id,data_json,status,revision,created_at,updated_at) VALUES(?,?,?,?,?,1,?,?)', id, u.id, companyId, JSON.stringify(data), companyId ? 'with_company' : 'submitted', now, now);
      this.event(u, 'customer', 'request', id, 'submitted', companyId ? `Request sent to ${service.companyName}.` : 'Request sent to Paid to find a suitable company.', { to: companyId ? 'with_company' : 'submitted' });
      const r = this.get('SELECT * FROM requests WHERE id=?', id);
      this.notify(u, r, 'New request', `“${data.title}” is ready for review.`);
      return { request: this.requestView(u, r) };
    });
  }
  requestCommand(token, id, action, b) {
    const fields = {
      route: { ...update, companyId: uuid }, decline: { ...update, reason: str(2000) }, withdraw: { ...update, reason: str(2000, true) },
      offers: offerFields, accept: acceptFields, messages: { ...command, text: str(2000) }, block: { ...command, blocked: bool },
      reports: { ...command, messageId: v => v === null || uuid(v), reason: str(2000) },
    };
    check(b, fields[action]);
    const actionName = { messages: 'send_message', reports: 'report' }[action] || action;
    const needs = { route: 'operations', decline: 'company', offers: 'company', accept: 'customer', withdraw: 'customer' };
    return this.execute(token, id, actionName, b, u => {
      const r = this.requestRow(u, id), side = this.side(u, r);
      if (action === 'route') this.requireOps(u);
      else if (needs[action] && side !== needs[action]) fail(403, 'FORBIDDEN', `Only the request’s ${needs[action]} can do this.`);
      else if (!needs[action] && side === 'operations') fail(403, 'FORBIDDEN', 'Paid operations can review conversations but cannot act as a participant.');
      return r;
    }, (u, r) => {
      const side = action === 'route' ? 'operations' : this.side(u, r), d = parse(r);
      if ('expectedRevision' in b) this.expect(r, b.expectedRevision);
      const setStatus = status => this.run('UPDATE requests SET status=?,revision=revision+1,updated_at=? WHERE id=?', status, this.time(), id);
      const ev = (kind, text, opts = {}) => this.event(u, side, 'request', id, kind, text, { companyId: r.company_id, from: r.status, ...opts });
      if (action === 'route') {
        if (r.status !== 'submitted') fail(409, 'STATE_CONFLICT', 'This request already has a company.');
        this.requireEligible(b.companyId);
        if (this.get('SELECT 1 FROM memberships WHERE user_id=? AND company_id=? AND active=1', r.customer_id, b.companyId)) fail(409, 'OWN_COMPANY', 'A request cannot be routed to the customer’s own company.');
        this.run("UPDATE requests SET company_id=?,status='with_company',revision=revision+1,updated_at=? WHERE id=?", b.companyId, this.time(), id);
        const name = this.get('SELECT name FROM companies WHERE id=?', b.companyId).name;
        ev('routed', `Paid matched this request with ${name}.`, { to: 'with_company' });
      } else if (action === 'decline') {
        // Not one of the suspended-company safety paths (cancellation, issues, reports).
        this.requireEligible(r.company_id);
        if (!['with_company', 'offer_available'].includes(r.status)) fail(409, 'STATE_CONFLICT', 'Only an open request can be declined.');
        setStatus('declined'); ev('declined', 'The company declined this request.', { note: b.reason.trim(), to: 'declined' });
      } else if (action === 'withdraw') {
        if (!OPEN_REQUEST.includes(r.status)) fail(409, 'STATE_CONFLICT', 'Only an open request can be withdrawn.');
        setStatus('withdrawn'); ev('withdrawn', 'The customer withdrew this request.', { note: b.reason.trim() || null, to: 'withdrawn' });
      } else if (action === 'offers') {
        this.requireEligible(r.company_id);
        if (!['with_company', 'offer_available'].includes(r.status)) fail(409, 'STATE_CONFLICT', 'This request can’t receive a new offer.');
        const until = Date.parse(b.validUntil);
        if (until <= this.clock()) fail(409, 'OFFER_EXPIRED', 'Choose an offer expiry in the future.');
        if (until > this.clock() + MAX_OFFER_MS) fail(400, 'VALIDATION', 'Offers can stay open for up to 60 days.');
        const version = (this.latestOffer(id)?.version || 0) + 1, company = this.get('SELECT name FROM companies WHERE id=?', r.company_id);
        const offer = { id: randomUUID(), number: `O-${1000 + r.seq}-v${version}`, version, companyName: company.name, scope: b.scope.trim(), exclusions: b.exclusions.trim(),
          priceCents: b.priceCents, currency: 'AED', proposedWindow: b.proposedWindow.trim(), validUntil: b.validUntil, issuedAt: this.time() };
        const snapshot = canonical(offer);
        this.run('INSERT INTO offers(id,request_id,company_id,version,snapshot_json,digest) VALUES(?,?,?,?,?,?)', offer.id, id, r.company_id, version, snapshot, sha(snapshot));
        setStatus('offer_available');
        ev('offer_sent', version === 1 ? 'The company sent an offer.' : `The company replaced its offer with version ${version}.`, { to: 'offer_available' });
      } else if (action === 'accept') {
        if (r.status !== 'offer_available' || this.get('SELECT id FROM jobs WHERE request_id=?', id)) fail(409, 'STATE_CONFLICT', 'This request is no longer open for acceptance.');
        if (u.member?.company_id === r.company_id) fail(409, 'OWN_COMPANY', 'You can’t accept an offer from your own company.');
        const saved = this.latestOffer(id);
        if (!saved || saved.id !== b.offerId || saved.version !== b.offerVersion || saved.digest !== b.offerDigest) fail(409, 'OFFER_CONFLICT', 'The offer changed. Review the current version before accepting.');
        this.requireEligible(r.company_id);
        const offer = JSON.parse(saved.snapshot_json);
        if (Date.parse(offer.validUntil) <= this.clock()) fail(409, 'OFFER_EXPIRED', 'This offer has expired. No agreement was made.');
        const jobId = randomUUID(), at = this.time();
        const agreement = { title: d.title, requestedDetails: d.details, mode: d.mode, area: d.area, offer, offerDigest: saved.digest };
        this.run("INSERT INTO jobs(id,request_id,customer_id,company_id,agreement_json,lifecycle_json,status,revision,accepted_at,updated_at) VALUES(?,?,?,?,?,?,'agreed',1,?,?)",
          jobId, id, r.customer_id, r.company_id, JSON.stringify(agreement), JSON.stringify({ arrangement: null }), at, at);
        setStatus('accepted');
        ev('offer_accepted', `The customer accepted offer version ${offer.version}.`, { to: 'accepted' });
        this.event(u, 'customer', 'job', jobId, 'agreed', `Agreement made on offer ${offer.number}. Arrangements are next. Accepting didn’t charge the customer.`, { to: 'agreed' });
      } else if (action === 'messages') {
        if (side === 'company') this.requireEligible(r.company_id);
        if (['declined', 'withdrawn'].includes(r.status)) fail(409, 'REQUEST_CLOSED', 'This request is closed. Its history stays available.');
        if (this.blocked(u, id).blocked) fail(409, 'BLOCKED', 'Messaging is paused on this request. History and reporting stay available.');
        const messageId = randomUUID();
        this.run('INSERT INTO messages(id,request_id,sender_id,sender_side,sender_label,text,created_at) VALUES(?,?,?,?,?,?,?)', messageId, id, u.id, side, this.actorLabel(u, side, r.company_id), b.text.trim(), this.time());
        this.notify(u, r, 'New message', `New message about “${d.title}”.`);
        return { message: this.messageView(u, this.get('SELECT * FROM messages WHERE id=?', messageId)) };
      } else if (action === 'block') {
        this.run('INSERT INTO blocks(request_id,user_id,blocked) VALUES(?,?,?) ON CONFLICT(request_id,user_id) DO UPDATE SET blocked=excluded.blocked', id, u.id, Number(b.blocked));
        this.event(u, side, 'safety', id, 'messaging_block_changed', b.blocked ? 'A participant paused messaging.' : 'A participant resumed messaging.', { companyId: r.company_id });
        return this.blocked(u, id);
      } else if (action === 'reports') {
        if (b.messageId && !this.get('SELECT id FROM messages WHERE id=? AND request_id=?', b.messageId, id)) fail(404, 'NOT_FOUND', 'This message is not part of this request.');
        const reportId = randomUUID();
        this.run("INSERT INTO reports(id,request_id,message_id,reporter_id,reason,status,revision,created_at) VALUES(?,?,?,?,?,'open',1,?)", reportId, id, b.messageId, u.id, b.reason.trim(), this.time());
        this.event(u, side, 'report', reportId, 'reported', 'A participant reported a safety concern.', { companyId: r.company_id });
        return { report: { id: reportId, status: 'open' } };
      }
      const updated = this.get('SELECT * FROM requests WHERE id=?', id), job = this.get('SELECT id FROM jobs WHERE request_id=?', id);
      const titles = { route: 'Request matched', decline: 'Request declined', withdraw: 'Request withdrawn', offers: 'New offer', accept: 'Offer accepted' };
      this.notify(u, updated, titles[action], `Open “${d.title}” to see what changed.`, job?.id || null);
      return { request: this.requestView(u, updated) };
    });
  }

  // ── Jobs ───────────────────────────────────────────────────────────────
  jobCommand(token, id, b) {
    check(b, { ...update, type: one(...JOB_ACTIONS) }, { window: str(240), note: str(2000, true), outcome: one('resumed', 'completed', 'cancelled') });
    const needsNote = ['request_cancellation', 'raise_issue', 'resolve_issue'].includes(b.type);
    if ((b.type !== 'propose_arrangement' && 'window' in b) || (b.type !== 'resolve_issue' && 'outcome' in b) ||
        (b.type === 'propose_arrangement' && !b.window?.trim()) || (needsNote && !b.note?.trim()) || (b.type === 'resolve_issue' && !b.outcome)) {
      fail(400, 'VALIDATION', 'Supply only the fields this job action needs.');
    }
    return this.execute(token, id, `job:${b.type}`, b, u => {
      const j = this.jobRow(u, id), side = this.side(u, j);
      if (b.type === 'resolve_issue') this.requireOps(u);
      else if (side === 'operations') fail(403, 'FORBIDDEN', 'Paid operations cannot act as a job participant.');
      return j;
    }, (u, j) => {
      this.expect(j, b.expectedRevision);
      const side = b.type === 'resolve_issue' ? 'operations' : this.side(u, j), life = JSON.parse(j.lifecycle_json), from = j.status, note = b.note?.trim() || null;
      if (!SAFE_JOB_ACTIONS.has(b.type)) this.requireEligible(j.company_id);
      const deny = () => fail(409, 'STATE_CONFLICT', 'That step isn’t available for this job right now.');
      const need = (states, role) => { if (!states.includes(from) || (role && side !== role)) deny(); };
      let status, text;
      switch (b.type) {
        case 'propose_arrangement':
          need(['agreed', 'arrangements_proposed', 'scheduled']);
          life.arrangement = { window: b.window.trim(), note: note || '', proposedBy: side, proposedAt: this.time(), confirmedAt: null };
          status = 'arrangements_proposed'; text = from === 'scheduled' ? 'New arrangements proposed; the earlier confirmation no longer applies.' : 'Arrangements proposed.';
          break;
        case 'confirm_arrangement':
          need(['arrangements_proposed']);
          if (life.arrangement.proposedBy === side) fail(403, 'FORBIDDEN', 'The other party needs to confirm these arrangements.');
          life.arrangement.confirmedAt = this.time(); status = 'scheduled'; text = 'Arrangements confirmed.';
          break;
        case 'start': need(['scheduled'], 'company'); status = 'in_progress'; text = 'Work started.'; break;
        case 'report_completion': need(['in_progress'], 'company'); status = 'completion_reported'; text = 'The company reported the work as complete.'; break;
        case 'confirm_completion': need(['completion_reported'], 'customer'); status = 'completed'; text = 'The customer confirmed the work is complete.'; break;
        case 'request_cancellation':
          if (['completed', 'cancelled', 'cancellation_requested', 'issue_open'].includes(from)) deny();
          life.previousStatus = from; life.cancellationRequestedBy = side; status = 'cancellation_requested'; text = 'Cancellation requested. The other party needs to agree.';
          break;
        case 'withdraw_cancellation':
          need(['cancellation_requested']);
          if (life.cancellationRequestedBy !== side) fail(403, 'FORBIDDEN', 'Only the party who asked to cancel can withdraw that request.');
          status = life.previousStatus; life.previousStatus = null; life.cancellationRequestedBy = null; text = 'Cancellation request withdrawn.';
          break;
        case 'confirm_cancellation':
          need(['cancellation_requested']);
          if (life.cancellationRequestedBy === side) fail(403, 'FORBIDDEN', 'The other party needs to agree to cancel.');
          status = 'cancelled'; text = 'Both parties agreed to cancel this job.';
          break;
        case 'raise_issue':
          if (['cancelled', 'issue_open', 'cancellation_requested'].includes(from)) deny();
          life.previousStatus = from; life.issueRaisedBy = side; status = 'issue_open'; text = 'An issue was raised for Paid operations to review.';
          break;
        case 'resolve_issue':
          need(['issue_open']);
          status = b.outcome === 'resumed' ? life.previousStatus : b.outcome;
          text = { resumed: 'Paid operations resolved the issue; the job continues.', completed: 'Paid operations resolved the issue as completed.', cancelled: 'Paid operations resolved the issue by cancelling the job.' }[b.outcome];
          life.previousStatus = null; life.issueRaisedBy = null; life.cancellationRequestedBy = null;
          break;
      }
      this.run('UPDATE jobs SET lifecycle_json=?,status=?,revision=revision+1,updated_at=? WHERE id=?', JSON.stringify(life), status, this.time(), id);
      if (from === 'completed' && status !== 'completed') this.payments.jobLeftCompleted(id);
      this.event(u, side, 'job', id, b.type, text, { note: b.type === 'propose_arrangement' ? `${b.window.trim()}${note ? ` — ${note}` : ''}` : note, from, to: status, companyId: j.company_id });
      const request = this.get('SELECT * FROM requests WHERE id=?', j.request_id);
      this.notify(u, request, 'Job update', `${parse(request).title}: ${STATUS_WORDS[status]}.`, id);
      return { job: this.jobView(u, this.get('SELECT * FROM jobs WHERE id=?', id)) };
    });
  }

  // ── Safety, account, notifications ─────────────────────────────────────
  resolveReport(token, id, b) {
    check(b, { ...update, resolution: str(2000) });
    return this.execute(token, id, 'resolve_report', b, u => {
      this.requireOps(u);
      const r = uuid(id) && this.get('SELECT * FROM reports WHERE id=?', id);
      if (!r) fail(404, 'NOT_FOUND', 'Report not found.');
      return r;
    }, (u, r) => {
      this.expect(r, b.expectedRevision);
      if (r.status !== 'open') fail(409, 'STATE_CONFLICT', 'This report is already resolved.');
      this.run("UPDATE reports SET status='resolved',resolution=?,revision=revision+1 WHERE id=?", b.resolution.trim(), id);
      this.event(u, 'operations', 'report', id, 'resolved', 'Report resolved by Paid operations.', { note: b.resolution.trim() });
      return { report: { id, status: 'resolved', revision: r.revision + 1, resolution: b.resolution.trim() } };
    });
  }
  saveAccount(token, b) {
    check(b, { ...command, displayName: str(120), notificationsEnabled: bool });
    return this.execute(token, 'account', 'account', b, u => u, u => {
      this.run('UPDATE users SET display_name=?,notifications_enabled=? WHERE id=?', b.displayName.trim(), Number(b.notificationsEnabled), u.id);
      return this.me(this.user(u.id));
    });
  }
  requestDeletion(token, b) {
    check(b, { ...command, reason: str(2000, true) });
    return this.execute(token, 'account', 'deletion', b, u => u, u => {
      let r = this.get("SELECT * FROM deletion_requests WHERE user_id=? AND status='pending_review'", u.id);
      if (!r) {
        const id = randomUUID();
        this.run("INSERT INTO deletion_requests(id,user_id,reason,status,created_at) VALUES(?,?,?,'pending_review',?)", id, u.id, b.reason.trim(), this.time());
        r = this.get('SELECT * FROM deletion_requests WHERE id=?', id);
        this.event(u, 'customer', 'account', u.id, 'deletion_requested', 'Account deletion requested for review.');
      }
      return { deletionRequest: { id: r.id, status: r.status, createdAt: r.created_at }, activeJobs: this.activeJobs(u.id) };
    });
  }
  readNotification(token, id, b) {
    check(b, command);
    return this.execute(token, id, 'read_notification', b, u => {
      if (!uuid(id) || !this.visibleNotifications(u, id).length) fail(404, 'NOT_FOUND', 'Notification unavailable.');
    }, () => ({ notification: this.notificationView(this.get('UPDATE notifications SET read_at=coalesce(read_at,?) WHERE id=? RETURNING *', this.time(), id)) }));
  }
  readAll(token, b) {
    check(b, command);
    return this.execute(token, 'notifications', 'read_all', b, u => u, u => {
      const ids = this.visibleNotifications(u).filter(n => !n.read_at).map(n => n.id);
      for (const nid of ids) this.run('UPDATE notifications SET read_at=? WHERE id=? AND read_at IS NULL', this.time(), nid);
      return { marked: ids.length };
    });
  }
}
