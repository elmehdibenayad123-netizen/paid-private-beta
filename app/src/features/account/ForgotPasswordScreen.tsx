import { useRef, useState } from 'react';
import { View } from 'react-native';
import { router, Stack } from 'expo-router';
import { Button, Field, type InputRef, Logo, Notice, Page, StateView, T } from '../../ui/components.tsx';
import { color, space } from '../../ui/theme.ts';
import { client } from '../../lib/session.tsx';
import { ApiError } from '../../lib/client.ts';
import { account } from '../../lib/account.ts';

/** Asks for a reset link. The answer is the same whether or not an account exists for the address. */
export function ForgotPasswordScreen() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const ref = useRef<InputRef>(null);
  const submit = async () => {
    const e = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) { setError('Enter a valid email address.'); ref.current?.focus(); return; }
    setError(undefined); setFailure(null); setBusy(true);
    try { await account.forgotPassword(client, e); setSent(e); }
    catch (err) { setFailure(err instanceof ApiError ? err.message : 'Couldn’t send the request. Try again.'); }
    finally { setBusy(false); }
  };
  if (sent) {
    return <Page><Stack.Screen options={{ title: 'Reset password' }} />
      <StateView art="state-work" title="Check your email" body={`If a Paid account exists for ${sent}, a reset link is on its way. It works once, for 30 minutes.`}
        action="Back to sign in" onAction={() => router.replace('/sign-in' as any)} secondary="Send again" onSecondary={() => setSent(null)} /></Page>;
  }
  return (
    <Page footer={<Button title="Send reset link" onPress={submit} busy={busy} />}>
      <Stack.Screen options={{ title: 'Reset password' }} />
      <View style={{ alignItems: 'flex-start', gap: space.md }}>
        <Logo variant="light" height={24} />
        <T v="title" accessibilityRole="header">Forgot your password?</T>
        <T v="body" c={color.muted}>Enter the email you use for Paid. We’ll send a link to choose a new password.</T>
      </View>
      <Field ref={ref} label="Email" value={email} onChangeText={setEmail} error={error} autoCapitalize="none" keyboardType="email-address" autoComplete="email" maxLength={254} onSubmitEditing={submit} />
      {failure ? <Notice tone="error" title="Not sent" body={failure} /> : null}
    </Page>
  );
}
