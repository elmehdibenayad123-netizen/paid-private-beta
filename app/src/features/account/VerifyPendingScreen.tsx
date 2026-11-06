import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Button, Logo, Notice, Page, Skeleton, StateView, T } from '../../ui/components.tsx';
import { color, space } from '../../ui/theme.ts';
import { client, useSession } from '../../lib/session.tsx';
import { ApiError } from '../../lib/client.ts';
import { account } from '../../lib/account.ts';
import { safeNext } from '../../lib/auth-state.ts';

type Note = { tone: 'success' | 'info' | 'error'; title: string; body?: string };

/**
 * Pending verification: the account exists and is signed in, but the address is
 * not confirmed. Resending replaces the earlier link. "Check again" re-reads the
 * account from the server (confirmation may have happened in another tab or on
 * another device) and continues to the saved destination once confirmed.
 */
export function VerifyPendingScreen() {
  const { next } = useLocalSearchParams<{ next?: string }>();
  const { status, user, refresh, signOut } = useSession();
  const [busy, setBusy] = useState<'resend' | 'check' | 'out' | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const destination = safeNext(next);
  useEffect(() => { if (status === 'authenticated') router.replace(destination as any); }, [status, destination]);

  if (status === 'bootstrap') return <Page><Stack.Screen options={{ title: 'Confirm your email' }} /><Skeleton height={120} /></Page>;
  if (status === 'signed-out' || !user) {
    return <Page><Stack.Screen options={{ title: 'Confirm your email' }} />
      <StateView art="state-work" title="Sign in to continue" body="Confirmation is tied to the account that asked for it. Sign in, then open the link from your email."
        action="Sign in" onAction={() => router.replace(`/sign-in?next=${encodeURIComponent(`/verify-pending?next=${encodeURIComponent(destination)}`)}` as any)} /></Page>;
  }
  const resend = async () => {
    setBusy('resend'); setNote(null);
    try {
      const r = await account.resendVerification(client);
      if (r.alreadyVerified) { setNote({ tone: 'success', title: 'Already confirmed', body: 'Checking your account…' }); await refresh(); }
      else setNote({ tone: 'success', title: 'New link sent', body: `Check ${user.email}. Earlier links no longer work.` });
    } catch (e) { setNote({ tone: 'error', title: 'Couldn’t resend', body: e instanceof ApiError ? e.message : 'Try again in a moment.' }); }
    finally { setBusy(null); }
  };
  const check = async () => {
    setBusy('check'); setNote(null);
    const r = await refresh();
    // "Not confirmed yet" is said only after a completed read of this account; a failed read says so and can be retried.
    if (r.outcome === 'failed') setNote({ tone: 'error', title: 'Couldn’t check', body: `${r.message ?? 'The check did not complete.'} Nothing changed; try again.` });
    else if (r.outcome === 'ok' && client.identity && !client.identity.user.emailVerified) setNote({ tone: 'info', title: 'Not confirmed yet', body: 'Open the link in the email and tap Confirm, then check again here.' });
    setBusy(null);
  };
  const out = async () => {
    setBusy('out'); setNote(null);
    try { await signOut(); router.replace('/'); }
    catch (e) { setNote({ tone: 'error', title: 'Not signed out', body: e instanceof ApiError ? e.message : 'Try again.' }); setBusy(null); }
  };
  return (
    <Page footer={<Button title="I’ve confirmed — check again" onPress={check} busy={busy === 'check'} disabled={!!busy && busy !== 'check'} />}>
      <Stack.Screen options={{ title: 'Confirm your email' }} />
      <View style={{ alignItems: 'flex-start', gap: space.md }}>
        <Logo variant="light" height={24} />
        <T v="title" accessibilityRole="header">Confirm your email</T>
        <T v="body" c={color.muted}>{`We sent a link to ${user.email}. Open it and tap Confirm. The link works once, for 24 hours.`}</T>
        <T v="body" c={color.muted}>Until then you can browse services. Sending requests and messages opens once your address is confirmed.</T>
      </View>
      {note ? <Notice tone={note.tone} title={note.title} body={note.body} live /> : null}
      <Button title="Resend the email" kind="secondary" onPress={resend} busy={busy === 'resend'} disabled={!!busy && busy !== 'resend'} />
      <Button title="Use a different account" kind="ghost" onPress={out} busy={busy === 'out'} disabled={!!busy && busy !== 'out'} />
    </Page>
  );
}
