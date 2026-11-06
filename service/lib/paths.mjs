import { lstatSync, mkdirSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';

const inside = (root, path) => { const rel = relative(root, path); return !!rel && !isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`); };
const sameOrInside = (root, path) => path === root || inside(root, path);
const norm = p => (process.platform === 'win32' ? p.toLowerCase() : p);

/**
 * lstat without following links: the entry itself, or null only when nothing
 * exists at that path (ENOENT/ENOTDIR). A dangling symbolic link or junction is
 * therefore an existing entry here (existsSync would follow it and say "absent").
 */
export function lstatOrNull(path) {
  try { return lstatSync(path); }
  catch (e) { if (e?.code === 'ENOENT' || e?.code === 'ENOTDIR') return null; throw e; }
}
export const entryExists = path => lstatOrNull(path) !== null;

/**
 * Resolves a database file name inside dataRoot. Only a plain basename ending
 * in .sqlite is accepted; anything that resolves outside dataRoot (including a
 * sibling such as ../data-other/x.sqlite that shares the prefix) is refused.
 */
export function databasePath(dataRoot, name) {
  if (typeof name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.sqlite$/.test(name) || name.includes('..')) {
    throw new Error('Database name must be a plain file name ending in .sqlite.');
  }
  const root = resolve(dataRoot), full = resolve(root, name), rel = relative(root, full);
  if (!inside(root, full) || rel.includes(sep)) throw new Error('Database must live directly in rebuild/service/data.');
  return full;
}

/**
 * The real (link-resolved) data directory. A junction or symlink at
 * service/data pointing anywhere outside the service folder is refused.
 */
export function dataRoot(serviceRoot) {
  const data = join(serviceRoot, 'data');
  mkdirSync(data, { recursive: true });
  const real = realpathSync(data), realService = realpathSync(serviceRoot);
  if (!inside(realService, real)) throw new Error('service/data resolves outside the rebuild service folder; refusing to use it.');
  return real;
}

/**
 * Every existing component of `target` — directories and the leaf itself — is
 * checked with lstat; a symbolic link or junction anywhere (dangling or not) is
 * refused. Nothing is created or opened. Returns the absolute path.
 */
export function assertNoLinks(target, label = 'path') {
  const full = resolve(target);
  const { root } = parse(full);
  let cur = root;
  for (const part of relative(root, full).split(sep).filter(Boolean)) {
    cur = join(cur, part);
    const st = lstatOrNull(cur);
    if (!st) break;
    if (st.isSymbolicLink()) throw new Error(`${label}: ${cur} is a symbolic link or junction; refusing to use a path that goes through a link.`);
  }
  return full;
}

/**
 * Resolves a directory the service may own (data, mail outbox, backups, web root)
 * BEFORE anything is created or opened there:
 *  - every existing path component is checked with lstat; a symbolic link or a
 *    Windows junction anywhere on the path (dangling or not) is refused — a link
 *    could redirect a "fresh" directory onto another checkout's live data;
 *  - the resolved path must not equal, contain or be contained in any protected
 *    path (the operator lists other Paid checkouts, previews and demos there);
 *  - with { create: true } the directory is created after the checks.
 * Returns the absolute, link-free path.
 */
export function ownedDirectory(target, { protectedPaths = [], create = false, label = 'directory' } = {}) {
  if (typeof target !== 'string' || !target.trim()) throw new Error(`${label}: path missing.`);
  const full = assertNoLinks(target, label);
  const existingDir = entryExists(full) ? full : dirname(full);
  if (entryExists(existingDir) && norm(realpathSync(existingDir)) !== norm(existingDir)) throw new Error(`${label}: ${existingDir} resolves to ${realpathSync(existingDir)}; refusing.`);
  for (const p of protectedPaths) {
    const prot = resolve(p);
    if (norm(full) === norm(prot) || inside(norm(prot), norm(full)) || inside(norm(full), norm(prot))) throw new Error(`${label}: ${full} is a protected path (${prot}) or overlaps one; refusing.`);
  }
  const st = lstatOrNull(full);
  if (st && !st.isDirectory()) throw new Error(`${label}: ${full} exists and is not a directory.`);
  if (create && !st) mkdirSync(full, { recursive: true, mode: 0o700 });
  return full;
}

/** True when `path` is equal to or inside `root` (both resolved; case-insensitive on Windows). */
export function within(root, path) { return sameOrInside(norm(resolve(root)), norm(resolve(path))); }

/**
 * A database file and its SQLite sidecars (-wal, -shm, -journal) must be real
 * files reached without links, checked BEFORE SQLite opens anything: a linked
 * leaf inside an otherwise safe directory would make this process migrate and
 * write another checkout's database. A dangling link counts as a link.
 */
export function assertDatabaseLeaf(dbPath) {
  const full = assertNoLinks(dbPath, 'database');
  for (const suffix of ['-wal', '-shm', '-journal']) {
    const st = lstatOrNull(`${full}${suffix}`);
    if (st?.isSymbolicLink()) throw new Error(`database: ${full}${suffix} is a symbolic link or junction; refusing.`);
  }
  const leaf = lstatOrNull(full);
  if (leaf && !leaf.isFile()) throw new Error(`database: ${full} exists and is not a regular file.`);
  return full;
}
