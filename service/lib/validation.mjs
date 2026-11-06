import { createHash } from 'node:crypto';

export class ServiceError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
export function fail(status, code, message) { throw new ServiceError(status, code, message); }

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
export const uuid = v => typeof v === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(v);
export const str = (max, optional = false) => v => typeof v === 'string' && v.length <= max && (optional || v.trim().length > 0) && !CONTROL.test(v);
export const one = (...values) => v => values.includes(v);
export const bool = v => typeof v === 'boolean';
export const rev = v => Number.isSafeInteger(v) && v > 0;
/** Every mode a stored record may carry (reads stay truthful for older listings, requests and jobs). */
export const MODES = ['customer_location', 'provider_location', 'remote'];
/** Modes offered for new work. Paid has no premises customers visit, so provider_location is history only. */
export const NEW_WORK_MODES = ['customer_location', 'remote'];
export const modes = one(...NEW_WORK_MODES);
export const areas = v => Array.isArray(v) && v.length <= 20 && v.every(str(160)) && new Set(v.map(x => x.trim().toLowerCase())).size === v.length;
/** Integer fils (1/100 AED). */
export const fils = v => Number.isSafeInteger(v) && v > 0 && v <= 999_999_999;
export const digest = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
// Date.parse first: an impossible calendar value is NaN, and toISOString on it would throw.
export const iso = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v;

/** Strict shape check: unknown keys, missing required keys and bad values all fail. */
export function check(value, required, optional = {}) {
  const ok = value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).every(k => Object.hasOwn(required, k) || Object.hasOwn(optional, k)) &&
    Object.entries(required).every(([k, test]) => Object.hasOwn(value, k) && test(value[k])) &&
    Object.entries(optional).every(([k, test]) => !Object.hasOwn(value, k) || test(value[k]));
  if (!ok) fail(400, 'VALIDATION', 'Check the required fields, values and length limits.');
  return value;
}

export const command = { commandId: uuid };
export const update = { ...command, expectedRevision: rev };
export const serviceFields = { title: str(120), description: str(2000), category: str(80), mode: modes, areas };
export const requestFields = { ...command, serviceId: v => v === null || uuid(v), title: str(120), details: str(4000), category: str(80), mode: modes, area: str(160, true), preferredWindow: str(240) };
export const offerFields = { ...update, scope: str(4000), exclusions: str(2000, true), priceCents: fils, currency: one('AED'), proposedWindow: str(240), validUntil: iso };
export const acceptFields = { ...update, offerId: uuid, offerVersion: rev, offerDigest: digest };

export function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
}
export const sha = value => createHash('sha256').update(value).digest('hex');
export const payloadHash = value => sha(canonical(value));
