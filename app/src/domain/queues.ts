import type { Job, RequestSummary } from '../lib/types.ts';

/**
 * Company work queues, shared by the overview counts and the filtered Inbox/Jobs
 * lists so a tile's number always matches the list it opens. Each record lands in
 * at most one queue; only records the server marks as the company's own count.
 */
export type RequestQueue = 'answer' | 'quotes';
export type JobQueue = 'arrange' | 'active' | 'finished';

export const REQUEST_QUEUES: { key: RequestQueue; label: string }[] = [
  { key: 'answer', label: 'To answer' },
  { key: 'quotes', label: 'Quote with customer' },
];
export const JOB_QUEUES: { key: JobQueue; label: string }[] = [
  { key: 'arrange', label: 'To arrange' },
  { key: 'active', label: 'Active' },
  { key: 'finished', label: 'Finished' },
];

/** answer: new, customer waiting on a reply, or the quote expired. quotes: a current, unexpired quote the customer hasn't answered. */
export function requestQueue(r: Pick<RequestSummary, 'viewerRole' | 'status' | 'awaitingReply' | 'latestOffer'>): RequestQueue | null {
  if (r.viewerRole !== 'company' || r.status === 'declined' || r.status === 'withdrawn') return null;
  if (r.awaitingReply) return 'answer';
  if (r.status === 'with_company') return 'answer';
  if (r.status === 'offer_available') return r.latestOffer && !r.latestOffer.expired ? 'quotes' : 'answer';
  return null;
}

/** arrange: agreed, time not yet confirmed. active: scheduled through completion report, or paused by an issue/cancellation. */
export function jobQueue(j: Pick<Job, 'viewerRole' | 'status'>): JobQueue | null {
  if (j.viewerRole !== 'company') return null;
  switch (j.status) {
    case 'agreed': case 'arrangements_proposed': return 'arrange';
    case 'scheduled': case 'in_progress': case 'completion_reported': case 'cancellation_requested': case 'issue_open': return 'active';
    case 'completed': case 'cancelled': return 'finished';
  }
}

/** Counts per queue; a queue with no records is absent (read it as `?? 0` once the data has loaded). */
export function countBy<T, K extends string>(items: T[], classify: (x: T) => K | null): Partial<Record<K, number>> {
  const out: Partial<Record<K, number>> = {};
  const seen = new Set<unknown>();
  for (const x of items) {
    const id = (x as { id?: unknown }).id;
    if (id !== undefined) { if (seen.has(id)) continue; seen.add(id); }
    const k = classify(x);
    if (k) out[k] = (out[k] ?? 0) + 1;
  }
  return out;
}
