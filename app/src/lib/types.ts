export type Mode = 'customer_location' | 'provider_location' | 'remote';
export type CompanyStatus = 'pending' | 'published' | 'suspended';
export type Role = 'customer' | 'company' | 'operations';
export type User = { id: string; displayName: string; email: string; emailVerified: boolean; companyId: string | null; companyName: string | null; companyStatus: CompanyStatus | null; companyRole: 'owner' | 'member' | null; isOperations: boolean };
export type Company = { id: string; name: string; description: string; status: CompanyStatus; revision: number; sample: boolean };
export type ServiceStatus = 'draft' | 'published' | 'paused';
export type Service = { id: string; companyId: string; companyName: string; title: string; description: string; category: string; mode: Mode; areas: string[]; priceBasis: 'quote'; status: ServiceStatus; revision: number; updatedAt: string; sample: boolean };
export type Category = { name: string; count: number };
/** Public identity of a company with at least one matching service (from the same catalog read). */
export type CatalogCompany = { id: string; name: string; description: string };
export type Catalog = { services: Service[]; companies?: CatalogCompany[]; categories: Category[]; areas: string[]; total: number };
export type HistoryEvent = { kind: string; text: string; note: string | null; fromStatus: string | null; toStatus: string | null; actorSide: Role; actorLabel: string; at: string };
export type Offer = { id: string; number: string; version: number; companyName: string; scope: string; exclusions: string; priceCents: number; currency: 'AED'; proposedWindow: string; validUntil: string; issuedAt: string };
export type OfferEntry = { offer: Offer; digest: string; state: 'current' | 'replaced' | 'accepted' | 'closed'; expired: boolean };
export type RequestStatus = 'submitted' | 'with_company' | 'offer_available' | 'accepted' | 'declined' | 'withdrawn';
export type RequestSummary = {
  id: string; number: string; title: string; category: string; mode: Mode; area: string; preferredWindow: string; status: RequestStatus; revision: number;
  createdAt: string; updatedAt: string; companyId: string | null; companyName: string | null; companyEligible: boolean; serviceId: string | null; serviceTitle: string | null;
  latestOffer: { version: number; priceCents: number; validUntil: string; expired: boolean } | null; messageCount: number; lastMessageAt: string | null; awaitingReply: boolean;
  jobId: string | null; viewerRole: Role;
};
export type JobStatus = 'agreed' | 'arrangements_proposed' | 'scheduled' | 'in_progress' | 'completion_reported' | 'completed' | 'cancellation_requested' | 'cancelled' | 'issue_open';
export type Arrangement = { window: string; note: string; proposedBy: 'customer' | 'company'; proposedAt?: string; confirmedAt: string | null };
export type Job = {
  id: string; number: string; requestId: string; title: string; companyId: string; companyName: string; companyEligible: boolean; status: JobStatus; previousStatus: JobStatus | null;
  revision: number; acceptedAt: string; updatedAt: string; offer: Offer; offerDigest: string; agreement: { requestedDetails: string; mode: Mode; area: string };
  arrangement: Arrangement | null; cancellationRequestedBy: 'customer' | 'company' | null; issueRaisedBy: 'customer' | 'company' | null; viewerRole: Role; history: HistoryEvent[];
  payment: Payment;
};
/** Server-derived; the app never infers "paid" from navigation or local state. */
export type PaymentState = 'not_due' | 'not_requested' | 'requested' | 'checkout_open' | 'pending' | 'failed' | 'canceled' | 'on_hold' | 'paid';
export type AttemptStatus = 'requires_payment' | 'pending' | 'completed' | 'failed' | 'canceled';
export type Receipt = {
  id: string; number: string; jobId: string; jobNumber: string; jobTitle: string; invoiceNumber: string; amountFils: number; currency: 'AED';
  payee: { companyId: string; name: string }; offer: { number: string; version: number; digest: string };
  provider: { id: string; label: string; reference: string; method: string }; paymentStatus: 'confirmed'; settlement: 'not_reported'; testMode: boolean; confirmedAt: string;
};
export type Payment = {
  state: PaymentState; testMode: boolean; amountFils: number; currency: 'AED'; payeeName: string;
  provider: { id: string; label: string; method: string; minimumFils: number };
  canRequest: boolean; canPay: boolean; blockedReason: 'below_minimum' | 'company_unavailable' | 'payments_unavailable' | null;
  request: { id: string; number: string; amountFils: number; currency: 'AED'; payeeName: string; payeeCompanyId: string; offerNumber: string; offerVersion: number; offerDigest: string; status: 'open' | 'paid'; requestedAt: string; paidAt: string | null } | null;
  attempt: { id: string; number: number; status: AttemptStatus; createdAt: string; updatedAt: string } | null;
  checkoutSession: string | null; receipt: Receipt | null;
};
export type TestCheckout = { provider: string; testMode: true; method: string; merchantName: string; amountFils: number; currency: 'AED'; reference: string; status: AttemptStatus; providerRef: string };
export type RequestDetail = RequestSummary & { details: string; offer: Offer | null; offerDigest: string | null; offers: OfferEntry[]; job: Job | null; history: HistoryEvent[]; serverTime: string };
export type Message = { id: string; text: string; senderSide: Role; senderLabel: string; isOwn: boolean; createdAt: string };
export type Notification = { id: string; title: string; body: string; requestId: string | null; jobId: string | null; createdAt: string; readAt: string | null };
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type Payload = Record<string, Json>;
/** What a confirmed mutation response must contain before the client accepts it. */
export type Expectation = { key: string; id?: string; revision?: number; offerId?: string; offerVersion?: number; offerDigest?: string };

