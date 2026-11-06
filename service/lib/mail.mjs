// Mail boundary for account messages (verification and password reset).
//
// Three transports, chosen only by validated runtime configuration:
//   memory  – tests: messages kept in an array.
//   sink    – development only: each message is a JSON file in a restricted,
//             task-owned outbox directory outside every static web root. The
//             link (which carries the token) is written to that file and
//             nowhere else: not to the console, not to the server log.
//   resend  – staging/production candidate: one HTTPS POST per message to the
//             Resend API with a server-side key. No tracking, text only. The
//             transport is injectable, so the request shape is verified in
//             tests without any network access or account.
// Every message is plain text, addressed to exactly one recipient, and carries
// no click/open tracking. The sink is refused outside development by runtime.mjs.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

export const RESEND_ENDPOINT = 'https://api.resend.com/emails';

export function memoryMailer() {
  const messages = [];
  return { kind: 'memory', messages, async send(message) { messages.push(validate(message)); return { id: `mem_${messages.length}` }; } };
}

/** `dir` must already be validated by runtime.mjs (real directory, no links, outside web roots). */
export function sinkMailer(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return {
    kind: 'sink', dir,
    async send(message) {
      const m = validate(message);
      const id = `${Date.now()}-${randomUUID()}`;
      // wx: never overwrite; 0o600: owner-only where the filesystem honours modes.
      writeFileSync(join(dir, `${id}.json`), JSON.stringify({ id, at: new Date().toISOString(), ...m }, null, 2), { mode: 0o600, flag: 'wx' });
      return { id };
    },
  };
}

/**
 * Resend adapter. `transport` defaults to fetch; tests inject a recorder. The key
 * is held in a closure and never appears in the returned object or in errors.
 */
export function resendMailer({ apiKey, from, transport = globalThis.fetch, timeoutMs = 10_000 }) {
  if (typeof apiKey !== 'string' || !/^re_[A-Za-z0-9_]{8,}$/.test(apiKey)) throw new Error('Resend API key missing or malformed.');
  if (typeof from !== 'string' || !/^[^<>\s]+@[^<>\s]+\.[^<>\s]+$|^[^<>]+ <[^<>\s]+@[^<>\s]+\.[^<>\s]+>$/.test(from)) throw new Error('Mail sender (from) missing or malformed.');
  if (typeof transport !== 'function') throw new Error('Mail transport missing.');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60_000) throw new Error('Mail timeout must be 1–60000 ms.');
  return {
    kind: 'resend', from, timeoutMs,
    // Bounded: one attempt, aborted after timeoutMs. Failures are reported generically — never the key,
    // the provider's response body or the message (whose link carries the token).
    async send(message) {
      const m = validate(message);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      // One deadline covers the request, the headers and the body: a stalled body is a failed delivery, never "unknown".
      try {
        let response;
        try {
          response = await transport(RESEND_ENDPOINT, {
            method: 'POST',
            headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ from, to: [m.to], subject: m.subject, text: m.text }),
            signal: controller.signal,
          });
        } catch {
          throw new Error(controller.signal.aborted ? `Mail provider did not answer within ${timeoutMs} ms.` : 'Mail provider could not be reached.');
        }
        if (!response || !response.ok) throw new Error(`Mail provider refused the message (${Number.isInteger(response?.status) ? response.status : 'no response'}).`);
        let data;
        try { data = await response.json(); }
        catch { throw new Error(controller.signal.aborted ? `Mail provider did not finish answering within ${timeoutMs} ms.` : 'Mail provider answered without a readable confirmation.'); }
        if (typeof data?.id !== 'string') throw new Error('Mail provider answered without a message id.');
        return { id: data.id };
      } finally { clearTimeout(timer); }
    },
  };
}

function validate(message) {
  const { to, subject, text } = message || {};
  if (typeof to !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to) || to.length > 254) throw new Error('Mail recipient invalid.');
  if (typeof subject !== 'string' || !subject.trim() || subject.length > 200 || /[\r\n]/.test(subject)) throw new Error('Mail subject invalid.');
  if (typeof text !== 'string' || !text.trim() || text.length > 10_000) throw new Error('Mail body invalid.');
  return { to, subject, text };
}

// ── Account message templates (plain text; the link is the only variable part) ──
export function verificationMessage({ to, displayName, link, hours }) {
  return { to, subject: 'Confirm your email for Paid',
    text: `Hi ${displayName},\n\nConfirm this email address to start using your Paid account:\n\n${link}\n\nThe link works once and expires in ${hours} hours. If you did not create a Paid account, you can ignore this message.\n\nPaid` };
}
export function resetMessage({ to, displayName, link, minutes }) {
  return { to, subject: 'Reset your Paid password',
    text: `Hi ${displayName},\n\nSomeone asked to reset the password for this Paid account. If that was you, choose a new password here:\n\n${link}\n\nThe link works once and expires in ${minutes} minutes. If you did not ask for this, you can ignore this message; your password has not changed.\n\nPaid` };
}
