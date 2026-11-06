import { createHash, randomBytes, scrypt as derive, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { check, str, fail } from './validation.mjs';

const scrypt = promisify(derive);
const PARAMS = 'scrypt:16384:8:1';
export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ── Password policy ──────────────────────────────────────────────────────
// NEW passwords (signup, reset): at least 12 characters, one uppercase letter
// and one special character; at most 128. Characters are Unicode code points
// (an emoji is one character, so eleven of them are not twelve); the 128
// maximum is the input field's bound (UTF-16 units, as the field counts them).
// "Uppercase letter" is any Unicode uppercase letter (\p{Lu}); "special" is any
// Unicode punctuation or symbol (\p{P}, \p{S}) — whitespace, letters and digits
// of any script are not special. Nothing is trimmed or normalised.
// LOGIN keeps the shape existing passwords were created under (12–128 units)
// and never re-checks composition: accounts created before this policy sign in
// unchanged.
export const PASSWORD_MIN = 12, PASSWORD_MAX = 128;
export const PASSWORD_REQUIREMENTS = 'at least 12 characters, one uppercase letter and one special character (such as !, @ or #)';
const UPPERCASE = /\p{Lu}/u, SPECIAL = /[\p{P}\p{S}]/u;
const SPECIAL_RULE = 'one special character (such as !, @ or #)';
const listed = items => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);
/** Unmet requirements of a new password, in the order they are shown; empty when it complies. */
export function newPasswordProblems(value) {
  if (typeof value !== 'string') return ['a password'];
  const problems = [];
  if ([...value].length < PASSWORD_MIN) problems.push(`at least ${PASSWORD_MIN} characters`);
  if (value.length > PASSWORD_MAX) problems.push(`at most ${PASSWORD_MAX} characters`);
  if (!UPPERCASE.test(value)) problems.push('one uppercase letter');
  if (!SPECIAL.test(value)) problems.push(SPECIAL_RULE);
  return problems;
}
export const newPassword = value => newPasswordProblems(value).length === 0;
/** 400 PASSWORD_POLICY naming the unmet requirements, e.g. "Password needs one uppercase letter and one special character (such as !, @ or #)." */
export function requireNewPassword(value) {
  const problems = newPasswordProblems(value);
  if (problems.length) fail(400, 'PASSWORD_POLICY', `Password needs ${listed(problems)}.`);
}
/** Login credential shape only (what every existing account was created with); composition is not re-checked. */
export const loginPassword = v => typeof v === 'string' && v.length >= PASSWORD_MIN && v.length <= PASSWORD_MAX;

export function credentials(input, signup = false) {
  check(input, { email: str(254), password: signup ? v => typeof v === 'string' : loginPassword, ...(signup ? { displayName: str(120) } : {}) });
  if (signup) requireNewPassword(input.password);
  const email = normalizeEmail(input.email);
  if (!EMAIL.test(email)) fail(400, 'VALIDATION', 'Enter a valid email address.');
  return { ...input, email, ...(signup ? { displayName: input.displayName.trim() } : {}) };
}
export const normalizeEmail = v => String(v).trim().toLowerCase();
export async function hashPassword(password) {
  const salt = randomBytes(32).toString('hex');
  const derived = await scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `${PARAMS}:${salt}:${derived.toString('hex')}`;
}
export async function verifyPassword(password, saved) {
  const parts = saved.split(':');
  if (parts.length !== 6 || parts.slice(0, 4).join(':') !== PARAMS || !/^[a-f0-9]{64}$/.test(parts[4]) || !/^[a-f0-9]{128}$/.test(parts[5])) return false;
  const value = await scrypt(password, parts[4], 64, { N: 16384, r: 8, p: 1 });
  return timingSafeEqual(value, Buffer.from(parts[5], 'hex'));
}
/** Equivalent work for an absent account so timing does not reveal registration. */
export const DUMMY_HASH = `${PARAMS}:${'0'.repeat(64)}:${'0'.repeat(128)}`;
export const randomPassword = () => randomBytes(24).toString('base64url');

// ── Single-use account tokens (verification, password reset) ───────────────
// 256 random bits, base64url (43 characters). Only sha256(token) is stored; the
// token appears once, inside the link that is mailed, and is never logged.
export const TOKEN = /^[A-Za-z0-9_-]{43}$/;
export const newToken = () => randomBytes(32).toString('base64url');
export const tokenHash = token => createHash('sha256').update(token).digest('hex');
/** Session secrets stay 64 hex characters (unchanged wire format for native bearer clients). */
export const SESSION_TOKEN = /^[a-f0-9]{64}$/;
export const newSessionToken = () => randomBytes(32).toString('hex');
