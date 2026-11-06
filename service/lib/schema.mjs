// Rebuild namespace schema. A database created by this file is marked with
// namespace 'paid-rebuild'; opening any other Paid database is refused so the
// older lab/service/QA datasets can never be migrated or written by accident.
export const NAMESPACE = 'paid-rebuild';
export const SCHEMA_VERSION = 1;
/** SQLite header application_id stamped on every rebuild database ("PdRb"). */
export const APPLICATION_ID = 0x50645262;

export const schema = `
PRAGMA foreign_keys=ON;
PRAGMA journal_mode=WAL;
PRAGMA busy_timeout=5000;
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL, password_hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1, notifications_enabled INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS operations_grants(user_id TEXT PRIMARY KEY REFERENCES users(id), active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS companies(id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','published','suspended')), revision INTEGER NOT NULL,
  provenance TEXT NOT NULL DEFAULT 'application', created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS memberships(user_id TEXT PRIMARY KEY REFERENCES users(id), company_id TEXT NOT NULL REFERENCES companies(id),
  role TEXT NOT NULL CHECK(role IN ('owner','member')), active INTEGER NOT NULL DEFAULT 1, revision INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS services(seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, company_id TEXT NOT NULL REFERENCES companies(id),
  data_json TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('draft','published','paused')), revision INTEGER NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS requests(seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, customer_id TEXT NOT NULL REFERENCES users(id),
  company_id TEXT REFERENCES companies(id), data_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('submitted','with_company','offer_available','accepted','declined','withdrawn')),
  revision INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS request_customer ON requests(customer_id);
CREATE INDEX IF NOT EXISTS request_company ON requests(company_id);
CREATE TABLE IF NOT EXISTS offers(id TEXT PRIMARY KEY, request_id TEXT NOT NULL REFERENCES requests(id), company_id TEXT NOT NULL REFERENCES companies(id),
  version INTEGER NOT NULL, snapshot_json TEXT NOT NULL, digest TEXT NOT NULL, UNIQUE(request_id, version));
CREATE TRIGGER IF NOT EXISTS immutable_offer BEFORE UPDATE ON offers BEGIN SELECT RAISE(ABORT, 'Immutable offer'); END;
CREATE TRIGGER IF NOT EXISTS undeletable_offer BEFORE DELETE ON offers BEGIN SELECT RAISE(ABORT, 'Immutable offer'); END;
CREATE TABLE IF NOT EXISTS jobs(seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, request_id TEXT NOT NULL UNIQUE REFERENCES requests(id),
  customer_id TEXT NOT NULL REFERENCES users(id), company_id TEXT NOT NULL REFERENCES companies(id), agreement_json TEXT NOT NULL,
  lifecycle_json TEXT NOT NULL, status TEXT NOT NULL, revision INTEGER NOT NULL, accepted_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TRIGGER IF NOT EXISTS immutable_agreement BEFORE UPDATE OF agreement_json, request_id, customer_id, company_id, accepted_at ON jobs
  BEGIN SELECT RAISE(ABORT, 'Immutable agreement'); END;
CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY AUTOINCREMENT, resource_kind TEXT NOT NULL, resource_id TEXT NOT NULL, kind TEXT NOT NULL,
  text TEXT NOT NULL, note TEXT, from_status TEXT, to_status TEXT, actor_id TEXT NOT NULL REFERENCES users(id), actor_side TEXT NOT NULL,
  actor_label TEXT NOT NULL, at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS event_resource ON events(resource_kind, resource_id);
CREATE TABLE IF NOT EXISTS receipts(user_id TEXT NOT NULL REFERENCES users(id), resource TEXT NOT NULL, action TEXT NOT NULL, command_id TEXT NOT NULL,
  payload_hash TEXT NOT NULL, expected_revision INTEGER, response_json TEXT NOT NULL, status_code INTEGER NOT NULL, at TEXT NOT NULL,
  PRIMARY KEY(user_id, resource, action, command_id));
CREATE TRIGGER IF NOT EXISTS immutable_receipt BEFORE UPDATE ON receipts BEGIN SELECT RAISE(ABORT, 'Immutable receipt'); END;
CREATE TABLE IF NOT EXISTS messages(seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, request_id TEXT NOT NULL REFERENCES requests(id),
  sender_id TEXT NOT NULL REFERENCES users(id), sender_side TEXT NOT NULL, sender_label TEXT NOT NULL, text TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS message_request ON messages(request_id);
CREATE TABLE IF NOT EXISTS blocks(request_id TEXT NOT NULL REFERENCES requests(id), user_id TEXT NOT NULL REFERENCES users(id), blocked INTEGER NOT NULL,
  PRIMARY KEY(request_id, user_id));
CREATE TABLE IF NOT EXISTS reports(id TEXT PRIMARY KEY, request_id TEXT NOT NULL REFERENCES requests(id), message_id TEXT REFERENCES messages(id),
  reporter_id TEXT NOT NULL REFERENCES users(id), reason TEXT NOT NULL, status TEXT NOT NULL, revision INTEGER NOT NULL, resolution TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS deletion_requests(id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), reason TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS notifications(id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), title TEXT NOT NULL, body TEXT NOT NULL,
  request_id TEXT, job_id TEXT, created_at TEXT NOT NULL, read_at TEXT);
CREATE INDEX IF NOT EXISTS notification_user ON notifications(user_id);
CREATE TABLE IF NOT EXISTS bootstrap_flags(name TEXT PRIMARY KEY, created_at TEXT NOT NULL);
`;

