import type { MarketplaceClient } from './client.ts';

/**
 * Account routes that carry no session secret. Confirmation and reset tokens
 * are posted explicitly (never consumed by merely opening a link), and the
 * answers say only what the server established.
 */
export const account = {
  /** Resend the confirmation link to the signed-in, still unconfirmed account. Older links stop working. */
  resendVerification: (client: MarketplaceClient) => client.request<{ sent: boolean; alreadyVerified: boolean }>('/v1/auth/verify/request', { method: 'POST', body: {}, validate: v => typeof (v as any)?.sent === 'boolean' }),
  /** Consume a confirmation token once. Works whether or not this device is signed in; the answer names the confirmed account. */
  confirmEmail: (client: MarketplaceClient, token: string) => client.request<{ verified: true; accountId: string; email: string }>('/v1/auth/verify/confirm', { method: 'POST', body: { token }, public: true,
    validate: v => (v as any)?.verified === true && typeof (v as any)?.accountId === 'string' && typeof (v as any)?.email === 'string' }),
  /** Neutral: the same answer whether or not an account exists for the address. */
  forgotPassword: (client: MarketplaceClient, email: string) => client.request<{ accepted: true }>('/v1/auth/password/forgot', { method: 'POST', body: { email }, public: true, validate: v => (v as any)?.accepted === true }),
  /** Changes the password and ends every existing session; nobody is signed in by this. */
  resetPassword: (client: MarketplaceClient, token: string, password: string) => client.request<{ reset: true }>('/v1/auth/password/reset', { method: 'POST', body: { token, password }, public: true, validate: v => (v as any)?.reset === true }),
};
