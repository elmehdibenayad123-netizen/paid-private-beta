// Runtime configuration: one validated object from the environment, or an
// error that names every problem. Two modes:
//
//   development     loopback only (127.0.0.1), development routes (/dev/*, seed),
//                   local mail sink, payments simulator, http origins.
//   private-staging one public https origin (provider-assigned hostname),
//                   bind 0.0.0.0 behind exactly one trusted TLS proxy, persistent
//                   data directory, Resend mail only, invite-only signup,
//                   no development routes, no payments.
//
// Nothing here reads a request; link origins, cookie attributes and host
// checks all come from this object. Invalid or missing settings fail closed:
// the process does not start.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';
import { assertDatabaseLeaf, databasePath, dataRoot, ownedDirectory, within } from './paths.mjs';
import { resendMailer, sinkMailer } from './mail.mjs';
import { normalizeEmail, EMAIL } from './auth.mjs';

export const MODES = ['development', 'private-staging'];
export const DEFAULT_DEV_ORIGINS = ['http://127.0.0.1:4411', 'http://localhost:4411', 'http://127.0.0.1:8081', 'http://localhost:8081'];
const ORIGIN_HTTPS = /^https:\/\/[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(?::\d{2,5})?$/i;
const ORIGIN_LOCAL = /^http:\/\/(127\.0\.0\.1|localhost)(?::\d{2,5})?$/;

export function loadRuntime(env = process.env, { serviceRoot } = {}) {
  const errors = [];
  const mode = env.PAID_MODE || 'development';
  if (!MODES.includes(mode)) throw new Error(`PAID_MODE must be one of ${MODES.join(', ')} (got ${JSON.stringify(mode)}).`);
  const staging = mode === 'private-staging';
  if (env.NODE_ENV === 'production' && !staging) throw new Error('NODE_ENV=production requires PAID_MODE=private-staging; development mode serves development routes and binds loopback only.');
  const protectedPaths = (env.PAID_PROTECTED_PATHS || '').split(delimiter).map(s => s.trim()).filter(Boolean);

  const port = Number(env.PORT || (staging ? NaN : 4410));
  if (!Number.isInteger(port) || port < 1 || port > 65535) errors.push(staging ? 'PORT must be set by the host to an integer 1–65535.' : 'PORT must be an integer 1–65535.');
  const bind = staging ? (env.PAID_BIND || '0.0.0.0') : '127.0.0.1';
  if (!staging && env.PAID_BIND && env.PAID_BIND !== '127.0.0.1') errors.push('Development binds 127.0.0.1 only (PAID_BIND is ignored unless it is 127.0.0.1).');
  if (staging && !/^(0\.0\.0\.0|::|127\.0\.0\.1)$/.test(bind)) errors.push('PAID_BIND must be 0.0.0.0, :: or 127.0.0.1.');

  let dataDir = null, dbPath = null;
  try {
    if (staging) {
      if (!env.PAID_DATA_DIR || !isAbsolute(env.PAID_DATA_DIR)) throw new Error('PAID_DATA_DIR must be an absolute path to the persistent disk directory.');
      dataDir = ownedDirectory(env.PAID_DATA_DIR, { protectedPaths, create: true, label: 'PAID_DATA_DIR' });
    } else {
      dataDir = env.PAID_DATA_DIR ? ownedDirectory(env.PAID_DATA_DIR, { protectedPaths, create: true, label: 'PAID_DATA_DIR' })
        : ownedDirectory(dataRoot(serviceRoot), { protectedPaths, label: 'service/data' });
    }
    dbPath = databasePath(dataDir, env.PAID_REBUILD_DB || (staging ? 'paid-private-beta.sqlite' : 'rebuild-dev.sqlite'));
    assertDatabaseLeaf(dbPath); // the leaf and its sidecars are real files (or absent), never links — checked again by Marketplace before opening
  } catch (e) { errors.push(e.message); }

  let publicOrigin = env.PAID_PUBLIC_ORIGIN || (staging ? null : `http://127.0.0.1:${port}`);
  if (staging) {
    if (!publicOrigin || !ORIGIN_HTTPS.test(publicOrigin)) { errors.push('PAID_PUBLIC_ORIGIN must be the exact public https origin (scheme and host only, no path), e.g. https://<service>.onrender.com.'); publicOrigin = null; }
  } else if (!ORIGIN_LOCAL.test(publicOrigin)) { errors.push('In development PAID_PUBLIC_ORIGIN must be http://127.0.0.1[:port] or http://localhost[:port].'); publicOrigin = null; }
  const trustProxy = env.PAID_TRUST_PROXY === undefined ? (staging ? 1 : 0) : Number(env.PAID_TRUST_PROXY);
  if (![0, 1].includes(trustProxy)) errors.push('PAID_TRUST_PROXY must be 0 or 1 (number of trusted reverse-proxy hops).');
  if (staging && trustProxy !== 1) errors.push('private-staging runs behind exactly one TLS-terminating proxy: PAID_TRUST_PROXY must be 1.');
  if (!staging && trustProxy !== 0) errors.push('Development is reached directly: PAID_TRUST_PROXY must be 0.');
  const extraOrigins = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  const allowedOrigins = staging ? (publicOrigin ? [publicOrigin] : [])
    : [...new Set([...DEFAULT_DEV_ORIGINS, `http://127.0.0.1:${port}`, `http://localhost:${port}`, ...extraOrigins])];
  if (staging && extraOrigins.length) errors.push('ALLOWED_ORIGINS is development-only; private-staging accepts its public origin only.');

  let webRoot = null;
  if (env.PAID_WEB_DIST) {
    try {
      webRoot = ownedDirectory(env.PAID_WEB_DIST, { protectedPaths, label: 'PAID_WEB_DIST' });
      if (!existsSync(join(webRoot, 'index.html'))) throw new Error('PAID_WEB_DIST has no index.html (export the web app first).');
      if (dataDir && (within(dataDir, webRoot) || within(webRoot, dataDir))) throw new Error('PAID_WEB_DIST must not contain or be inside PAID_DATA_DIR.');
      if (staging) {
        // The same-origin export must not carry a local/other API origin baked in by an inherited EXPO_PUBLIC_API_URL.
        const bundles = join(webRoot, '_expo', 'static', 'js', 'web');
        const entries = existsSync(bundles) ? readdirSync(bundles).filter(f => /^entry-[0-9a-f]+\.js$/.test(f)) : [];
        if (!entries.length) throw new Error('PAID_WEB_DIST has no entry bundle under _expo/static/js/web (not an Expo web export).');
        for (const f of entries) {
          const text = readFileSync(join(bundles, f), 'utf8');
          const hit = text.match(/https?:\/\/(127\.0\.0\.1|localhost|10\.0\.2\.2)(:\d+)?/);
          if (hit) throw new Error(`PAID_WEB_DIST entry bundle ${f} contains a local API origin (${hit[0]}); re-export with EXPO_PUBLIC_API_URL unset.`);
        }
      }
    } catch (e) { webRoot = null; errors.push(e.message); }
  } else if (staging) errors.push('PAID_WEB_DIST is required in private-staging: one origin serves the exported web app and the API.');

  const transport = env.PAID_MAIL_TRANSPORT || (staging ? null : 'sink');
  let mailer = null;
  const mail = { transport };
  if (transport === 'sink') {
    if (staging) errors.push('PAID_MAIL_TRANSPORT=sink is development-only; private-staging requires resend with PAID_RESEND_API_KEY and PAID_MAIL_FROM.');
    else if (dataDir) {
      try {
        const dir = ownedDirectory(env.PAID_MAIL_OUTBOX || join(dataDir, 'mail-outbox'), { protectedPaths, create: true, label: 'PAID_MAIL_OUTBOX' });
        if (webRoot && (within(webRoot, dir) || within(dir, webRoot))) throw new Error('The mail outbox must not be inside the web root.');
        mailer = sinkMailer(dir); mail.outbox = dir;
      } catch (e) { errors.push(e.message); }
    }
  } else if (transport === 'resend') {
    try { mailer = resendMailer({ apiKey: env.PAID_RESEND_API_KEY, from: env.PAID_MAIL_FROM }); mail.from = env.PAID_MAIL_FROM; } catch (e) { errors.push(`Mail: ${e.message} (PAID_RESEND_API_KEY, PAID_MAIL_FROM)`); }
  } else errors.push('PAID_MAIL_TRANSPORT must be sink (development only) or resend.');

  const inviteOnly = staging || env.PAID_REQUIRE_INVITE === '1';
  const inviteEmails = (env.PAID_INVITE_EMAILS || '').split(',').map(s => s.trim()).filter(Boolean).map(normalizeEmail);
  for (const e of inviteEmails) if (!EMAIL.test(e)) errors.push(`PAID_INVITE_EMAILS contains an invalid address: ${e}`);

  if (errors.length) throw new Error(`Invalid runtime configuration (${mode}):\n - ${errors.join('\n - ')}`);
  return {
    mode, staging, port, bind, dataDir, dbPath, publicOrigin, linkOrigin: publicOrigin, allowedOrigins, trustProxy,
    cookieSecure: staging, webRoot, mailer, mail, inviteOnly, inviteEmails, protectedPaths,
    paymentsEnabled: !staging, devRoutes: !staging,
  };
}

/** Operator summary without secrets (the Resend key never appears). */
export function describeRuntime(c) {
  return {
    mode: c.mode, bind: c.bind, port: c.port, publicOrigin: c.publicOrigin, allowedOrigins: c.allowedOrigins, trustProxy: c.trustProxy,
    cookieSecure: c.cookieSecure, dataDir: c.dataDir, database: c.dbPath, webRoot: c.webRoot,
    mail: { transport: c.mail.transport, ...(c.mail.outbox ? { outbox: c.mail.outbox } : {}), ...(c.mail.from ? { from: c.mail.from } : {}), apiKey: c.mail.transport === 'resend' ? 'configured (hidden)' : 'not used' },
    inviteOnly: c.inviteOnly, inviteEmailsFromEnv: c.inviteEmails.length, paymentsEnabled: c.paymentsEnabled, devRoutes: c.devRoutes, protectedPaths: c.protectedPaths,
  };
}