/**
 * Migration 2 — company payment request, attempts and shared receipt (additive;
 * existing jobs and fixtures are untouched). A request is one invoice for the
 * whole agreed job; its amount and payee are copied from the immutable
 * agreement and can never change. At most one live attempt per job, and an
 * attempt's outcome is final once the provider reports it. Receipts are
 * immutable. Matching provider events are kept by id so a duplicate is never
 * re-applied; every event received is also logged for diagnostics.
 * test_provider_intents belongs to the local checkout simulator only.
 */
export const PAYMENTS_VERSION = 2;
export const paymentsSchema = `
CREATE TABLE IF NOT EXISTS payment_requests(seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, job_id TEXT NOT NULL UNIQUE REFERENCES jobs(id),
  company_id TEXT NOT NULL REFERENCES companies(id), customer_id TEXT NOT NULL REFERENCES users(id), payee_name TEXT NOT NULL,
  amount_fils INTEGER NOT NULL CHECK(amount_fils > 0), currency TEXT NOT NULL CHECK(currency = 'AED'),
  offer_id TEXT NOT NULL, offer_number TEXT NOT NULL, offer_version INTEGER NOT NULL, offer_digest TEXT NOT NULL,
  requested_by TEXT NOT NULL REFERENCES users(id), status TEXT NOT NULL CHECK(status IN ('open','paid')), created_at TEXT NOT NULL, paid_at TEXT);
CREATE TRIGGER IF NOT EXISTS immutable_payment_request BEFORE UPDATE OF id, job_id, company_id, customer_id, payee_name, amount_fils, currency,
  offer_id, offer_number, offer_version, offer_digest, requested_by, created_at ON payment_requests BEGIN SELECT RAISE(ABORT, 'Immutable payment request'); END;
CREATE TRIGGER IF NOT EXISTS final_payment_request BEFORE UPDATE OF status ON payment_requests WHEN OLD.status = 'paid' BEGIN SELECT RAISE(ABORT, 'Payment request already paid'); END;
CREATE TRIGGER IF NOT EXISTS undeletable_payment_request BEFORE DELETE ON payment_requests BEGIN SELECT RAISE(ABORT, 'Immutable payment request'); END;
CREATE TABLE IF NOT EXISTS payment_attempts(seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, payment_request_id TEXT NOT NULL REFERENCES payment_requests(id),
  job_id TEXT NOT NULL REFERENCES jobs(id), payer_id TEXT NOT NULL REFERENCES users(id), provider TEXT NOT NULL, provider_ref TEXT NOT NULL UNIQUE,
  merchant_id TEXT NOT NULL, reference TEXT NOT NULL, amount_fils INTEGER NOT NULL CHECK(amount_fils > 0), currency TEXT NOT NULL CHECK(currency = 'AED'),
  checkout_session TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('requires_payment','pending','completed','failed','canceled')),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS one_live_attempt ON payment_attempts(job_id) WHERE status IN ('requires_payment','pending','completed');
CREATE TRIGGER IF NOT EXISTS immutable_attempt BEFORE UPDATE OF id, payment_request_id, job_id, payer_id, provider, provider_ref, merchant_id, reference,
  amount_fils, currency, checkout_session, created_at ON payment_attempts BEGIN SELECT RAISE(ABORT, 'Immutable payment attempt'); END;
CREATE TRIGGER IF NOT EXISTS final_attempt BEFORE UPDATE OF status ON payment_attempts WHEN OLD.status IN ('completed','failed','canceled')
  BEGIN SELECT RAISE(ABORT, 'Attempt outcome is final'); END;
CREATE TABLE IF NOT EXISTS payment_receipts(id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, payment_request_id TEXT NOT NULL UNIQUE REFERENCES payment_requests(id),
  attempt_id TEXT NOT NULL UNIQUE REFERENCES payment_attempts(id), job_id TEXT NOT NULL UNIQUE REFERENCES jobs(id), snapshot_json TEXT NOT NULL, confirmed_at TEXT NOT NULL);
CREATE TRIGGER IF NOT EXISTS immutable_payment_receipt BEFORE UPDATE ON payment_receipts BEGIN SELECT RAISE(ABORT, 'Immutable receipt'); END;
CREATE TRIGGER IF NOT EXISTS undeletable_payment_receipt BEFORE DELETE ON payment_receipts BEGIN SELECT RAISE(ABORT, 'Immutable receipt'); END;
CREATE TABLE IF NOT EXISTS payment_provider_events(provider TEXT NOT NULL, event_id TEXT NOT NULL, provider_ref TEXT, status TEXT, outcome TEXT NOT NULL,
  received_at TEXT NOT NULL, PRIMARY KEY(provider, event_id));
-- Every signed event received, whatever happened to it (diagnostics). Only events that matched an
-- attempt (applied or stale) take a dedupe key above, so a rejected input never blocks a later valid one.
CREATE TABLE IF NOT EXISTS payment_event_log(seq INTEGER PRIMARY KEY AUTOINCREMENT, provider TEXT NOT NULL, event_id TEXT NOT NULL, provider_ref TEXT, status TEXT,
  data_hash TEXT NOT NULL, outcome TEXT NOT NULL, received_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS payment_event_log_event ON payment_event_log(provider, event_id);
CREATE TRIGGER IF NOT EXISTS immutable_payment_event_log BEFORE UPDATE ON payment_event_log BEGIN SELECT RAISE(ABORT, 'Immutable event log'); END;
CREATE TRIGGER IF NOT EXISTS undeletable_payment_event_log BEFORE DELETE ON payment_event_log BEGIN SELECT RAISE(ABORT, 'Immutable event log'); END;
CREATE TABLE IF NOT EXISTS test_provider_intents(ref TEXT PRIMARY KEY, session_hash TEXT NOT NULL UNIQUE, merchant_id TEXT NOT NULL, merchant_name TEXT NOT NULL,
  payer_id TEXT NOT NULL, amount_fils INTEGER NOT NULL, currency TEXT NOT NULL, reference TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('requires_payment','pending','completed','failed','canceled')), completes_at INTEGER, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
`;

