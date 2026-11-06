// Narrow SQLite backup for the rebuild database, using the SQLite online backup
// API (node:sqlite `backup`). The copy is taken page by page through a live
// connection, so a WAL-mode database with uncheckpointed pages is copied
// consistently; a raw file copy of <db>.sqlite would miss the WAL and is never
// done here. Every safety check (link-free paths, protected paths, not the live
// data directory or anything under it, no existing destination) runs before a
// directory is created or a database opened. Verification opens the copy
// read-only and checks integrity, namespace and row counts.
import { backup, DatabaseSync } from 'node:sqlite';
import { existsSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { assertDatabaseLeaf, entryExists, ownedDirectory, within } from './paths.mjs';
import { NAMESPACE, APPLICATION_ID } from './schema.mjs';

export const COUNTED_TABLES = ['users', 'sessions', 'account_tokens', 'invites', 'companies', 'services', 'requests', 'offers', 'jobs', 'messages', 'receipts', 'payment_requests', 'payment_receipts'];

/**
 * backupDatabase(sourcePath, destinationPath, { protectedPaths, dataDir })
 * - destination must end in .sqlite, must not exist, must not be inside (or equal to, or contain) dataDir;
 * - all path checks run with nothing created; the destination directory is created only after they pass;
 * - the source is a link-free leaf opened read-only for the copy;
 * - returns { destination, pages, bytes, summary } where summary is verifyBackup()'s result.
 */
export async function backupDatabase(sourcePath, destinationPath, { protectedPaths = [], dataDir = null } = {}) {
  const source = assertDatabaseLeaf(sourcePath);
  if (!existsSync(source)) throw new Error(`Source database not found: ${source}`);
  if (!/\.sqlite$/.test(destinationPath)) throw new Error('Backup destination must end in .sqlite.');
  // Resolve and validate without creating anything.
  const dir = ownedDirectory(dirname(destinationPath), { protectedPaths, create: false, label: 'backup directory' });
  const destination = join(dir, basename(destinationPath));
  if (dataDir) {
    const data = ownedDirectory(dataDir, { label: 'data directory' });
    if (within(data, dir) || within(dir, data)) throw new Error('Backups must not be written into the live data directory or any directory under or above it.');
  }
  if (entryExists(destination)) throw new Error(`Backup destination already exists: ${destination}`); // a dangling link counts as existing
  assertDatabaseLeaf(destination);
  ownedDirectory(dir, { protectedPaths, create: true, label: 'backup directory' });
  const live = new DatabaseSync(source, { readOnly: true });
  try {
    const ns = live.prepare("SELECT value FROM meta WHERE key='namespace'").get();
    if (ns?.value !== NAMESPACE) throw new Error('Source is not a paid-rebuild database; refusing to back it up.');
    const pages = await backup(live, destination, { rate: 64 });
    // The copy inherits the WAL header; fold it into one self-contained rollback-journal file so a
    // backup is exactly one file to store, hash and restore (Marketplace switches it back to WAL on open).
    const copy = new DatabaseSync(destination);
    try { copy.exec('PRAGMA journal_mode=DELETE'); } finally { copy.close(); }
    const summary = verifyBackup(destination);
    return { destination, pages, bytes: statSync(destination).size, summary };
  } finally { live.close(); }
}

/** Opens the copy read-only: integrity_check must be "ok", namespace and application_id must match, and selected tables are counted. */
export function verifyBackup(path) {
  const file = assertDatabaseLeaf(path);
  if (!existsSync(file)) throw new Error(`Backup not found: ${file}`);
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name));
    if (!tables.has('meta') || !tables.has('migrations')) throw new Error('Backup verification failed: not a paid-rebuild database (no meta/migrations tables).');
    const integrity = db.prepare('PRAGMA integrity_check').all().map(r => r.integrity_check);
    const appId = db.prepare('PRAGMA application_id').get().application_id;
    const ns = db.prepare("SELECT value FROM meta WHERE key='namespace'").get()?.value ?? null;
    const migrations = db.prepare('SELECT version FROM migrations ORDER BY version').all().map(r => r.version);
    const journal = db.prepare('PRAGMA journal_mode').get().journal_mode;
    const counts = {};
    for (const t of COUNTED_TABLES) counts[t] = tables.has(t) ? db.prepare(`SELECT count(*) AS n FROM ${t}`).get().n : null;
    const ok = integrity.length === 1 && integrity[0] === 'ok' && ns === NAMESPACE && appId === APPLICATION_ID;
    if (!ok) throw new Error(`Backup verification failed: integrity=${integrity.join('|')} namespace=${ns} application_id=${appId}`);
    return { ok, integrity: integrity[0], namespace: ns, applicationId: appId, migrations, journalMode: journal, counts };
  } finally { db.close(); }
}
