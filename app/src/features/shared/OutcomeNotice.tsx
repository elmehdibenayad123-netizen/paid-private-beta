import { router } from 'expo-router';
import { Notice } from '../../ui/components.tsx';
import { isUncertain, type ApiError } from '../../lib/client.ts';

/**
 * Write outcome feedback. An uncertain transport outcome is "not confirmed"
 * and points to Pending actions (the original is kept, never resent
 * automatically). "Not saved/sent" is reserved for an actual server refusal.
 */
export function OutcomeNotice({ error, what, refused, conflictAction, onConflict }: {
  error: ApiError | null; what: string; refused?: string; conflictAction?: string; onConflict?: () => void;
}) {
  if (!error) return null;
  if (isUncertain(error)) {
    return <Notice tone="warn" title={`${what} not confirmed`} body="It may still have been saved. It won’t be sent again automatically — check it in Pending actions."
      action="Open pending actions" onAction={() => router.push('/recovery')} />;
  }
  const conflict = ['REVISION_CONFLICT', 'STATE_CONFLICT', 'OFFER_CONFLICT', 'OFFER_EXPIRED'].includes(error.code);
  return <Notice tone={conflict ? 'warn' : 'error'} title={refused ?? `${what} not saved`} body={error.message}
    action={conflict ? conflictAction : undefined} onAction={conflict ? onConflict : undefined} />;
}
