import http from 'node:http';
import { isIP } from 'node:net';
import { createReadStream, existsSync, realpathSync, statSync } from 'node:fs';
import { extname, join, relative, resolve, sep } from 'node:path';
import { Marketplace } from './lib/marketplace.mjs';
import { ServiceError, fail } from './lib/validation.mjs';
import { SESSION_TOKEN } from './lib/auth.mjs';
import { assertNoLinks, lstatOrNull, within } from './lib/paths.mjs';
import { DEFAULT_DEV_ORIGINS } from './lib/runtime.mjs';

const MAX_BODY = 65536;
export const SERVICE_VERSION = '2.1.0-private-beta';
export const DEFAULT_ORIGINS = DEFAULT_DEV_ORIGINS;
/** Cookie lifetime equals the server-side session lifetime (30 days from issue; never extended in place). */
const COOKIE_MAX_AGE_S = 30 * 86_400;
// Public sign-in/recovery routes: no session is needed, so no binding is expected on them.
const PUBLIC_POSTS = new Set(['/v1/auth/signup', '/v1/auth/login', '/v1/auth/verify/confirm', '/v1/auth/password/forgot', '/v1/auth/password/reset']);
const ISSUING = new Set(['/v1/auth/signup', '/v1/auth/login']);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.json': 'application/json; charset=utf-8', '.ico': 'image/x-icon', '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.woff': 'font/woff', '.map': 'application/json', '.txt': 'text/plain; charset=utf-8', '.webp': 'image/webp' };
const ID = /^[A-Za-z0-9_-]{1,64}$/;
/**
 * Abuse limits, fixed 15-minute windows, in memory (single instance). Three layers:
 * per client address (see clientAddress), per account/address, and a global cap per
 * sensitive route that bounds mail volume and brute force even if many clients share
 * an address or spoof many. Tune here; documented in deploy/README.md.
 */
export const LIMITS = Object.freeze({
  signinIp: 200, signinAccount: 20, signinGlobal: 2000,
  forgotIp: 30, forgotAccount: 5, forgotGlobal: 60,
  verifyIp: 30, verifySession: 6, verifyGlobal: 60,
  consumeIp: 30, consumeGlobal: 300,
});

async function readJson(request) {
  if (request.headers['content-type']?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') fail(415, 'UNSUPPORTED_MEDIA_TYPE', 'Send JSON for this action.');
  if (Number(request.headers['content-length']) > MAX_BODY) fail(413, 'BODY_TOO_LARGE', 'Request exceeds the 64 KiB limit.');
  const chunks = []; let size = 0;
  for await (const chunk of request) { size += chunk.length; if (size > MAX_BODY) fail(413, 'BODY_TOO_LARGE', 'Request exceeds the 64 KiB limit.'); chunks.push(chunk); }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))); }
  catch { fail(400, 'VALIDATION', 'Send valid JSON.'); }
}
const cookies = header => Object.fromEntries((header || '').split(';').map(p => p.trim()).filter(Boolean).map(p => { const i = p.indexOf('='); return i < 0 ? [p, ''] : [p.slice(0, i), p.slice(i + 1)]; }));
/** All values of a possibly repeated, comma-separated header, in order. */
const listed = raw => (raw === undefined ? [] : String(Array.isArray(raw) ? raw.join(',') : raw).split(',').map(s => s.trim()).filter(Boolean));

