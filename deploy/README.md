# Paid private beta — deployment package (prepared, not deployed)

6 November 2026. This folder describes how the marketplace (exported web app + Node API, one origin) would run as a private, invite-only staging service. Nothing here has been applied: no service, account, DNS record, secret or purchase exists because of this package. Hosting is a separate approval (see "Launch gates").

## 1. What runs

One Node process (`service/cli.mjs`) serves:

- the exported Expo web app (`PAID_WEB_DIST`, static files; the root and client-side routes get `index.html`);
- the JSON API under `/v1` and `/health`;
- nothing else: `/dev/*` (payment simulator) does not exist outside development; `service/data`, the mail outbox, `.env` files, source and backups are never under the static root; dotfiles and path traversal are refused; a path that crosses a symbolic link or junction inside the export root (dangling or not) is refused; the file finally read must resolve inside the real export root.

Modes (`PAID_MODE`), validated by `service/lib/runtime.mjs` before anything is opened:

| | development | private-staging |
|---|---|---|
| bind | 127.0.0.1 only | 0.0.0.0 (or ::) behind one TLS proxy |
| origin | http://127.0.0.1:PORT | the exact https origin in `PAID_PUBLIC_ORIGIN` |
| cookies | `paid_session`, HttpOnly, SameSite=Lax, Path=/ (http review is development-only; it proves nothing about hosted HTTPS) | `__Host-paid_session`, HttpOnly, Secure, SameSite=Lax, Path=/, Max-Age 30 days |
| mail | local sink: one JSON file per message under `<data>/mail-outbox` | Resend only; the sink is refused |
| signup / sign-in | open, or invite-only with `PAID_REQUIRE_INVITE=1` | always invite-only (signup, sign-in and every authenticated request) |
| payments | local test simulator | none: every job shows "Payments through Paid aren't available in this private beta yet"; payment commands answer 503 |
| fixtures | `node cli.mjs --seed-dev` | refused |
| web export | any | local-origin scan: the entry bundle must not contain `http(s)://127.0.0.1…`, `localhost…` or `10.0.2.2…`; the process refuses to start otherwise. (The scan catches a developer URL baked in by mistake; it does not detect every foreign origin — the build command below is what makes the export same-origin.) |

Node runtime: **26.13.0** — the version the workstation ran every check with (`node --version`, 6 November 2026). Pinned in `.node-version`, `service/package.json` `engines`, and `render.yaml` (`NODE_VERSION`). `node:sqlite` (built in) is the only database driver; the service has no npm dependencies and no lockfile.

## 2. Configuration

`deploy/.env.example` lists every variable with its rule. The process refuses to start when any rule fails, and `node service/cli.mjs --check-config` validates and prints a redacted summary without starting (the Resend key is shown as `configured (hidden)`).

**Trusted-ingress rule (an assumption until the hosted gate confirms it).** The socket peer is taken to be the platform's TLS proxy. Exactly one `X-Forwarded-Proto` value is accepted and it must be `https` (an ambiguous chain such as `https, http` is refused); `X-Forwarded-Host`, if present, must be exactly the public host; `Host` must equal the public host (`/health` is exempt so the platform checker can reach it). The client address for rate limits is the **rightmost** `X-Forwarded-For` entry — the one the trusted hop wrote — anything to its left is caller-supplied and ignored, and a malformed value falls back to the socket peer. Before trusting the derived client address on the host, verify on the first staging boot: (a) that the ingress *overwrites or appends* `X-Forwarded-For` / `X-Forwarded-Proto` rather than passing client values through unchanged, and (b) that the backend is reachable only through that ingress (no direct access to the instance port). Local simulated forwarding (the tests) is not evidence of a secured hosted ingress.

Abuse limits (`service/server.mjs` `LIMITS`; fixed 15-minute windows; in memory, fine for exactly one instance): per client address, per account/address, and a global cap per sensitive route (`forgot` 60, `verify` 60, `consume` 300, sign-in and signup together 2000 per window). These bound bursts; they are not a daily quota. The provider's own quota applies on top (Resend's free tier was read as 100 messages/day and 3,000/month on 6 November 2026). When delivery fails or the quota is exhausted there is **no successful delivery**: the account/token transaction has already committed before delivery is attempted (an unverified signup or a replacement token may therefore exist), the service logs "Account mail not delivered" without the link, and the person recovers by resending the confirmation from their profile or requesting a new reset link — each of which supersedes the undelivered token.

