import type { Job } from '../lib/types.ts';

export type PaymentQueueKey = 'to_request' | 'awaiting_customer' | 'pending_confirmation' | 'confirmed' | 'blocked';

export const PAYMENT_QUEUES: { key: PaymentQueueKey; label: string; help: string }[] = [
  { key: 'to_request', label: 'Ready to request', help: 'Work is complete and no payment has been requested yet.' },
  { key: 'awaiting_customer', label: 'Awaiting customer', help: 'Payment is requested, or the customer’s last test checkout didn’t finish.' },
  { key: 'pending_confirmation', label: 'Confirming', help: 'The customer authorised the test payment; the provider hasn’t confirmed it yet.' },
  { key: 'confirmed', label: 'Confirmed', help: 'The test provider confirmed payment. Bank settlement is not reported by Paid.' },
  { key: 'blocked', label: 'Blocked', help: 'Payment can’t move right now: an issue or cancellation is open, or the total or company can’t be charged.' },
];

/** Queues whose amounts are meaningful to total. Blocked jobs have no requestable amount, so they are counted only. */
const TOTALLED = new Set<PaymentQueueKey>(['to_request', 'awaiting_customer', 'pending_confirmation', 'confirmed']);

/**
 * The payment queue a company job belongs to, from server state only. Each job
 * sits in at most one queue. Null means there is nothing for the company to
 * track yet (work not complete) or the viewer is not the company side.
 */
export function paymentQueueFor(job: Pick<Job, 'viewerRole' | 'payment'>): PaymentQueueKey | null {
  if (job.viewerRole !== 'company') return null;
  const p = job.payment;
  // A provider-confirmed receipt is a durable fact; an authorised payment may already be moving.
  // Neither is relabelled by the company's current status.
  if (p.state === 'paid') return 'confirmed';
  if (p.state === 'pending') return 'pending_confirmation';
  if (p.blockedReason === 'company_unavailable' || p.state === 'on_hold') return 'blocked';
  switch (p.state) {
    case 'not_due': return null;
    case 'not_requested': return p.canRequest ? 'to_request' : 'blocked';
    case 'requested': case 'checkout_open': case 'failed': case 'canceled': return 'awaiting_customer';
  }
}

export type QueueAmount = { fils: number; basis: 'confirmed' | 'requested' | 'agreed' };

/**
 * The exact amount behind a row, and what it is: the receipt for a confirmed payment,
 * the payment request where one exists, otherwise the accepted agreement's total
 * (`payment.amountFils`, always a positive server value). Never a placeholder zero.
 */
export function queueAmount(job: Pick<Job, 'payment'>): QueueAmount {
  const p = job.payment;
  if (p.receipt) return { fils: p.receipt.amountFils, basis: 'confirmed' };
  if (p.request) return { fils: p.request.amountFils, basis: 'requested' };
  return { fils: p.amountFils, basis: 'agreed' };
}

export type PaymentQueue = { jobs: Job[]; totalFils: number | null };
export type PaymentQueues = Record<PaymentQueueKey, PaymentQueue>;

/**
 * Groups company jobs into payment queues, newest first. Duplicate job ids count
 * once. `totalFils` is null for queues whose amounts aren’t totalled (blocked).
 */
export function groupPaymentQueues(jobs: Job[]): PaymentQueues {
  const out = Object.fromEntries(PAYMENT_QUEUES.map(q => [q.key, { jobs: [] as Job[], totalFils: null as number | null }])) as PaymentQueues;
  const seen = new Set<string>();
  for (const job of [...jobs].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))) {
    if (seen.has(job.id)) continue;
    seen.add(job.id);
    const key = paymentQueueFor(job);
    if (key) out[key].jobs.push(job);
  }
  for (const q of PAYMENT_QUEUES) {
    const bucket = out[q.key];
    if (TOTALLED.has(q.key)) bucket.totalFils = bucket.jobs.reduce((sum, j) => sum + queueAmount(j).fils, 0);
  }
  return out;
}