/**
 * Migration 3 — verified email, recovery and session binding (additive).
 *
 * users:    email_verified_at (NULL until the account confirms a verification
 *           link), credential_version (incremented by every password reset; a
 *           session or a login attempt bound to an older version is void).
 * sessions: id (an opaque, non-secret identifier a client echoes back so a
 *           request prepared under one account can never be executed under
 *           another), transport ('bearer' for native apps, 'cookie' for the web;
 *           a session is only accepted through the transport it was issued
 *           for), credential_version, created_at.
 * account_tokens: single-use, purpose-bound verification and reset tokens. Only
 *           the SHA-256 of the token is stored; the token itself exists in the
 *           e-mail link and nowhere else. consumed_at and superseded_at make the
 *           consumption a single conditional UPDATE (atomic, exactly once).
 * invites:  the private-beta allow-list (reviewed addresses only). Signup in
 *           invite-only mode is refused for any address not listed here.
 *
 * Existing rows: every pre-existing user is treated as verified (their accounts
 * predate verification and are fictional development fixtures), every existing
 * session keeps working as a bearer session at credential version 1.
 */
export const ACCOUNTS_VERSION = 3;
export const accountsSchema = `
CREATE TABLE IF NOT EXISTS account_tokens(token_hash TEXT PRIMARY KEY, purpose TEXT NOT NULL CHECK(purpose IN ('verify_email','reset_password')),
  user_id TEXT NOT NULL REFERENCES users(id), email TEXT NOT NULL, credential_version INTEGER NOT NULL,
  created_at TEXT NOT NULL, expires_at INTEGER NOT NULL, consumed_at TEXT, superseded_at TEXT);
CREATE INDEX IF NOT EXISTS account_token_user ON account_tokens(user_id, purpose);
CREATE TABLE IF NOT EXISTS invites(email TEXT PRIMARY KEY, note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL);
`;
/** Column additions are applied one by one only when missing (SQLite has no ADD COLUMN IF NOT EXISTS). */
export const accountsColumns = [
  ['users', 'email_verified_at', 'TEXT'],
  ['users', 'credential_version', 'INTEGER NOT NULL DEFAULT 1'],
  ['sessions', 'id', 'TEXT'],
  ['sessions', 'transport', "TEXT NOT NULL DEFAULT 'bearer'"],
  ['sessions', 'credential_version', 'INTEGER NOT NULL DEFAULT 1'],
  ['sessions', 'created_at', 'TEXT'],
];
