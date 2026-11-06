import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { Marketplace } from './marketplace.mjs';
import { hashPassword, randomPassword } from './auth.mjs';

// Fictional development fixtures only. Names, emails (.example) and services are
// invented; companies carry 'fictional-development' provenance, which the API
// projects as `sample: true` so the app labels them as sample listings.
const FIXTURES = [
  { role: 'customer', email: 'maya@customer.example', name: 'Maya' },
  { role: 'customer', email: 'omar@customer.example', name: 'Omar' },
  { role: 'operations', email: 'ops@paid-ops.example', name: 'Sam (Paid operations)' },
  { role: 'company', email: 'owner@harbor.example', name: 'Layla', company: { name: 'Harbor Home Services', description: 'Home and office cleaning teams for apartments, villas and small offices.', services: [
    { title: 'Home and office cleaning', description: 'Regular or one-off cleaning. Tell us the size of the space and what needs attention, and we will quote for the whole job.', category: 'Cleaning', mode: 'customer_location', areas: ['Al Reem Island', 'Downtown Abu Dhabi', 'Khalifa City'] },
    { title: 'Move-out deep clean', description: 'Thorough end-of-tenancy cleaning including kitchen, bathrooms and balconies.', category: 'Cleaning', mode: 'customer_location', areas: ['Al Reem Island', 'Yas Island'] },
  ] } },
  { role: 'company', email: 'owner@fixright.example', name: 'Karim', company: { name: 'FixRight Maintenance', description: 'Small repairs, fittings and handyman visits across Abu Dhabi.', services: [
    { title: 'Handyman visit', description: 'Shelves, curtain rails, door fixes and small repairs. Describe the jobs and we will confirm scope and price.', category: 'Home maintenance', mode: 'customer_location', areas: ['Khalifa City', 'Al Raha', 'Mussafah'] },
  ] } },
  { role: 'company', email: 'owner@palmstudio.example', name: 'Nadia', company: { name: 'Palm Studio', description: 'Remote brand and graphic design for small businesses.', services: [
    { title: 'Logo and brand design', description: 'A remote design project scoped to the deliverables you need: logo, colours and simple brand guide.', category: 'Design & creative', mode: 'remote', areas: [] },
    { title: 'Social media graphics', description: 'Sets of post and story templates designed remotely around your brand.', category: 'Design & creative', mode: 'remote', areas: [] },
  ] } },
  { role: 'company', email: 'owner@ledger.example', name: 'Ahmed', company: { name: 'Ledger & Co.', description: 'Bookkeeping and admin support for growing service businesses.', services: [
    { title: 'Monthly bookkeeping', description: 'Remote bookkeeping support. Share your volume of transactions and we will quote a monthly scope.', category: 'Business support', mode: 'remote', areas: [] },
  ] } },
  { role: 'company', email: 'owner@cedar.example', name: 'Rania', company: { name: 'Cedar Learning', description: 'Language and maths lessons at your home.', services: [
    { title: 'Arabic language lessons', description: 'Lessons for adults and children at your home. Agree level, goals and schedule through a quote.', category: 'Learning & lessons', mode: 'customer_location', areas: ['Al Raha'] },
  ] } },
  { role: 'company', email: 'owner@glow.example', name: 'Sara', company: { name: 'Glow Home Care', description: 'Hair and grooming appointments at home.', services: [
    { title: 'Home hair styling', description: 'A stylist visits your home. Tell us the occasion and number of people.', category: 'Personal care', mode: 'customer_location', areas: ['Saadiyat Island', 'Al Reem Island'] },
  ] } },
  { role: 'company', email: 'owner@bright.example', name: 'Youssef', company: { name: 'Bright Events Crew', description: 'Setup crews for small events and gatherings.', services: [
    { title: 'Event setup crew', description: 'Help with furniture, decor and setup for gatherings. Share the venue and guest count.', category: 'Event support', mode: 'customer_location', areas: ['Yas Island', 'Saadiyat Island'] },
  ] } },
];

const STAGED_FORMAT = 'paid-rebuild-staged-credentials-v1';
const readStaged = path => { try { const s = JSON.parse(readFileSync(path, 'utf8')); return s?.format === STAGED_FORMAT && typeof s.stagingId === 'string' ? s : null; } catch { return null; } };

/**
 * Seeds fictional fixtures, safely across concurrent processes on one DB.
 *
 * Every decision runs under SQLite's cross-process write lock (BEGIN IMMEDIATE):
 * inspecting state, recovering, writing `<credentials>.staged` (tagged with a
 * stagingId), inserting the fixtures and committing that same stagingId. While
 * the lock is held no other seeder can be mid-stage, so a stage without a
 * committed id can only belong to a crashed run and is safe to remove.
 * Publication (rename to the credential file) happens after commit under a
 * re-acquired lock with a verifying re-read; whoever gets there first promotes
 * the committed stage, and a seeder that finds its own id already published
 * treats that as success. A stage or credential file with an unrecognised or
 * uncommitted-but-live id is never promoted or deleted.
 * `hooks` lets tests pause or crash at each point.
 */
