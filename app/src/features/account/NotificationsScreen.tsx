import { View } from 'react-native';
import { router, Stack } from 'expo-router';
import { Card, Notice, Page, Skeleton, StateView, T } from '../../ui/components.tsx';
import { Icon } from '../../ui/Icon.tsx';
import { color, space } from '../../ui/theme.ts';
import { ago } from '../../lib/format.ts';
import { useMutation, useResource, useSession } from '../../lib/session.tsx';
import type { Notification } from '../../lib/types.ts';

const valid = (d: any) => Array.isArray(d?.notifications) && Number.isInteger(d?.unread);

export function NotificationsScreen() {
  const { user } = useSession();
  const { data, error, loading, reload } = useResource<{ notifications: Notification[]; unread: number }>(user ? '/v1/notifications' : null, valid);
  const m = useMutation();
  if (!user) return <Page><StateView art="state-work" title="Sign in to see updates" action="Sign in" onAction={() => router.push('/sign-in')} /></Page>;
  const open = async (n: Notification) => {
    if (!n.readAt) void m.run(`/v1/notifications/${n.id}/read`, 'POST', {}, { key: 'notification', id: n.id }, 'Mark read').then(reload);
    if (n.jobId) router.push(`/job/${n.jobId}`); else if (n.requestId) router.push(`/request/${n.requestId}`);
  };
  return (
    <Page>
      <Stack.Screen options={{ title: 'Notifications' }} />
      <T v="caption" c={color.muted}>Updates inside Paid. Phone push alerts aren’t available yet.</T>
      {error ? <Notice tone="error" title="Couldn’t load notifications" body={error.message} action="Try again" onAction={reload} /> : null}
      {!data && loading ? [0, 1, 2].map(i => <Skeleton key={i} height={64} />) : data && !data.notifications.length ? <StateView art="state-work" title="No updates yet" body="New messages, offers and job steps show up here." /> : null}
      {data?.notifications.map(n => (
        <Card key={n.id} onPress={() => open(n)} accessibilityLabel={`${n.readAt ? '' : 'Unread. '}${n.title}. ${n.body}`} style={{ flexDirection: 'row', gap: space.md, alignItems: 'center', padding: space.md }}>
          <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: n.readAt ? 'transparent' : color.lime, borderWidth: n.readAt ? 0 : 1, borderColor: color.forest }} />
          <View style={{ flex: 1, gap: 2 }}>
            <T v={n.readAt ? 'body' : 'bodyStrong'}>{n.title}</T>
            <T v="caption" c={color.muted}>{`${n.body} · ${ago(n.createdAt)}`}</T>
          </View>
          <Icon name="chevron" size={18} color={color.muted} />
        </Card>
      ))}
    </Page>
  );
}
