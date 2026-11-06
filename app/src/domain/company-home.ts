import { JOB_QUEUES, REQUEST_QUEUES, type JobQueue, type RequestQueue } from './queues.ts';

/**
 * The rows on the company Home overview. Each row carries the queue key it
 * counts and the exact filtered list it opens, so the number on Home always
 * matches the rows behind the link. A null count means "not loaded or
 * unavailable" and is never rendered as 0.
 */
export type WorkQueueRow = { key: RequestQueue | JobQueue; label: string; help: string; destination: 'Inbox' | 'Jobs'; href: string; count: number | null };

const LABEL: Record<RequestQueue | JobQueue, string> = {
  answer: 'Requests to answer', quotes: 'Quotes with customers', arrange: 'Jobs to arrange', active: 'Active jobs', finished: 'Finished jobs',
};
// Short enough to stay on one or two lines at 320px beside the count; complete about what each queue holds.
const HELP: Record<RequestQueue | JobQueue, string> = {
  answer: 'New, or awaiting your reply',
  quotes: 'Awaiting the customer’s decision',
  arrange: 'Agreed, time not confirmed',
  active: 'Scheduled, underway, or paused by an issue or cancellation',
  finished: 'Completed or cancelled',
};

export function workQueueRows(reqCounts: Partial<Record<RequestQueue, number>> | null, jobCounts: Partial<Record<JobQueue, number>> | null): WorkQueueRow[] {
  const rows: WorkQueueRow[] = [];
  for (const q of REQUEST_QUEUES) rows.push({ key: q.key, label: LABEL[q.key], help: HELP[q.key], destination: 'Inbox', href: `/business/inbox?filter=${q.key}`, count: reqCounts ? reqCounts[q.key] ?? 0 : null });
  // Finished work is reachable from the Jobs list; it is not a queue that needs the company's attention.
  for (const q of JOB_QUEUES) if (q.key !== 'finished') rows.push({ key: q.key, label: LABEL[q.key], help: HELP[q.key], destination: 'Jobs', href: `/business/jobs?filter=${q.key}`, count: jobCounts ? jobCounts[q.key] ?? 0 : null });
  return rows;
}