## 3. Build and start

Each command's working directory is explicit. On Render these are `buildCommand` and `startCommand` in `render.yaml`.

```
# build — run from the repository root
( cd app && npm ci --no-audit --no-fund && EXPO_PUBLIC_API_URL='' EXPO_NO_DOTENV=1 npx expo export --platform web --output-dir dist )
# the service has no dependencies: nothing to install under service/

# start — run from the repository root
node service/cli.mjs
```

The web export must be same-origin, and the build command makes that deterministic: `EXPO_PUBLIC_API_URL=''` sets the variable explicitly to the empty string (the app treats an empty value as "call `/v1` on my own origin", `app/src/lib/config.ts`), and `EXPO_NO_DOTENV=1` stops Expo from reloading a value from any `.env` file; an inherited or dotenv value therefore cannot reach the bundle. As a second, narrower line of defence the service refuses to start in private-staging if the entry bundle carries a **local-origin** URL (`127.0.0.1`, `localhost`, `10.0.2.2` — the developer values that could be baked in by mistake; it is not a scan for every foreign origin). There is no localhost fallback on the web. Native builds keep an explicit URL. The local export used for the demonstration was made with `env -u EXPO_PUBLIC_API_URL` and no `.env` file present (none exists under `app/` or the isolated copy).

Local same-origin run (what the browser demonstration used), from the repository root:

```
PAID_MODE=development PORT=4480 PAID_DATA_DIR=<worktree>/service/data PAID_WEB_DIST=<worktree>/build/isolated-beta/dist-web \
PAID_PROTECTED_PATHS="<other checkouts' data dirs;…>" node service/cli.mjs
```

## 4. Persistent disk, SQLite, WAL/SHM

- One disk mounted at `/var/data`; `PAID_DATA_DIR=/var/data/paid` holds `paid-private-beta.sqlite` and its `-wal` / `-shm` sidecars. The database runs in WAL mode (`PRAGMA journal_mode=WAL`, busy timeout 15 s). The sidecars must stay beside the file on the same mount; never copy the `.sqlite` alone.
- A single disk ⇒ **exactly one instance** and **brief downtime on every deploy** (the old instance stops before the new one mounts the disk). Accepted for a private beta; horizontal scaling would need a different database.
- Render disk snapshots are a convenience, **not** a tested database backup (block-level, untested for SQLite consistency). Use the service's own backup (§7).
- Before the first boot the service validates the path: absolute, link-free (dangling links included), not a protected path, not inside the web root; the database leaf and its sidecars are checked for links again before SQLite opens them.

## 5. Private-beta access (who can invite, how an operator is provisioned)

- Signup is refused for any address not on the `invites` table. **Sign-in and every authenticated request are also refused** for an uninvited address (`INVITE_REQUIRED`), so an account that predates the list, or whose invitation was withdrawn, keeps only the ability to sign out. An empty list therefore admits nobody but provisioned operators; the server logs a warning at start.
- Who invites: the founder or a Paid operator with shell access to the service (Render → service → Shell), with `node service/cli.mjs --invite <email> [note]`; `--invites` lists the table. `PAID_INVITE_EMAILS` may seed the first addresses at start. There is no HTTP route that adds invitations.
- Verification is not an invitation: an invited person still confirms their address before any private activity.
- First operator (later, deliberately): invite the operator's address → they sign up and confirm their e-mail → from the service shell run `node service/cli.mjs --grant-operations <email>`. Operators are exempt from the invitation check (they are provisioned explicitly) and see the operations console. There is **no** HTTP route that creates or elevates an operations account. No real account is created by this package.
- Fictional fixtures (`--seed-dev`) are development-only and never run in staging.

## 6. E-mail

