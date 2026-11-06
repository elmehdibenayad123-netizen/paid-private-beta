import { useEffect, useState } from 'react';
import { Platform, View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Button, Logo, Notice, Page, StateView, T } from '../../ui/components.tsx';
import { color, space } from '../../ui/theme.ts';
import { client, useSession } from '../../lib/session.tsx';
import { ApiError } from '../../lib/client.ts';
import { account } from '../../lib/account.ts';
import { confirmationOutcome, linkOutcome, releaseToken, safeNext, takeToken } from '../../lib/auth-state.ts';

type Done = { who: 'own' | 'other' | 'signed-out'; email: string };

/**
 * The confirmation link lands here. Opening the page does nothing; the token is
 * consumed only by the explicit Confirm action. The token is taken out of the
 * route at once: the screen is replaced by itself without the parameter, so the
 * address bar, history and any referrer no longer carry it, and the copy held
 * in memory is the only one left until it is sent. After confirming, the
 * server's answer names the confirmed account; this device continues only if
 * that is the account it is signed in as — a link for another account confirms
 * that account and changes nothing here.
 */
export function VerifyScreen() {
  const params = useLocalSearchParams<{ token?: string; next?: string }>();
  const [token] = useState(() => takeToken('verify', params.token));
  const { user, refresh, signOut } = useSession();
  const [phase, setPhase] = useState<'ready' | 'busy' | 'done' | 'failed'>('ready');
  const [done, setDone] = useState<Done | null>(null);
  const [failure, setFailure] = useState<string | undefined>();
  const [note, setNote] = useState<string | null>(null);
  const destination = safeNext(params.next);
  useEffect(() => {
    if (params.token !== undefined) router.replace((params.next ? `/verify?next=${encodeURIComponent(destination)}` : '/verify') as any);
    if (Platform.OS === 'web' && typeof window !== 'undefined' && /[?&]token=/.test(window.location.search)) window.history.replaceState(null, '', '/verify');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const confirm = async () => {
    if (!token) return;
    setPhase('busy'); setFailure(undefined);
    try {
      const result = await account.confirmEmail(client, token);
      releaseToken('verify');
      const who = confirmationOutcome(result, client.identity);
      if (who === 'own') await refresh();
      setDone({ who, email: result.email });
      setPhase('done');
    } catch (e) { setFailure(e instanceof ApiError ? e.code : undefined); setPhase('failed'); }
  };

  if (!token) {
    return <Page><Stack.Screen options={{ title: 'Confirm your email' }} />
      <StateView art="state-work" title="Open the link from your email" body="This page needs the confirmation link Paid sent you. If you already used it, just sign in; you can request a new one from your profile."
        action="Sign in" onAction={() => router.replace('/sign-in' as any)} /></Page>;
  }
  if (phase === 'done' && done) {
    if (done.who === 'other') {
      return <Page><Stack.Screen options={{ title: 'Email confirmed' }} />
        <StateView art="state-work" title="A different account was confirmed" body={`This link confirmed ${done.email}. You’re signed in here as ${user?.email ?? 'another account'}, which stays signed in and unchanged. To use ${done.email}, sign out and sign in with it.`}
          action="Stay signed in" onAction={() => router.replace('/' as any)} secondary="Sign out" onSecondary={async () => { try { await signOut(); router.replace('/sign-in' as any); } catch (e) { setNote(e instanceof ApiError ? e.message : 'Couldn’t sign out.'); } }} />
        {note ? <Notice tone="error" title="Not signed out" body={note} /> : null}
      </Page>;
    }
    const own = done.who === 'own';
    return <Page><Stack.Screen options={{ title: 'Email confirmed' }} />
      <StateView art="state-work" title="Email confirmed" body={own ? 'Your account is ready. You can send requests and message companies.' : `${done.email} is confirmed. Sign in to start sending requests.`}
        action={own ? 'Continue' : 'Sign in'} onAction={() => router.replace((own ? destination : `/sign-in?next=${encodeURIComponent(destination)}`) as any)} /></Page>;
  }
  if (phase === 'failed') {
    const o = linkOutcome(failure, 'confirmation');
    return <Page><Stack.Screen options={{ title: 'Confirm your email' }} />
      <Notice tone="error" title={o.title} body={o.body} />
      {o.retry === 'try-again' ? <Button title="Try again" onPress={confirm} /> : null}
      {user && !user.emailVerified ? <Button title="Request a new link" kind="secondary" onPress={() => router.replace('/verify-pending' as any)} />
        : <Button title="Sign in" kind="secondary" onPress={() => router.replace('/sign-in' as any)} />}
    </Page>;
  }
  return (
    <Page footer={<Button title="Confirm my email" onPress={confirm} busy={phase === 'busy'} />}>
      <Stack.Screen options={{ title: 'Confirm your email' }} />
      <View style={{ alignItems: 'flex-start', gap: space.md }}>
        <Logo variant="light" height={24} />
        <T v="title" accessibilityRole="header">Confirm your email</T>
        <T v="body" c={color.muted}>Tap the button to confirm this address for your Paid account. Nothing is confirmed until you do.</T>
        {user ? <T v="caption" c={color.muted}>{`Signed in as ${user.email}. If this link was sent to a different address, that account is confirmed and this one stays as it is.`}</T> : null}
      </View>
    </Page>
  );
}
