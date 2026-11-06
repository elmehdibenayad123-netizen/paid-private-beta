import type { RequestDetail } from '../lib/types.ts';

/** Who can read a request's conversation, as the API actually allows it. */
export function whoCanRead(r: Pick<RequestDetail, 'viewerRole' | 'companyName'>): string {
  if (r.viewerRole === 'company') return 'You, the customer and authorised Paid operations staff can read these messages.';
  if (!r.companyName) return 'Paid operations can read these messages now. The company Paid assigns to your request will be able to read them too.';
  return `You, ${r.companyName} and authorised Paid operations staff can read these messages.`;
}
