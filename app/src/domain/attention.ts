import type { Job, RequestSummary } from '../lib/types.ts';
import { paymentTodo } from './payment.ts';

export type AttentionItem = { key: string; kind: 'request' | 'job'; id: string; title: string; action: string; detail: string; at: string; urgent: boolean };

/**
 * The next useful action for the viewer on each record, derived only from
 * server state. Records waiting on the other party are not listed.
 */
export function companyAttention(requests: RequestSummary[], jobs: Job[]): AttentionItem[] {
  const items: AttentionItem[] = [];
  for (const r of requests) {
    if (r.viewerRole !== 'company') continue;
    const base = { kind: 'request' as const, id: r.id, title: r.title, at: r.lastMessageAt || r.updatedAt };
    if (r.status === 'with_company' && !r.latestOffer) items.push({ ...base, key: `r:${r.id}:new`, action: 'Reply or send a quote', detail: `New request · ${r.category}`, urgent: true });
    else if (r.status === 'offer_available' && r.latestOffer?.expired) items.push({ ...base, key: `r:${r.id}:exp`, action: 'Offer expired — send a new one', detail: `Version ${r.latestOffer.version} expired`, urgent: false });
    else if (r.awaitingReply) items.push({ ...base, key: `r:${r.id}:msg`, action: 'Customer is waiting for a reply', detail: r.number, urgent: true });
  }
  for (const j of jobs) {
    if (j.viewerRole !== 'company') continue;
    const step = jobStep(j), pay = paymentTodo(j.payment, 'company');
    if (step.mine) items.push({ key: `j:${j.id}`, kind: 'job', id: j.id, title: j.title, action: step.label, detail: j.number, at: j.updatedAt, urgent: true });
    else if (pay) items.push({ key: `j:${j.id}:pay`, kind: 'job', id: j.id, title: j.title, action: pay, detail: j.number, at: j.updatedAt, urgent: false });
  }
  return items.sort((a, b) => Number(b.urgent) - Number(a.urgent) || b.at.localeCompare(a.at));
}

export function customerAttention(requests: RequestSummary[], jobs: Job[]): AttentionItem[] {
  const items: AttentionItem[] = [];
  for (const r of requests) {
    if (r.viewerRole !== 'customer') continue;
    const base = { kind: 'request' as const, id: r.id, title: r.title, at: r.updatedAt };
    if (r.status === 'offer_available' && r.latestOffer && !r.latestOffer.expired) items.push({ ...base, key: `r:${r.id}:offer`, action: 'Review the offer', detail: r.companyName || '', urgent: true });
    else if (r.awaitingReply) items.push({ ...base, key: `r:${r.id}:msg`, action: 'New message', detail: r.companyName || '', urgent: true });
  }
  for (const j of jobs) {
    if (j.viewerRole !== 'customer') continue;
    const step = jobStep(j), pay = paymentTodo(j.payment, 'customer');
    if (step.mine) items.push({ key: `j:${j.id}`, kind: 'job', id: j.id, title: j.title, action: step.label, detail: j.companyName, at: j.updatedAt, urgent: true });
    else if (pay) items.push({ key: `j:${j.id}:pay`, kind: 'job', id: j.id, title: j.title, action: pay, detail: j.companyName, at: j.updatedAt, urgent: true });
  }
  return items.sort((a, b) => b.at.localeCompare(a.at));
}

/** Whose turn it is on a job, and the plain-language next step. */
export function jobStep(j: Pick<Job, 'status' | 'viewerRole' | 'arrangement' | 'cancellationRequestedBy'>): { label: string; mine: boolean } {
  const me = j.viewerRole, company = me === 'company';
  if (me === 'operations') return { label: j.status === 'issue_open' ? 'Issue open — record an outcome in the operations console' : 'Read-only for Paid operations', mine: false };
  switch (j.status) {
    case 'agreed': return { label: 'Propose a time and arrangements', mine: me === 'customer' || company };
    case 'arrangements_proposed': {
      const theirs = j.arrangement?.proposedBy !== me;
      return theirs ? { label: 'Confirm or change the proposed arrangements', mine: true } : { label: 'Waiting for the other party to confirm arrangements', mine: false };
    }
    case 'scheduled': return company ? { label: 'Start the work when you arrive', mine: true } : { label: 'Scheduled — the company starts the work', mine: false };
    case 'in_progress': return company ? { label: 'Report the work as complete', mine: true } : { label: 'Work in progress', mine: false };
    case 'completion_reported': return company ? { label: 'Waiting for the customer to confirm completion', mine: false } : { label: 'Confirm the work is complete', mine: true };
    case 'cancellation_requested': return j.cancellationRequestedBy !== me ? { label: 'Respond to the cancellation request', mine: true } : { label: 'Waiting for the other party to respond to cancellation', mine: false };
    case 'issue_open': return { label: 'Paid operations is reviewing an issue', mine: false };
    case 'completed': return { label: 'Completed', mine: false };
    case 'cancelled': return { label: 'Cancelled', mine: false };
  }
}
