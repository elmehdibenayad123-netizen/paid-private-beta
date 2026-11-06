import type { CatalogCompany, Mode, Service } from '../lib/types.ts';

/**
 * One company, built only from the services that matched the search. `services`
 * are the matched ones; the company’s full published list is on its profile.
 * `description` is the company’s own text when the catalog supplied it, else null.
 */
export type CompanyResult = { companyId: string; companyName: string; description: string | null; services: Service[]; categories: string[]; modes: Mode[]; areas: string[]; sample: boolean };

/**
 * Groups matched services into one result per company, keyed by the stable companyId
 * (never the name). Only published services count: hidden, draft and paused listings
 * never appear in public results even if they reach this function. Company identities
 * without a matching service are ignored, so a description never creates a result.
 */
export function groupByCompany(services: Service[], companies: CatalogCompany[] = []): CompanyResult[] {
  const info = new Map(companies.map(c => [c.id, c]));
  const byId = new Map<string, CompanyResult>();
  for (const s of services) {
    if (s.status !== 'published') continue;
    let g = byId.get(s.companyId);
    if (!g) {
      const known = info.get(s.companyId);
      g = { companyId: s.companyId, companyName: known?.name || s.companyName, description: known?.description.trim() || null, services: [], categories: [], modes: [], areas: [], sample: false };
      byId.set(s.companyId, g);
    }
    g.services.push(s);
    // Fixture provenance: a service's `sample` comes from its company, so any matched sample service marks the company.
    if (s.sample) g.sample = true;
    if (!g.categories.includes(s.category)) g.categories.push(s.category);
    if (!g.modes.includes(s.mode)) g.modes.push(s.mode);
    for (const area of s.areas) if (!g.areas.includes(area)) g.areas.push(area);
  }
  return [...byId.values()].sort((a, b) => a.companyName.localeCompare(b.companyName) || a.companyId.localeCompare(b.companyId));
}

/** English plural for the nouns used here: consonant + y → ies (company → companies); otherwise + s. */
function pluralOf(word: string): string {
  return /[^aeiou]y$/i.test(word) ? `${word.slice(0, -1)}ies` : `${word}s`;
}

/** Plain-language count: a company count is never a service count, so each is labelled by what it counts. */
export function countLabel(n: number, singular: string, plural = pluralOf(singular)): string {
  return `${n} ${n === 1 ? singular : plural}`;
}

/** Facts for a company profile, from its published services only. Coverage belongs to the services, so it is reported per mode. */
export type CompanyFacts = { categories: { name: string; count: number }[]; remote: number; atCustomer: { count: number; areas: string[] }; legacy: number };
export function companyFacts(services: Service[]): CompanyFacts {
  const cats = new Map<string, number>();
  const areas: string[] = [];
  let remote = 0, atCustomer = 0, legacy = 0;
  for (const s of services) {
    if (s.status !== 'published') continue;
    cats.set(s.category, (cats.get(s.category) || 0) + 1);
    if (s.mode === 'remote') remote++;
    else if (s.mode === 'customer_location') { atCustomer++; for (const a of s.areas) if (!areas.includes(a)) areas.push(a); }
    else legacy++;
  }
  return { categories: [...cats].map(([name, count]) => ({ name, count })), remote, atCustomer: { count: atCustomer, areas: areas.sort() }, legacy };
}
