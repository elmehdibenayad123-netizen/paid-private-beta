import type { CompanyStatus, JobStatus, RequestStatus, ServiceStatus } from '../lib/types.ts';

export type Tone = 'info' | 'warn' | 'error' | 'success' | 'neutral' | 'lime';
type Label = { label: string; tone: Tone };

export const requestStatus: Record<RequestStatus, Label> = {
  submitted: { label: 'Finding a company', tone: 'info' },
  with_company: { label: 'With company', tone: 'info' },
  offer_available: { label: 'Offer ready', tone: 'lime' },
  accepted: { label: 'Agreed', tone: 'success' },
  declined: { label: 'Declined', tone: 'neutral' },
  withdrawn: { label: 'Withdrawn', tone: 'neutral' },
};
export const jobStatus: Record<JobStatus, Label> = {
  agreed: { label: 'Agreed · arrange next', tone: 'lime' },
  arrangements_proposed: { label: 'Arrangements proposed', tone: 'info' },
  scheduled: { label: 'Scheduled', tone: 'success' },
  in_progress: { label: 'In progress', tone: 'info' },
  completion_reported: { label: 'Completion reported', tone: 'lime' },
  completed: { label: 'Completed', tone: 'success' },
  cancellation_requested: { label: 'Cancellation requested', tone: 'warn' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
  issue_open: { label: 'Issue under review', tone: 'warn' },
};
export const serviceStatus: Record<ServiceStatus, Label & { help: string }> = {
  draft: { label: 'Draft', tone: 'neutral', help: 'Only your company can see it.' },
  published: { label: 'Published', tone: 'success', help: 'Customers can find and request it.' },
  paused: { label: 'Paused', tone: 'warn', help: 'Hidden from customers; existing requests continue.' },
};
export const companyStatus: Record<CompanyStatus, Label & { help: string }> = {
  pending: { label: 'Under review', tone: 'warn', help: 'Paid is reviewing your application. You can prepare services now and publish once approved.' },
  published: { label: 'Live', tone: 'success', help: 'Your published services are visible to customers.' },
  suspended: { label: 'Suspended', tone: 'error', help: 'New requests, offers and work updates are paused. You can still read records, cancel safely and report issues.' },
};
export const terminalJob = (s: JobStatus) => s === 'completed' || s === 'cancelled';
export const openRequest = (s: RequestStatus) => s === 'submitted' || s === 'with_company' || s === 'offer_available';
