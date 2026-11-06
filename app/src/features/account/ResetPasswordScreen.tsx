import { useEffect, useRef, useState } from 'react';
import { Platform, View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Button, Field, type InputRef, Logo, Notice, Page, StateView, T } from '../../ui/components.tsx';
import { color, space } from '../../ui/theme.ts';
import { client, useSession } from '../../lib/session.tsx';
import { ApiError } from '../../lib/client.ts';
import { account } from '../../lib/account.ts';
import { linkOutcome, releaseToken, takeToken } from '../../lib/auth-state.ts';
import { PASSWORD_HINT, passwordError } from '../../lib/password-policy.ts';

/**
 * The reset link lands here. The token is consumed only by the explicit
 * "Change password" action, together with the new password. The token is taken
 * out of the route at once (the screen is replaced by itself without the
 * parameter) and held in memory until it is sent. A successful reset ends every
 * existing sign-in of the account and signs nobody in.
 */
export function ResetPasswordScreen() {
  const params = useLocalSearchParams<{ token?: string }>();
  const [token] = useState(() => takeToken('reset-password', params.token));
  const { bootstrap } = useSession();
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [errors, setErrors] = useState<{ password?: string; again?: string }>({});
  const [phase, setPhase] = useState<'ready' | 'busy' | 'done' | 'failed'>('ready');
  const [failure, setFailure] = useState<string | undefined>();
  const passwordRef = useRef<InputRef>(null), againRef = useRef<InputRef>(null);
  useEffect(() => {
    if (params.token !== undefined) router.replace('/reset-password' as any);
    if (Platform.OS === 'web' && typeof window !== 'undefined' && /[?&]token=/.test(window.location.search)) window.history.replaceState(null, '', '/reset-password');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const submit = async () => {
    if (!token) return;
    const e: typeof errors = {};
    const problem = passwordError(password);
    if (problem) e.password = problem;
    if (again !== password) e.again = 'The two passwords don’t match.';
    setErrors(e);
    if (e.password) { passwordRef.current?.focus(); return; }
    if (e.again) { againRef.current?.focus(); return; }
    setPhase('busy'); setFailure(undefined);
    try {
      await account.resetPassword(client, token, password);
      releaseToken('reset-password');
      setPhase('done');
      void bootstrap(); // any session this device held is now revoked; reflect that
    } catch (err) {
      // A policy refusal costs nothing on the server (the link stays valid): show it on the field and keep the form.
      if (err instanceof ApiError && err.code === 'PASSWORD_POLICY') { setErrors({ password: err.message }); setPhase('ready'); passwordRef.current?.focus(); return; }
      setFailure(err instanceof ApiError ? err.code : undefined); setPhase('failed');
    }
  };

  if (!token) {
    return <Page><Stack.Screen options={{ title: 'Reset password' }} />
      <StateView art="state-work" title="Open the link from your email" body="This page needs the reset link Paid sent you. Request a new one if yours has expired."
        action="Request a reset link" onAction={() => router.replace('/forgot-password' as any)} /></Page>;
  }
  if (phase === 'done') {
    return <Page><Stack.Screen options={{ title: 'Password changed' }} />
      <StateView art="state-work" title="Password changed" body="Every earlier sign-in to this account was ended. Sign in with your new password."
        action="Sign in" onAction={() => router.replace('/sign-in' as any)} /></Page>;
  }
  if (phase === 'failed') {
    const o = linkOutcome(failure, 'reset');
    return <Page><Stack.Screen options={{ title: 'Reset password' }} />
      <Notice tone="error" title={o.title} body={o.body} />
      {o.retry === 'try-again' ? <Button title="Try again" onPress={submit} /> : null}
      <Button title="Request a new link" kind="secondary" onPress={() => router.replace('/forgot-password' as any)} />
      <Button title="Sign in" kind="ghost" onPress={() => router.replace('/sign-in' as any)} />
    </Page>;
  }
  return (
    <Page footer={<Button title="Change password" onPress={submit} busy={phase === 'busy'} />}>
      <Stack.Screen options={{ title: 'Reset password' }} />
      <View style={{ alignItems: 'flex-start', gap: space.md }}>
        <Logo variant="light" height={24} />
        <T v="title" accessibilityRole="header">Choose a new password</T>
        <T v="body" c={color.muted}>This ends every existing sign-in to your account. You’ll sign in again with the new password.</T>
      </View>
      <Field ref={passwordRef} label="New password" value={password} onChangeText={setPassword} error={errors.password} secureTextEntry autoComplete="new-password" hint={PASSWORD_HINT} maxLength={128} />
      <Field ref={againRef} label="Confirm new password" value={again} onChangeText={setAgain} error={errors.again} secureTextEntry autoComplete="new-password" maxLength={128} onSubmitEditing={submit} />
    </Page>
  );
}
