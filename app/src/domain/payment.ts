import { aed } from '../lib/format.ts';
import type { JobStatus, Payment, Role } from '../lib/types.ts';
import type { Tone } from './status.ts';

export const TEST_MARK = 'Test checkout · No money moves';
export type PaymentAction = 'request' | 'pay' | 'resume' | 'check' | 'receipt';
export type PaymentPanel = { title: string; body: string; pill: { label: string; tone: Tone }; action: PaymentAction | null; actionLabel: string | null; canCancelCheckout: boolean };

/**
 * What the job's payment panel says and the one action it offers, from server
 * state only. Paid is shown only when the server holds a provider-confirmed
 * receipt; bank settlement is never reported by this flow.
 */
export function paymentPanel(p: Payment, role: Role, jobStatus: JobStatus): PaymentPanel {
  const total = aed(p.request?.amountFils ?? p.amountFils), payee = p.request?.payeeName ?? p.payeeName, customer = role === 'customer', company = role === 'company';
  const none = { action: null, actionLabel: null, canCancelCheckout: false };
  const unavailable = p.blockedReason === 'company_unavailable';
  // Private beta: no payment provider is connected. Nothing can be requested or paid through Paid; the offer total is unchanged.
  if (p.blockedReason === 'payments_unavailable' && p.state !== 'paid') {
    return { title: 'Payment', body: 'Payments through Paid aren’t available in this private beta yet. The agreed total stays as shown in the offer.', pill: { label: 'Not available', tone: 'neutral' }, ...none };
  }
  switch (p.state) {
    case 'paid':
      return { title: 'Payment confirmed', body: `${aed(p.receipt!.amountFils)} to ${p.receipt!.payee.name}. Bank settlement not reported.`, pill: { label: 'Payment confirmed', tone: 'success' }, action: 'receipt', actionLabel: 'View receipt', canCancelCheckout: false };
    case 'pending':
      return { title: 'Confirming payment', body: customer ? 'The test provider hasn’t confirmed this payment yet. Don’t pay again; this updates by itself.' : 'The customer authorised the test payment. The provider hasn’t confirmed it yet.',
        pill: { label: 'Pending', tone: 'info' }, ...(customer ? { action: 'check' as const, actionLabel: 'Check status' } : { action: null, actionLabel: null }), canCancelCheckout: false };
    case 'not_due':
      return { title: 'Payment', body: company ? 'You can request the agreed total here once the customer confirms the job is complete.' : `When the job is complete, ${payee} can request the agreed total here.`, pill: { label: 'Not due yet', tone: 'neutral' }, ...none };
    case 'not_requested':
      if (company && p.canRequest) return { title: 'Request payment', body: `Ask the customer to pay the agreed ${total} for this job. The amount comes from the accepted offer.`, pill: { label: 'Not requested', tone: 'lime' }, action: 'request', actionLabel: `Request ${total}`, canCancelCheckout: false };
      if (company && p.blockedReason === 'below_minimum') return { title: 'Payment', body: `This total is below the test checkout’s ${aed(p.provider.minimumFils)} minimum, so it can’t be requested here.`, pill: { label: 'Not available', tone: 'neutral' }, ...none };
      if (company) return { title: 'Payment', body: 'Your company can’t request payments through Paid right now.', pill: { label: 'Not available', tone: 'warn' }, ...none };
      return { title: 'Payment', body: `${payee} hasn’t requested payment yet.`, pill: { label: 'Not requested', tone: 'neutral' }, ...none };
    case 'on_hold':
      return { title: 'Payment on hold', body: jobStatus === 'cancelled' ? 'This job was cancelled, so it can’t be charged.' : 'This job can’t be charged while an issue or cancellation is open. The request stays as it is.', pill: { label: 'On hold', tone: 'warn' }, ...none };
    case 'checkout_open':
      if (customer) return { title: `Pay ${payee}`, body: 'You started a test checkout and haven’t finished it.', pill: { label: 'Checkout open', tone: 'lime' }, action: 'resume', actionLabel: 'Continue checkout', canCancelCheckout: true };
      return { title: 'Waiting for the customer', body: 'The customer opened checkout but hasn’t finished it.', pill: { label: 'Checkout open', tone: 'info' }, ...none };
    case 'requested': case 'failed': case 'canceled': {
      const retry = p.state !== 'requested';
      const pill = p.state === 'failed' ? { label: 'Didn’t go through', tone: 'warn' as const } : p.state === 'canceled' ? { label: 'Checkout cancelled', tone: 'neutral' as const } : { label: 'Payment requested', tone: 'lime' as const };
      const note = p.state === 'failed' ? 'The last attempt was declined. Nothing was charged.' : p.state === 'canceled' ? 'The last checkout was cancelled. Nothing was charged.' : null;
      if (customer && unavailable) return { title: 'Payment', body: 'This company can’t receive payments through Paid right now.', pill: { label: 'Not available', tone: 'warn' }, ...none };
      if (customer) return { title: `Pay ${payee}`, body: note ? `${note} You can try again.` : `${payee} requested the agreed total for this job.`, pill, action: 'pay', actionLabel: retry ? `Try again · ${total}` : `Pay ${total}`, canCancelCheckout: false };
      return { title: 'Waiting for the customer to pay', body: note ?? `You requested ${total}. The customer pays on a test checkout.`, pill, ...none };
    }
  }
}

/** For attention queues: the viewer's own payment step on a job, if any. */
export function paymentTodo(p: Payment | undefined, role: Role): string | null {
  if (!p) return null;
  if (role === 'company' && p.canRequest) return 'Request payment';
  if (role === 'customer' && p.canPay && p.state !== 'checkout_open') return `Pay ${p.request?.payeeName ?? p.payeeName}`;
  if (role === 'customer' && p.canPay) return 'Finish checkout';
  return null;
}