const obj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const txt = (v: unknown): v is string => typeof v === 'string';
const id = (v: unknown): v is string => txt(v) && v.trim().length > 0;
const pos = (v: unknown) => Number.isSafeInteger(v) && (v as number) > 0;
const instant = (v: unknown) => txt(v) && Number.isFinite(Date.parse(v));
const MODES = ['customer_location', 'provider_location', 'remote'];

export const isUser = (v: unknown): v is User => obj(v) && id(v.id) && txt(v.displayName) && id(v.email) && typeof v.emailVerified === 'boolean' && (v.companyId === null || id(v.companyId)) && typeof v.isOperations === 'boolean';
export const isCompany = (v: unknown): v is Company => obj(v) && id(v.id) && id(v.name) && txt(v.description) && ['pending', 'published', 'suspended'].includes(v.status) && pos(v.revision);
export const isService = (v: unknown): v is Service => obj(v) && id(v.id) && id(v.companyId) && id(v.title) && id(v.category) && MODES.includes(v.mode) && Array.isArray(v.areas) && ['draft', 'published', 'paused'].includes(v.status) && pos(v.revision);
export const isOffer = (v: unknown): v is Offer => obj(v) && id(v.id) && pos(v.version) && pos(v.priceCents) && v.currency === 'AED' && instant(v.validUntil) && txt(v.scope);
export const isRequestSummary = (v: unknown): v is RequestSummary => obj(v) && id(v.id) && id(v.title) && pos(v.revision) && ['customer', 'company', 'operations'].includes(v.viewerRole) && MODES.includes(v.mode);
const PAYMENT_STATES = ['not_due', 'not_requested', 'requested', 'checkout_open', 'pending', 'failed', 'canceled', 'on_hold', 'paid'];
export const isReceipt = (v: unknown): v is Receipt => obj(v) && id(v.id) && id(v.number) && id(v.jobId) && pos(v.amountFils) && v.currency === 'AED' && obj(v.payee) && id(v.payee.name) &&
  v.paymentStatus === 'confirmed' && v.settlement === 'not_reported' && typeof v.testMode === 'boolean' && instant(v.confirmedAt);
export const isPayment = (v: unknown): v is Payment => obj(v) && PAYMENT_STATES.includes(v.state) && pos(v.amountFils) && v.currency === 'AED' && txt(v.payeeName) &&
  typeof v.canRequest === 'boolean' && typeof v.canPay === 'boolean' && (v.request === null || (obj(v.request) && id(v.request.id) && pos(v.request.amountFils))) &&
  (v.receipt === null || isReceipt(v.receipt)) && (v.state !== 'paid' || isReceipt(v.receipt));
export const isJob = (v: unknown): v is Job => obj(v) && id(v.id) && id(v.requestId) && pos(v.revision) && isOffer(v.offer) && txt(v.offerDigest) && Array.isArray(v.history) && ['customer', 'company', 'operations'].includes(v.viewerRole) && isPayment(v.payment);
export const isTestCheckout = (v: unknown): v is TestCheckout => obj(v) && v.testMode === true && id(v.merchantName) && pos(v.amountFils) && v.currency === 'AED' && id(v.reference) &&
  ['requires_payment', 'pending', 'completed', 'failed', 'canceled'].includes(v.status);
export const isRequestDetail = (v: unknown): v is RequestDetail => isRequestSummary(v) && txt((v as any).details) && Array.isArray((v as any).offers) && Array.isArray((v as any).history) && ((v as any).job === null || isJob((v as any).job));
export const isMessage = (v: unknown): v is Message => obj(v) && id(v.id) && txt(v.text) && typeof v.isOwn === 'boolean' && instant(v.createdAt);
const isCatalogCompany = (v: unknown) => obj(v) && id(v.id) && id(v.name) && txt(v.description);
export const isCatalog = (v: unknown): v is Catalog => obj(v) && Array.isArray(v.services) && v.services.every(isService) && Array.isArray(v.categories) && Array.isArray(v.areas) &&
  (v.companies === undefined || (Array.isArray(v.companies) && v.companies.every(isCatalogCompany)));

/** Accept a write only when the response proves the intended record changed as expected. */
export function verifyMutation(data: unknown, expected: Expectation): boolean {
  if (!obj(data)) return false;
  const v = data[expected.key];
  const guards: Record<string, (x: unknown) => boolean> = {
    request: isRequestDetail, job: isJob, company: isCompany, service: isService, user: isUser, message: isMessage,
    report: x => obj(x) && id(x.id), deletionRequest: x => obj(x) && id(x.id), blocked: x => typeof x === 'boolean',
    notification: x => obj(x) && id(x.id), marked: x => Number.isSafeInteger(x),
    membership: x => obj(x) && id(x.userId) && typeof x.active === 'boolean' && pos(x.revision),
  };
  if (!guards[expected.key]?.(v)) return false;
  if (expected.id && (v.id ?? v.userId) !== expected.id) return false;
  if (expected.revision !== undefined && v.revision !== expected.revision + 1) return false;
  if (expected.offerId) {
    const r = v as RequestDetail;
    return r.status === 'accepted' && !!r.job && r.offer?.id === expected.offerId && r.offer.version === expected.offerVersion && r.job.offerDigest === expected.offerDigest;
  }
  return true;
}
