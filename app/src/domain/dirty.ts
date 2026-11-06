import type { Mode } from '../lib/types.ts';
import { parseAed } from '../lib/format.ts';

// "Unsaved changes" rules for editors. Values are compared the way the server
// stores them (trimmed text; remote services keep no areas), so reverting an
// edit makes the form clean again and a confirmed save leaves nothing dirty.

export type ServiceFields = { title: string; description: string; category: string; mode: Mode; areas: string[] };
export const EMPTY_SERVICE: ServiceFields = { title: '', description: '', category: '', mode: 'customer_location', areas: [] };
/** The editable fields of a saved service, in the editor's shape. */
export const serviceFieldsOf = (s: ServiceFields): ServiceFields => ({ title: s.title, description: s.description, category: s.category, mode: s.mode, areas: s.areas });

const effectiveAreas = (f: ServiceFields) => (f.mode === 'remote' ? [] : f.areas.map(a => a.trim()));
const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * True when the service form differs from what is saved (or from a blank new service).
 * `pendingArea` is text typed into "Add an area" but not yet added; it counts only while
 * the area field is shown (not for a remote service, where it is hidden).
 */
export function serviceDirty(draft: ServiceFields, saved: ServiceFields | null, pendingArea = ''): boolean {
  const base = saved ?? EMPTY_SERVICE;
  if (draft.mode !== 'remote' && pendingArea.trim()) return true;
  return draft.title.trim() !== base.title.trim() || draft.description.trim() !== base.description.trim() ||
    draft.category.trim() !== base.category.trim() || draft.mode !== base.mode || !sameList(effectiveAreas(draft), effectiveAreas(base));
}

export type QuoteFields = { scope: string; exclusions: string; total: string; timing: string; days: number };

/** True when the quote composer differs from how it opened (prefilled from the current offer, if any). */
export function quoteDirty(current: QuoteFields, initial: QuoteFields): boolean {
  const amount = (s: string) => { const f = parseAed(s); return f === null ? `raw:${s.trim()}` : `fils:${f}`; };
  return current.scope.trim() !== initial.scope.trim() || current.exclusions.trim() !== initial.exclusions.trim() ||
    amount(current.total) !== amount(initial.total) || current.timing.trim() !== initial.timing.trim() || current.days !== initial.days;
}
