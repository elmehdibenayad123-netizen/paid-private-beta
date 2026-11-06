import { useRef, useState } from 'react';
import { View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Button, Field, type InputRef, Logo, Notice, Page, Segmented, T } from '../../ui/components.tsx';
import { color, space } from '../../ui/theme.ts';
import { useSession } from '../../lib/session.tsx';
import { ApiError } from '../../lib/client.ts';
import { drafts } from '../../lib/draft-store.ts';
import { safeNext } from '../../lib/auth-state.ts';
import { PASSWORD_HINT, passwordError } from '../../lib/password-policy.ts';

/** The draft a guest was about to send, named by its continuation path. */
const draftKeyOf = (next?: string) => {
  const n = next || '';
  if (n.startsWith('/request/assisted')) return 'assisted';
  const m = /^\/request\/new\?serviceId=([^&]+)/.exec(n);
  return m ? decodeURIComponent(m[1]) : null;
};

export function SignInScreen() {
  const { next, claim } = useLocalSearchParams<{ next?: string; claim?: string }>();
  const { signIn, signUp } = useSession();
  const [mode, setMode] = useState<'in' | 'up'>('in');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<{ name?: string; email?: string; password?: string }>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const nameRef = useRef<InputRef>(null), emailRef = useRef<InputRef>(null), passwordRef = useRef<InputRef>(null);
  const destination = safeNext(next);

  const submit = async () => {
    const e: typeof errors = {};
    if (mode === 'up' && !name.trim()) e.name = 'Add the name companies will see.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) e.email = 'Enter a valid email address.';
    // New accounts: the full policy. Signing in: only the shape existing passwords were created under.
    if (mode === 'up') { const problem = passwordError(password); if (problem) e.password = problem; }
    else if (password.length < 12) e.password = 'Use at least 12 characters.';
    setErrors(e); setFailure(null);
    const first = (['name', 'email', 'password'] as const).find(k => e[k]);
    if (first) { ({ name: nameRef, email: emailRef, password: passwordRef })[first].current?.focus(); return; }
    setBusy(true);
    try {
      // Only this sign-in continuation (its one-off claim token) may take the guest's draft; any other sign-in drops it.
      const bind = (u: { id: string }) => drafts.bindClaim(claim, u.id);
      const user = mode === 'up' ? await signUp(name.trim(), email.trim(), password, bind) : await signIn(email.trim(), password, bind);
      // A claimed guest draft moves under this account now, so it waits for email confirmation without a time limit. Nothing is sent.
      const key = draftKeyOf(next);
      if (claim && key) await drafts.load(user.id, key);
      if (!user.emailVerified) { router.replace(`/verify-pending?next=${encodeURIComponent(destination)}` as any); return; }
      if (router.canGoBack()) router.back(); else router.replace(destination as any);
    } catch (err) {
      setFailure(err instanceof ApiError ? err.message : 'Couldn’t sign in. Try again.');
    } finally { setBusy(false); }
  };

  return (
    <Page footer={<Button title={mode === 'up' ? 'Create account' : 'Sign in'} onPress={submit} busy={busy} />}>
      <Stack.Screen options={{ title: mode === 'up' ? 'Create account' : 'Sign in' }} />
      <View style={{ alignItems: 'flex-start', gap: space.md }}>
        <Logo variant="light" height={24} />
        <T v="title" accessibilityRole="header">{mode === 'up' ? 'Create your Paid account' : 'Welcome back'}</T>
        <T v="body" c={color.muted}>{next?.startsWith('/request') ? 'Sign in to send your request. What you’ve written is kept.' : 'One account for requesting services and, if you run a company, managing its work.'}</T>
      </View>
      <Segmented label="Account" value={mode} onChange={v => { setMode(v); setFailure(null); setErrors({}); }} options={[{ value: 'in', label: 'Sign in' }, { value: 'up', label: 'New account' }]} />
      {mode === 'up' ? <Field ref={nameRef} label="Your name" value={name} onChangeText={setName} error={errors.name} autoComplete="name" maxLength={120} /> : null}
      <Field ref={emailRef} label="Email" value={email} onChangeText={setEmail} error={errors.email} autoCapitalize="none" keyboardType="email-address" autoComplete="email" maxLength={254} />
      <Field ref={passwordRef} label="Password" value={password} onChangeText={setPassword} error={errors.password} secureTextEntry autoComplete={mode === 'up' ? 'new-password' : 'current-password'}
        hint={mode === 'up' ? PASSWORD_HINT : undefined} onSubmitEditing={submit} maxLength={128} />
      {mode === 'in' ? <Button title="Forgot your password?" kind="ghost" small onPress={() => router.push('/forgot-password')} style={{ alignSelf: 'flex-start' }} /> : null}
      {failure ? <Notice tone="error" title={mode === 'up' ? 'Account not created' : 'Not signed in'} body={failure} /> : null}
      {mode === 'up' ? <Notice tone="info" title="Confirm your email next" body="We’ll email you a link. Sending requests opens once your address is confirmed; browsing works right away." /> : null}
    </Page>
  );
}
