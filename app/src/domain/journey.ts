import type { JobStatus, PaymentState, RequestStatus } from '../lib/types.ts';

export type StageKey = 'request' | 'quote' | 'agreed' | 'arranged' | 'work' | 'payment';
export type StageState = 'done' | 'current' | 'upcoming' | 'stopped';
export type Stage = { key: StageKey; label: string; state: StageState };

const ORDER: { key: StageKey; label: string }[] = [
  { key: 'request', label: 'Request' },
  { key: 'quote', label: 'Quote' },
  // Neutral phase names: the state word ("Now", "done", "Stopped") says how far each phase is, never the label.
  { key: 'agreed', label: 'Agreement' },
  { key: 'arranged', label: 'Arrangements' },
  { key: 'work', label: 'Work' },
  { key: 'payment', label: 'Payment' },
];

export type JourneyInput = {
  requestStatus: RequestStatus;
  hadOffer: boolean;
  job?: { status: JobStatus; previousStatus: JobStatus | null; arrangementConfirmed: boolean; paymentState: PaymentState } | null;
};

/** Where an active (or paused) job stands, ignoring cancellation/issue overlays. */
function jobStage(status: JobStatus, arrangementConfirmed: boolean): StageKey {
  switch (status) {
    case 'agreed': case 'arrangements_proposed': return 'arranged';
    case 'scheduled': case 'in_progress': case 'completion_reported': return 'work';
    case 'completed': return 'payment';
    default: return arrangementConfirmed ? 'work' : 'arranged';
  }
}

/**
 * The single request → job → payment journey, from server state only. A request has
 * one assigned company; "Quote" is that company’s offer, never competing bids.
 * Payment is done only when the server reports a confirmed payment, never from job
 * completion. A declined, withdrawn or cancelled journey stops at the stage it reached.
 */
export function journeyStages({ requestStatus, hadOffer, job }: JourneyInput): Stage[] {
  let current: StageKey = 'request', stopped = false, allDone = false;
  if (job) {
    const base = job.status === 'cancellation_requested' || job.status === 'issue_open' ? (job.previousStatus ?? 'agreed') : job.status;
    current = jobStage(base, job.arrangementConfirmed);
    if (job.status === 'cancelled') stopped = true;
    if (job.status === 'completed' && job.paymentState === 'paid') allDone = true;
  } else {
    switch (requestStatus) {
      case 'submitted': current = 'request'; break;
      case 'with_company': case 'offer_available': current = 'quote'; break;
      // Accepted but the job isn't loaded here: the agreement exists, arranging is next.
      case 'accepted': current = 'arranged'; break;
      case 'declined': case 'withdrawn': current = hadOffer ? 'quote' : 'request'; stopped = true; break;
    }
  }
  const at = ORDER.findIndex(s => s.key === current);
  return ORDER.map((s, i): Stage => ({ ...s, state: allDone || i < at ? 'done' : i === at ? (stopped ? 'stopped' : 'current') : 'upcoming' }));
}
