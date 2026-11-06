// Paid marketplace service — one process serves the exported web app and the /v1 API.
//
//   node cli.mjs                          start (PAID_MODE=development by default; see lib/runtime.mjs for every setting)
//   node cli.mjs --check-config           validate the configuration, print a redacted summary, exit 0/1 (starts nothing)
//   node cli.mjs --seed-dev               fictional fixtures (development only); credentials go to <data>/<db>.credentials.json, never printed
//   node cli.mjs --invite <email> [note]  add an address to the private-beta invitation list (no public route does this)
//   node cli.mjs --invites                list invited addresses
//   node cli.mjs --grant-operations <email>  give Paid operations access to an existing confirmed account (local provisioning; no HTTP route)
//   node cli.mjs --backup <file.sqlite>   consistent online backup of the configured database into a new file (not a raw copy)
//   node cli.mjs --verify-backup <file>   integrity, namespace and row-count check of a backup file
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from './server.mjs';
import { seedDevelopment } from './lib/bootstrap.mjs';
import { loadRuntime, describeRuntime } from './lib/runtime.mjs';
import { backupDatabase, verifyBackup } from './lib/backup.mjs';
import { openAdmin } from './lib/admin.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const [action, ...rest] = process.argv.slice(2);
// Administrative commands report a refusal as one line and exit 1 (no stack trace, nothing half-done).
process.on('unhandledRejection', error => fail(error?.message || String(error)));

if (action === '--verify-backup') {
  try { const summary = verifyBackup(rest[0] || fail('--verify-backup needs a file.')); console.log(JSON.stringify(summary, null, 2)); process.exit(summary.ok ? 0 : 1); }
  catch (error) { fail(error.message); }
}

let config;
try { config = loadRuntime(process.env, { serviceRoot: root }); }
catch (error) { console.error(error.message); process.exit(1); }

if (action === '--check-config') {
  console.log(JSON.stringify(describeRuntime(config), null, 2));
  console.log(`Configuration valid for ${config.mode}. Nothing started.`);
} else if (action === '--seed-dev') {
  if (config.staging) fail('Fictional seeding is development-only; it is never run in private-staging.');
  const dbName = config.dbPath.split(/[\\/]/).pop();
  const credentialPath = join(config.dataDir, dbName === 'rebuild-dev.sqlite' ? 'dev-credentials.json' : `${dbName.replace(/\.sqlite$/, '')}.credentials.json`);
  const { created } = await seedDevelopment(config.dbPath, credentialPath, { environment: 'development' });
  console.log(created ? `Fictional fixtures created. Credentials saved privately to ${credentialPath} (not printed).` : 'Fixtures already exist; nothing changed.');
} else if (action === '--invite') {
  const store = openAdmin(config);
  try { const r = store.invite(rest[0] || fail('--invite needs an email address.'), rest.slice(1).join(' ')); console.log(r.added ? `Invited ${r.email}.` : `${r.email} was already invited.`); }
  finally { store.close(); }
} else if (action === '--invites') {
  const store = openAdmin(config);
  try { const list = store.invites(); console.log(list.length ? list.map(i => `${i.email}\t${i.createdAt}\t${i.note}`).join('\n') : '(no invitations yet — in invite-only mode nobody but a provisioned operator can sign up or sign in while the list is empty)'); }
  finally { store.close(); }
} else if (action === '--grant-operations') {
  // The documented operator-provisioning path: local disk access only, for an existing invited and confirmed account.
  const store = openAdmin(config);
  try { const r = store.grantOperations(rest[0] || fail('--grant-operations needs the email of an existing confirmed account.')); console.log(`Paid operations access granted to ${r.email}.`); }
  finally { store.close(); }
} else if (action === '--backup') {
  try {
    const r = await backupDatabase(config.dbPath, rest[0] || fail('--backup needs a destination file ending in .sqlite.'), { protectedPaths: config.protectedPaths, dataDir: config.dataDir });
    console.log(JSON.stringify({ destination: r.destination, pages: r.pages, bytes: r.bytes, ...r.summary }, null, 2));
  } catch (error) { fail(`Backup refused: ${error.message}`); }
} else if (action) {
  fail(`Unknown action ${action}. See the header of cli.mjs.`);
} else {
  const server = createServer(config);
  for (const email of config.inviteEmails) server.store.invite(email, 'PAID_INVITE_EMAILS');
  if (config.inviteOnly && !server.store.invites().length) console.warn('Invite-only mode with an empty invitation list: signup and sign-in are refused for everyone except provisioned operators until an address is invited (node cli.mjs --invite <email>).');
  server.listen(config.port, config.bind, () => console.log(`Paid ${config.mode} http://${config.bind}:${config.port} → ${config.publicOrigin} (db ${config.dbPath}; web ${config.webRoot || 'API only'}; mail ${config.mail.transport})`));
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close());
}

function fail(message) { console.error(message); process.exit(1); }