/**
 * One origin: the exported web app (static files) and the /v1 API.
 *
 * Options (the CLI builds them from lib/runtime.mjs; tests pass a subset):
 *   mode            'development' (default) | 'private-staging'
 *   dbPath, clock, payments
 *   allowedOrigins  origins that may call the API from a browser (development: previews; staging: the public origin only)
 *   publicOrigin    staging: the exact https origin; Host must match it and the forwarded scheme must be https
 *   trustProxy      0 | 1 — staging runs behind exactly one TLS-terminating ingress hop (the platform's proxy)
 *   cookieSecure    Secure attribute and the __Host- cookie name (staging: true; local http review is development-only)
 *   webRoot         directory of the exported web app, served for every non-API path (optional in development)
 *   mailer, linkOrigin, inviteOnly, paymentsEnabled → lib/marketplace.mjs accounts config
 *
 * Trusted-ingress rule (staging): the socket peer is the platform proxy; it sets
 * X-Forwarded-Proto and appends the client address to X-Forwarded-For. Exactly
 * one forwarded scheme is accepted (an ambiguous chain is refused), X-Forwarded-Host
 * when present must equal the public host, and the client address for rate limits
 * is the RIGHTMOST X-Forwarded-For value (the one written by the trusted hop);
 * anything to its left is caller-supplied and ignored. In development the socket
 * address is the client and forwarded headers are ignored.
 *
 * Transports: a native app sends `Authorization: Bearer <secret>` and no browser
 * markers. The web app sends `X-Paid-Transport: cookie` and relies on the HttpOnly
 * session cookie set here. Browser traffic (an Origin header or Fetch Metadata)
 * can neither obtain nor use a bearer secret: sign-in without the cookie
 * declaration is refused before any session is created. A request carrying both
 * credentials is refused. Cookie-authenticated state changes need an allowed
 * Origin and the custom header (forms cannot set one), and — except for the
 * bootstrap read and the public sign-in routes — the binding headers
 * X-Paid-Session / X-Paid-Actor naming the session and account the client
 * prepared the request under; a mismatch is refused before anything runs.
 */