export async function seedDevelopment(dbPath, credentialPath, { environment = 'development', fixtures = FIXTURES, hooks = {} } = {}) {
  if (environment !== 'development') throw new Error('Fictional seed is restricted to development.');
  const staged = `${credentialPath}.staged`;
  // Hash outside the lock; these passwords mean nothing until committed.
  const prepared = await Promise.all(fixtures.map(async f => {
    const password = randomPassword();
    return { ...f, id: randomUUID(), password, hash: await hashPassword(password), companyId: f.company ? randomUUID() : null };
  }));
  const stagingId = randomUUID();
  const store = new Marketplace(dbPath);
  const committed = id => !!store.get('SELECT name FROM bootstrap_flags WHERE name=?', `staging:${id}`);
  const lock = () => store.db.exec('BEGIN IMMEDIATE');
  const unlock = ok => store.db.exec(ok ? 'COMMIT' : 'ROLLBACK');
  /** Under the lock: promote a committed stage, or confirm it was already published. */
  const publish = id => {
    const stage = readStaged(staged), final = existsSync(credentialPath) ? readStaged(credentialPath) : null;
    if (stage?.stagingId === id && committed(id)) {
      if (existsSync(credentialPath)) throw new Error('A credential file already exists beside the committed stage; nothing was changed.');
      renameSync(staged, credentialPath); return 'published';
    }
    if (final?.stagingId === id) return 'already-published';
    throw new Error('The committed credentials could not be verified; nothing was changed.');
  };
  try {
    lock();
    let ok = false;
    try {
      hooks.locked?.();
      const flag = store.get("SELECT name FROM bootstrap_flags WHERE name='rebuild-fixtures-v1'");
      const prior = existsSync(staged) ? readStaged(staged) : null;
      if (existsSync(staged) && !prior) throw new Error('An unrecognised staged credential file exists; it was left untouched.');
      if (flag) {
        let result = { created: false, credentialPath };
        if (prior && committed(prior.stagingId)) { publish(prior.stagingId); result = { created: false, completed: true, credentialPath }; }
        ok = true; return result;
      }
      // Holding the lock, an uncommitted stage can only be a crashed run's.
      if (prior) unlinkSync(staged);
      if (existsSync(credentialPath)) throw new Error('Refusing to overwrite an existing credential file.');
      mkdirSync(dirname(resolve(credentialPath)), { recursive: true });
      writeFileSync(staged, JSON.stringify({ format: STAGED_FORMAT, stagingId, environment, fictional: true, accounts: prepared.map(f => ({ role: f.role, email: f.email, password: f.password, displayName: f.name, company: f.company?.name || null })) }, null, 2), { mode: 0o600, flag: 'wx' });
      await hooks.afterStage?.();
      insertFixtures(store, prepared, stagingId);
      ok = true;
    } catch (error) {
      if (!ok && readStaged(staged)?.stagingId === stagingId) unlinkSync(staged); // only our own uncommitted stage
      throw error;
    } finally { if (store.db.isTransaction) unlock(ok); }
    await hooks.afterCommit?.();
    lock();
    try { return { created: true, publication: publish(stagingId), credentialPath }; } finally { unlock(true); }
  } finally { store.close(); }
}

function insertFixtures(store, prepared, stagingId) {
    const now = new Date().toISOString();
    {
      for (const f of prepared) {
        // Fictional fixtures are created verified: they are explicit local setup, never a public signup.
        store.run('INSERT INTO users(id,email,display_name,password_hash,created_at,email_verified_at) VALUES(?,?,?,?,?,?)', f.id, f.email, f.name, f.hash, now, now);
        if (f.role === 'operations') store.run('INSERT INTO operations_grants(user_id) VALUES(?)', f.id);
        if (!f.company) continue;
        store.run("INSERT INTO companies(id,name,description,status,revision,provenance,created_at) VALUES(?,?,?,'published',1,'fictional-development',?)", f.companyId, f.company.name, f.company.description, now);
        store.run("INSERT INTO memberships(user_id,company_id,role) VALUES(?,?,'owner')", f.id, f.companyId);
        for (const s of f.company.services) store.run("INSERT INTO services(id,company_id,data_json,status,revision,updated_at) VALUES(?,?,?,'published',1,?)", randomUUID(), f.companyId, JSON.stringify(s), now);
      }
      store.run("INSERT INTO bootstrap_flags(name,created_at) VALUES('rebuild-fixtures-v1',?)", now);
      store.run('INSERT INTO bootstrap_flags(name,created_at) VALUES(?,?)', `staging:${stagingId}`, now);
    }
}