- Only two messages exist: confirm-your-email and reset-your-password; plain text, one recipient, the link is the only variable part. No HTML, no template service.
- Links use `PAID_PUBLIC_ORIGIN` only (never the request `Host`). Tokens are 256-bit random, base64url; only their SHA-256 is stored; they are consumed exactly once by an explicit POST, never by opening the link. Confirmation links last 24 h, reset links 30 min; resending supersedes the earlier link. The confirmation answer names the confirmed account, and a signed-in browser that opens another account's link is told so and stays as it is.
- A reset proves control of the address, so a completed reset also marks a still-unconfirmed account as confirmed (recorded plainly; it never signs anyone in).
- Staging requires `PAID_MAIL_TRANSPORT=resend`, `PAID_RESEND_API_KEY` (server-side secret) and `PAID_MAIL_FROM` on a sender domain verified at the provider; otherwise the process does not start. The adapter (`service/lib/mail.mjs`) makes one HTTPS POST per message under a single 10 s deadline that covers the request, the headers and the body, and reports failures generically (no key, no body, no link). Delivery runs off the request path; a failed delivery is logged without the link and the person can resend.
- **Tracking (activation gate):** a text-only payload does not by itself disable provider-level tracking. Before the first real message, click tracking and open tracking must be switched off for the sending domain in the provider's settings, and one delivered confirmation link must be checked to be byte-identical to the one the service composed (not rewritten through a tracking redirect). Until then no auth mail is sent.
- Not done and not claimed: no Resend account, key, sending domain, DNS record (SPF/DKIM/DMARC) or real message exists. Inbox delivery and deliverability are unverified until the provider setup is approved and tested with a disposable address.

## 7. Backup and restore

- Backup (consistent copy through the SQLite online backup API, never a raw file copy of a WAL database), from the repository root with the service's environment:
  `node service/cli.mjs --backup /var/data/backups/paid-<date>.sqlite` — the destination must be a new `.sqlite` file in a link-free directory that is not the data directory, not inside it and not above it; every check runs before anything is created; the copy is folded into a single rollback-journal file and verified (integrity_check, namespace, application id, row counts) before the command succeeds. Output is JSON.
- Verify any copy: `node service/cli.mjs --verify-backup <file>`.
- Restore: stop the service; move the live `paid-private-beta.sqlite`, `-wal`, `-shm` aside; copy the verified backup to `PAID_DATA_DIR/paid-private-beta.sqlite`; start. The service switches the copy back to WAL on open. Exercised locally on the running demonstration database (online backup while serving, verified, restored into a fresh isolated path and read with the service code: `evidence/private-beta-2026-11-06/`) and in `service/tests/backup.test.mjs` (row counts and a session that still authenticates on the copy).
- Off-service, encrypted retention is a **required launch operation**: copy each backup off the host (e.g. object storage such as Cloudflare R2, reviewed as a candidate only), encrypt it before upload (e.g. `age`/`gpg` with a key held by the founder), keep at least 14 daily copies, and rehearse a restore monthly. None of this is configured or activated by this package.

## 8. Rollback

- Code: redeploy a **previously verified private-beta build** (Render → Manual Deploy → that commit; `autoDeploy` is off). The commit this increment started from (`6d6d8c8`) is development-only: it refuses every environment but development, serves no static files and has no invitation gate, so it is not a valid staging release and must not be used as a rollback target. For the **first** deployment there is no earlier compatible build: the fallback is to take the service offline (suspend it in the dashboard, or scale to zero) and show nothing until a compatible fix is deployed.
- Data: restore the last verified backup (§7). Any sessions, tokens and invitations after that backup are lost; people sign in again. Restoring a database does not make an older source build a valid release.

## 9. Launch gates (open; not closed by any local check)

1. Hosting approval and the actual Render workspace/plan (candidate cost reviewed on 6 November 2026: Starter 512 MB $7/month + 1 GB disk $0.25/month on a single-member Hobby workspace; a team console may require a paid workspace). Not approved spend.
2. A Resend account, a verified sending domain with SPF/DKIM/DMARC, click/open tracking disabled for that domain, the API key in the host's secret store, and one disposable-address delivery test that also checks the link is not rewritten. The sink is refused in staging, so the service cannot start without this.
3. The first staging boot checks: `/health` reachable; the ingress header behaviour (overwrite/append of `X-Forwarded-*`, no direct backend access) as assumed in §2; `__Host-` cookie accepted over the real HTTPS origin (local http review does not prove this); one browser signup→confirm→reset round trip with a disposable address.
4. First invitations entered (`--invite`) and the first operator provisioned (`--grant-operations`) by the founder.
5. Encrypted off-service backup running and a restore rehearsed once.
6. Not in scope of this increment and still open: payments (no provider; staging shows "not available"), native app distribution, device/screen-reader evidence, a content-security-policy header for the exported bundle, log retention policy, and a privacy/terms text for beta participants.