export function createServer(options = {}) {
  const { dbPath, clock, payments, mailer, linkOrigin, inviteOnly = false, paymentsEnabled = true } = options;
  const mode = options.mode || (options.environment && options.environment !== 'development' ? options.environment : 'development');
  if (!['development', 'private-staging'].includes(mode)) throw new Error('This runtime supports development and private-staging only.');
  const staging = mode === 'private-staging';
  const publicOrigin = options.publicOrigin || null;
  if (staging && !/^https:\/\/[^/?#]+$/.test(publicOrigin || '')) throw new Error('private-staging needs publicOrigin (https).');
  const publicHost = publicOrigin ? new URL(publicOrigin).host.toLowerCase() : null;
  const trustProxy = options.trustProxy ?? (staging ? 1 : 0);
  if (staging && trustProxy !== 1) throw new Error('private-staging requires trustProxy 1 (one TLS-terminating ingress hop).');
  const cookieSecure = options.cookieSecure ?? staging;
  const cookieName = cookieSecure ? '__Host-paid_session' : 'paid_session';
  const allowedOrigins = options.allowedOrigins || (staging ? [publicOrigin] : DEFAULT_ORIGINS);
  const webRoot = options.webRoot ? assertNoLinks(resolve(options.webRoot), 'webRoot') : null;
  if (webRoot && !existsSync(join(webRoot, 'index.html'))) throw new Error(`webRoot has no index.html: ${webRoot}`);
  const realWebRoot = webRoot ? realpathSync(webRoot) : null;
  const devRoutes = !staging;
  // Staging is invite-only and payment-free whatever the caller passes: these are not optional there.
  const store = new Marketplace(dbPath, { ...(clock ? { clock } : {}), ...(payments ? { payments } : {}),
    accounts: { ...(mailer ? { mailer } : {}), linkOrigin: linkOrigin ?? publicOrigin, inviteOnly: inviteOnly || staging, paymentsEnabled: paymentsEnabled && !staging } });

  const rates = new Map();
  const rate = (key, max, message = 'Too many attempts. Try again later.') => {
    const now = Date.now(); let r = rates.get(key);
    if (rates.size > 50_000) rates.clear();
    if (!r || r.reset <= now) { r = { count: 0, reset: now + 900_000 }; rates.set(key, r); }
    if (++r.count > max) fail(429, 'RATE_LIMIT', message);
  };
  const setCookie = (response, secret) => response.setHeader('Set-Cookie', `${cookieName}=${secret}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${COOKIE_MAX_AGE_S}${cookieSecure ? '; Secure' : ''}`);
  const clearCookie = response => response.setHeader('Set-Cookie', `${cookieName}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${cookieSecure ? '; Secure' : ''}`);
  /** The address rate limits are keyed by: the trusted hop's X-Forwarded-For entry in staging, the socket peer otherwise. */
  const clientAddress = request => {
    if (!staging) return request.socket.remoteAddress;
    const chain = listed(request.headers['x-forwarded-for']);
    const last = chain[chain.length - 1];
    return last && isIP(last) ? last : request.socket.remoteAddress;
  };

  const server = http.createServer(async (request, response) => {
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    response.setHeader('Cache-Control', 'no-store, private');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('X-Frame-Options', 'DENY');
    response.setHeader('Vary', 'Origin, Cookie, Authorization');
    const send = (status, value) => { response.statusCode = status; response.end(JSON.stringify(value)); };
    try {
      const host = request.headers.host;
      const url = new URL(request.url, `http://${typeof host === 'string' && host ? host : 'localhost'}`), path = url.pathname.replace(/\/$/, '') || '/';
      const isApi = path === '/health' || path.startsWith('/v1/') || path === '/v1' || path.startsWith('/dev/');
      if (staging) {
        // /health is exempt so the platform's own checker can reach it; everything else must arrive through the ingress.
        if (path !== '/health') {
          if (typeof host !== 'string' || host.toLowerCase() !== publicHost) fail(403, 'FORBIDDEN_HOST', 'Use the configured public address.');
          const proto = listed(request.headers['x-forwarded-proto']);
          if (proto.length !== 1 || proto[0].toLowerCase() !== 'https') fail(403, 'FORBIDDEN_SCHEME', 'Use the public https address.');
          const fwdHost = listed(request.headers['x-forwarded-host']);
          if (fwdHost.length > 1 || (fwdHost.length === 1 && fwdHost[0].toLowerCase() !== publicHost)) fail(403, 'FORBIDDEN_HOST', 'Use the configured public address.');
        }
      } else {
        const match = typeof host === 'string' && /^(127\.0\.0\.1|localhost|10\.0\.2\.2)(?::(\d{1,5}))?$/.exec(host);
        if (!match || Number(match[2] || 80) !== request.socket.localPort || !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress)) fail(403, 'FORBIDDEN_HOST', 'Use the configured local service address.');
      }
      const origin = request.headers.origin;
      if (origin !== undefined && !allowedOrigins.includes(origin)) fail(403, 'FORBIDDEN_ORIGIN', 'This client origin is not configured.');
      if (origin !== undefined && isApi) {
        response.setHeader('Access-Control-Allow-Origin', origin);
        response.setHeader('Access-Control-Allow-Credentials', 'true');
        response.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Paid-Transport, X-Paid-Session, X-Paid-Actor');
        response.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
      }
      if (request.method === 'OPTIONS') { response.statusCode = 204; response.end(); return; }
      if (path === '/health' && request.method === 'GET') { send(200, { service: 'paid-marketplace', namespace: 'paid-rebuild', version: SERVICE_VERSION, apiVersion: 2, mode, environment: mode, ok: true, time: new Date().toISOString() }); return; }
      if (!isApi) {
        if (webRoot && ['GET', 'HEAD'].includes(request.method)) return serveStatic(webRoot, realWebRoot, request, response, url.pathname);
        fail(404, 'NOT_FOUND', 'This endpoint is unavailable.');
      }
      if (!['GET', 'POST', 'PUT'].includes(request.method)) fail(405, 'METHOD_NOT_ALLOWED', 'This method is unavailable.');
      if (path.startsWith('/dev/') && !devRoutes) fail(404, 'NOT_FOUND', 'This endpoint is unavailable.');

      // ── credential and transport ──
      const authorization = request.headers.authorization;
      const bearer = typeof authorization === 'string' && /^Bearer [a-f0-9]{64}$/.test(authorization) ? authorization.slice(7) : undefined;
      const jar = cookies(request.headers.cookie), cookie = SESSION_TOKEN.test(jar[cookieName] || '') ? jar[cookieName] : undefined;
      const declared = request.headers['x-paid-transport'];
      if (declared !== undefined && !['cookie', 'bearer'].includes(declared)) fail(400, 'VALIDATION', 'Unknown X-Paid-Transport.');
      if (bearer && cookie) fail(400, 'MIXED_CREDENTIALS', 'Send either a bearer token or the session cookie, not both.');
      if ((cookie && declared === 'bearer') || (bearer && declared === 'cookie')) fail(400, 'TRANSPORT_MISMATCH', 'The credential does not match the declared transport.');
      // Browser traffic (Origin or Fetch Metadata present) never obtains or presents a bearer secret; a declared
      // "bearer" from a browser cannot select the less protected path. Native clients send neither marker.
      const browser = origin !== undefined || ['sec-fetch-mode', 'sec-fetch-site', 'sec-fetch-dest'].some(h => request.headers[h] !== undefined);
      if (browser && (bearer !== undefined || (ISSUING.has(path) && declared !== 'cookie'))) fail(403, 'TRANSPORT_POLICY', 'Browser clients use the cookie session.');
      const transport = cookie || declared === 'cookie' ? 'cookie' : 'bearer';
      const bindSession = request.headers['x-paid-session'], bindActor = request.headers['x-paid-actor'];
      if ((bindSession !== undefined && !ID.test(bindSession)) || (bindActor !== undefined && !ID.test(bindActor))) fail(400, 'VALIDATION', 'Invalid session binding.');
      const write = request.method !== 'GET';
      if (write && transport === 'cookie') {
        // CSRF: a cookie-authenticated (or cookie-issuing) state change must come from an allowed origin and carry the
        // custom header. SameSite=Lax alone is not relied on. Sec-Fetch-Site, when a browser sends it, must agree.
        if (origin === undefined) fail(403, 'CSRF', 'This action must come from the Paid web app (missing origin).');
        if (declared !== 'cookie') fail(403, 'CSRF', 'This action must come from the Paid web app.');
        const site = request.headers['sec-fetch-site'];
        if (site && !['same-origin', 'same-site', 'none'].includes(site)) fail(403, 'CSRF', 'Cross-site requests are not accepted.');
      }
      const bootstrap = (request.method === 'GET' && path === '/v1/me') || PUBLIC_POSTS.has(path);
      const cred = { secret: cookie ?? bearer, transport, bootstrap, ...(bindSession !== undefined ? { bindSession } : {}), ...(bindActor !== undefined ? { bindActor } : {}) };

      const data = request.method === 'GET' ? undefined : await readJson(request);
      const ip = clientAddress(request), account = `account:${String(data?.email || '').trim().toLowerCase()}`;
      if (request.method === 'POST') {
        const tooMany = 'Too many sign-in attempts. Try again later.';
        if (ISSUING.has(path)) { rate('global:signin', LIMITS.signinGlobal, tooMany); rate(`ip:${ip}`, LIMITS.signinIp, tooMany); rate(account, LIMITS.signinAccount, tooMany); }
        if (path === '/v1/auth/password/forgot') { rate('global:forgot', LIMITS.forgotGlobal); rate(`forgot:ip:${ip}`, LIMITS.forgotIp); rate(`forgot:${account}`, LIMITS.forgotAccount, 'A reset link was requested too many times. Try again later.'); }
        if (path === '/v1/auth/verify/request') { rate('global:verify', LIMITS.verifyGlobal); rate(`verify:ip:${ip}`, LIMITS.verifyIp); rate(`verify:session:${cred.secret?.slice(0, 16)}`, LIMITS.verifySession, 'The link was resent too many times. Try again later.'); }
        if (path === '/v1/auth/verify/confirm' || path === '/v1/auth/password/reset') { rate('global:consume', LIMITS.consumeGlobal); rate(`consume:ip:${ip}`, LIMITS.consumeIp); }
      }
      const result = await store.handle(request.method, path, url.searchParams, cred, data);
      if (result.session) {
        if (transport === 'cookie') { if (cookie) store.revokeSecret(cookie); setCookie(response, result.session.secret); }
        else result.body.token = result.session.secret;
      }
      if (result.clearSession && transport === 'cookie') clearCookie(response);
      send(result.status, result.body);
    } catch (error) {
      if (response.writableEnded) return;
      if (error instanceof ServiceError) send(error.status, { error: { code: error.code, message: error.message } });
      else { console.error('Unconfirmed action:', error?.message); send(500, { error: { code: 'INTERNAL', message: 'The outcome could not be confirmed. Keep the original action and retry it.' } }); }
    }
  });
  server.requestTimeout = 30000; server.headersTimeout = 15000;
  server.on('close', () => store.close());
  server.store = store; server.config = { mode, cookieName, cookieSecure, allowedOrigins, publicOrigin, webRoot, trustProxy };
  return server;
}

/** True when no component between root (exclusive) and file (inclusive) is a link (dangling or not); a missing component ends the walk. */
function linkFreeUnder(root, file) {
  let cur = root;
  for (const part of relative(root, file).split(sep).filter(Boolean)) {
    cur = join(cur, part);
    const st = lstatOrNull(cur);
    if (!st) return true;
    if (st.isSymbolicLink()) return false;
  }
  return true;
}
/**
 * Static files of the exported web app only. Paths are decoded once, must stay
 * inside webRoot after resolution, must not cross a symbolic link or junction
 * (lstat on every component, dangling links included) and the file finally read
 * — the requested file or the export's index.html — must resolve inside the real
 * export root. Dotfiles and dot-directories are never served. The root and
 * unknown extension-less paths get index.html (client-side routes); unknown
 * paths with an extension are 404, never index.html served as a script.
 */
function serveStatic(webRoot, realWebRoot, request, response, pathname) {
  const plain = (status, text) => { response.setHeader('Content-Type', 'text/plain; charset=utf-8'); response.statusCode = status; response.end(request.method === 'HEAD' ? undefined : text); };
  let decoded;
  try { decoded = decodeURIComponent(pathname); } catch { return plain(400, 'Bad request'); }
  if (decoded.includes('\0') || decoded.includes('\\') || decoded.split('/').some(seg => seg.startsWith('.'))) return plain(404, 'Not found');
  const file = resolve(webRoot, `.${decoded}`);
  if (!within(webRoot, file) || !linkFreeUnder(webRoot, file)) return plain(404, 'Not found');
  const index = join(webRoot, 'index.html');
  const st = lstatOrNull(file);
  let target = null;
  if (st?.isFile()) target = file;
  else if (!extname(decoded) && (!st || st.isDirectory())) target = file === webRoot || linkFreeUnder(webRoot, index) ? index : null; // the root or a client-side route
  if (!target || !within(realWebRoot, realpathSync(target))) return plain(404, 'Not found');
  response.setHeader('Content-Type', TYPES[extname(target)] || 'application/octet-stream');
  response.setHeader('Cache-Control', target.endsWith('index.html') ? 'no-store' : decoded.startsWith('/_expo/static/') ? 'public, max-age=31536000, immutable' : 'no-cache');
  response.statusCode = 200;
  if (request.method === 'HEAD') { response.setHeader('Content-Length', statSync(target).size); return response.end(); }
  createReadStream(target).on('error', () => { if (!response.headersSent) response.statusCode = 503; response.end(); }).pipe(response);
}
