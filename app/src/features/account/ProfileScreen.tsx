import { Pressable, Switch, View } from 'react-native';
import { router } from 'expo-router';
import { useState } from 'react';
import { Button, Card, Divider, Notice, Page, Pill, StateView, T } from '../../ui/components.tsx';
import { Icon, type IconName } from '../../ui/Icon.tsx';
import { color, space } from '../../ui/theme.ts';
import { client, useMutation, useResource, useSession } from '../../lib/session.tsx';
import { ApiError } from '../../lib/client.ts';
import { isUser } from '../../lib/types.ts';
import { companyStatus } from '../../domain/status.ts';

type Me = { user: any; preferences: { notificationsEnabled: boolean } };

export function ProfileScreen({ workspace }: { workspace: 'customer' | 'company' }) {
  const { user, status, signOut, refresh, bootstrap, bootstrapError, accountSwitched, acknowledgeSwitch } = useSession();
  const me = useResource<Me>(user ? '/v1/me' : null, d => isUser(d?.user) && typeof d?.preferences?.notificationsEnabled === 'boolean');
  const m = useMutation();
  const [saved, setSaved] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  if (!user) return <Page>
    {status === 'bootstrap' ? <Notice tone="info" title="Checking your session…" live /> : null}
    {bootstrapError ? <Notice tone="error" title="Couldn’t check your session" body={bootstrapError} action="Try again" onAction={() => { void bootstrap(); }} /> : null}
    <StateView art="state-work" title="Your Paid account" body="Sign in to send requests, review offers and follow your jobs." action="Sign in or create account" onAction={() => router.push('/sign-in')} />
  </Page>;
  // Sign out only reports success once the server ended the session; otherwise the session stays and says so.
  const out = async () => {
    setSigningOut(true); setSignOutError(null);
    try { await signOut(); router.navigate('/'); }
    catch (e) { setSignOutError(e instanceof ApiError ? e.message : 'Couldn’t sign out. Your session may still be active on this device.'); setSigningOut(false); }
  };
  const pending = client.mine();
  const toggle = async (value: boolean) => {
    setSaved(false);
    const r = await m.run('/v1/account', 'PUT', { displayName: user.displayName, notificationsEnabled: value }, { key: 'user', id: user.id }, 'Notification preference');
    if (r) { setSaved(true); me.reload(); refresh(); }
  };
  return (
    <Page>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
        <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: color.forest, alignItems: 'center', justifyContent: 'center' }}>
          <T v="title" c={color.lime}>{user.displayName.slice(0, 1).toUpperCase()}</T>
        </View>
        <View style={{ flex: 1 }}>
          <T v="title" accessibilityRole="header" numberOfLines={2}>{user.displayName}</T>
          <T v="caption" c={color.muted} numberOfLines={1}>{user.email}</T>
        </View>
      </View>

      {accountSwitched ? <Notice tone="warn" title="Account changed" body="Another tab signed in as a different account, so nothing was sent. An unsent draft stays with the account that wrote it." action="OK" onAction={acknowledgeSwitch} /> : null}
      {!user.emailVerified ? <Notice tone="warn" title="Confirm your email" body={`Open the link we sent to ${user.email} to start sending requests. You can resend it.`} action="Open confirmation" onAction={() => router.push('/verify-pending' as any)} /> : null}
      {pending.length ? <Notice tone="warn" title="An action needs your attention" body={`“${pending[0].label}” hasn’t been confirmed yet.`} action="Review it" onAction={() => router.push('/recovery')} /> : null}

      {user.companyId ? (
        <Card style={{ gap: space.md }}>
          <T v="label" c={color.muted}>Workspace</T>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
            <Icon name="store" color={color.forest} />
            <View style={{ flex: 1 }}>
              <T v="bodyStrong" numberOfLines={2}>{user.companyName}</T>
              <T v="caption" c={color.muted}>{user.companyRole === 'owner' ? 'Owner' : 'Member'}</T>
            </View>
            {user.companyStatus ? <Pill label={companyStatus[user.companyStatus].label} tone={companyStatus[user.companyStatus].tone} /> : null}
          </View>
          <Button title={workspace === 'company' ? 'Switch to customer view' : 'Open company workspace'} icon="swap" kind="secondary" onPress={() => router.navigate(workspace === 'company' ? '/' : '/business')} />
        </Card>
      ) : workspace === 'customer' ? (
        <Card onPress={() => router.navigate('/business')} accessibilityLabel="Offer your services on Paid" style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
          <Icon name="store" color={color.forest} />
          <View style={{ flex: 1 }}><T v="bodyStrong">Offer your services on Paid</T><T v="caption" c={color.muted}>Apply as a company. Paid reviews every application.</T></View>
          <Icon name="chevron" size={18} color={color.muted} />
        </Card>
      ) : null}

      <Card style={{ gap: 0, paddingVertical: space.sm }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 56 }}>
          <Icon name="bell" color={color.forest} />
          <View style={{ flex: 1 }}><T v="bodyStrong">In-app notifications</T><T v="caption" c={color.muted}>Updates in your Paid inbox. Phone push alerts aren’t available yet.</T></View>
          <Switch value={me.data?.preferences.notificationsEnabled ?? true} onValueChange={toggle} disabled={!me.data || m.busy}
            accessibilityLabel="In-app notifications" trackColor={{ true: color.forest, false: color.line }} thumbColor={color.surface} />
        </View>
        <Divider />
        <Row icon="bell" label="Notifications" onPress={() => router.push('/notifications')} />
        <Divider />
        <Row icon="shield" label="Help, safety and your data" onPress={() => router.push('/help')} />
        {user.isOperations ? <><Divider /><Row icon="services" label="Paid operations console" onPress={() => router.push('/ops')} /></> : null}
      </Card>
      {saved ? <Notice tone="success" title="Preference saved" live /> : null}
      {m.error ? <Notice tone="error" title="Not saved" body={m.error.message} /> : null}
      {signOutError ? <Notice tone="error" title="Not signed out" body={signOutError} action="Try again" onAction={out} /> : null}
      <Button title="Sign out" icon="logout" kind="ghost" onPress={out} busy={signingOut} />
    </Page>
  );
}

function Row({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 56, opacity: pressed ? 0.7 : 1 })}>
      <Icon name={icon} color={color.forest} /><T v="bodyStrong" style={{ flex: 1 }}>{label}</T><Icon name="chevron" size={18} color={color.muted} />
    </Pressable>
  );
}
