// Administrative opens of the configured database (invitations, operator
// provisioning) from the CLI. The store is opened with the same validated
// account configuration the server uses, so a private-staging database is never
// opened with the payment simulator or its startup reconciliation enabled, and
// the same link/protected-path checks apply. Nothing here listens on a port.
import { Marketplace } from './marketplace.mjs';

export function openAdmin(config) {
  return new Marketplace(config.dbPath, {
    accounts: { mailer: config.mailer, linkOrigin: config.linkOrigin, inviteOnly: config.inviteOnly, paymentsEnabled: config.paymentsEnabled },
    // Even in development the admin path never auto-delivers simulated provider events.
    payments: { autoDeliver: false },
  });
}
