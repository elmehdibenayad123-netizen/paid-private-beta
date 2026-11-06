import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack } from 'expo-router';
import { Button, Card, Notice, Page, StateView, T } from '../../ui/components.tsx';
import { color, space } from '../../ui/theme.ts';
import { dubaiDateTime } from '../../lib/format.ts';
import { client, useSession } from '../../lib/session.tsx';
import type { Pending } from '../../lib/client.ts';
import { ApiError } from '../../lib/client.ts';
import { drafts } from '../../lib/draft-store.ts';

const STATUS: Record<Pending['status'], { title: string; body: string }> = {
  ready: { title: 'Not sent yet', body: 'Saved on this device and ready to send.' },
  sending: { title: 'Sending…', body: 'Waiting for Paid to confirm.' },
  unknown: { title: 'Outcome unknown', body: 'It may or may not have been saved. Retrying sends the exact same action, so it can’t be done twice.' },
  conflict: { title: 'Not saved — the record changed', body: 'Open the record, review the latest version, and try again there.' },
  rejected: { title: 'Not saved', body: 'Paid didn’t accept this action.' },
  'key-conflict': { title: 'Needs support', body: 'This action’s identity conflicts with saved details. It won’t be resent. Contact Paid support.' },
};

/** Unconfirmed writes for the signed-in account only. Nothing is resent without an explicit tap. */
export function RecoveryScreen() {
  const { user, recoveryError, retryRecovery } = useSession();
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  if (recoveryError) return <Page><Stack.Screen options={{ title: 'Pending actions' }} />
    <Notice tone="error" title="Saved actions couldn’t be read" body={`${recoveryError} Saving is paused to avoid sending anything twice.`} action="Try reading again" onAction={retryRecovery} /></Page>;
  if (!user) return <Page><StateView art="state-work" title="Sign in to see pending actions" body="Pending actions belong to the account that started them." action="Sign in" onAction={() => router.push('/sign-in')} /></Page>;
  const mine = client.mine();
  const run = async (p: Pending, what: 'retry' | 'dismiss' | 'acknowledge') => {
    setBusy(p.id); setMessage(null);
    try {
      if (what === 'retry') {
        const result = await client.send(p);
        setMessage({ tone: 'success', text: `“${p.label}” is confirmed.` });
        // A confirmed request send: clear its draft only if it still holds what was sent, then open the saved request.
        if (p.context?.kind === 'request-draft' && result?.request?.id) {
          const sent = p.payload as Record<string, string>;
          await drafts.reconcileSent(String(p.context.owner), String(p.context.serviceId), { title: sent.title, details: sent.details, area: sent.area, preferredWindow: sent.preferredWindow });
          router.replace(`/request/${result.request.id}?sent=1`);
        }
      }
      else if (what === 'dismiss') await client.dismiss(p); else await client.acknowledge(p);
    } catch (e) { setMessage({ tone: 'error', text: e instanceof ApiError ? e.message : 'Still not confirmed.' }); }
    finally { setBusy(null); }
  };
  return (
    <Page>
      <Stack.Screen options={{ title: 'Pending actions' }} />
      {message ? <Notice tone={message.tone} title={message.text} live /> : null}
      {!mine.length ? <StateView art="state-work" title="Nothing pending" body="Everything you’ve sent has been confirmed." action="Go to Home" onAction={() => router.navigate('/')} /> : mine.map(p => (
        <Card key={p.id} style={{ gap: space.sm }}>
          <T v="label" c={color.muted}>{dubaiDateTime(p.createdAt)}</T>
          <T v="heading">{p.label}</T>
          <T v="bodyStrong">{STATUS[p.status].title}</T>
          <T v="caption" c={color.muted}>{STATUS[p.status].body}</T>
          {p.error ? <T v="caption">{`Last response: ${p.error}`}</T> : null}
          <View style={{ gap: space.sm, marginTop: space.sm }}>
            {['ready', 'unknown'].includes(p.status) ? <Button title="Retry the original action" onPress={() => run(p, 'retry')} busy={busy === p.id} /> : null}
            {['conflict', 'rejected'].includes(p.status) ? <Button title="Dismiss" kind="secondary" onPress={() => run(p, 'dismiss')} busy={busy === p.id} /> : null}
            {p.status === 'unknown' ? <Button title="I’ve checked the record — remove this" kind="ghost" onPress={() => run(p, 'acknowledge')} /> : null}
          </View>
        </Card>
      ))}
    </Page>
  );
}
