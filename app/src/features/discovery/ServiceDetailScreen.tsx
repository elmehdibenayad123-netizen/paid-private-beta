import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Art, Button, Card, Divider, Notice, Page, Skeleton, StateView, T } from '../../ui/components.tsx';
import { Icon, type IconName } from '../../ui/Icon.tsx';
import { artFor } from '../../ui/art.ts';
import { BREAK, color, radius, space, CONTENT_MAX, WIDE_MAX } from '../../ui/theme.ts';
import { MODE_LABEL } from '../../lib/format.ts';
import { useResource, useSession } from '../../lib/session.tsx';
import { isCompany, isService, type Company, type Service } from '../../lib/types.ts';
import { ServiceCard, whereIcon } from './ServiceCard.tsx';

type Detail = { service: Service; company: Company; otherServices: Service[] };
const valid = (d: any) => isService(d?.service) && isCompany(d?.company) && Array.isArray(d?.otherServices);

const STEPS: { icon: IconName; title: string; body: string }[] = [
  { icon: 'edit', title: 'Describe what you need', body: 'A few lines, plus where and when.' },
  { icon: 'chat', title: 'The company replies', body: 'Ask questions, then get an exact quote in AED.' },
  { icon: 'check', title: 'You decide', body: 'Accept the quote to agree the work. Set the time with the company afterwards.' },
];

/** Same design as the listings: the scene, the service, who provides it and where, then one clear request action. */
export function ServiceDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useSession();
  const { width } = useWindowDimensions();
  const wide = width >= BREAK.wide;
  const { data, error, loading, reload } = useResource<Detail>(`/v1/services/${encodeURIComponent(id)}`, valid, { isPublic: true });

  if (!data) {
    return <Page>
      <Stack.Screen options={{ title: 'Service' }} />
      {loading ? <View style={{ gap: space.md }}><Skeleton height={220} style={{ borderRadius: radius.xl }} /><Skeleton height={28} width="70%" /><Skeleton height={18} /><Skeleton height={18} width="80%" /></View>
        : error?.status === 404 ? <StateView art="state-search" title="This service isn’t available" body="It may have been paused or removed by the company." action="Browse services" onAction={() => router.navigate('/')} />
        : <StateView art="state-work" title="Couldn’t load this service" body={error?.message} action="Try again" onAction={reload} />}
    </Page>;
  }
  const { service: s, company, otherServices } = data;
  const own = !!user?.companyId && user.companyId === s.companyId;
  const request = () => router.push(`/request/new?serviceId=${s.id}`);
  const whereBody = s.mode === 'remote' ? 'Done remotely — no address needed.' : s.mode === 'provider_location' ? `You go to them: ${s.areas.join(', ')}` : `They come to you in: ${s.areas.join(', ')}`;
  const action = own
    ? <Notice tone="info" title="This is your company’s service" body="Customers see this page. You can’t request your own service." />
    : <Button title="Request a quote" icon="send" onPress={request} accessibilityHint="Starts a short request to this company" />;
  const glance = <>
    <Row icon={whereIcon(s.mode)} title={MODE_LABEL[s.mode]} body={whereBody} />
    <Divider />
    <Row icon="requests" title="Priced by quote" body="No fixed price. The company sends an exact total after understanding your request." />
  </>;
  const quoting = (
    <View style={{ gap: space.md }}>
      <T v="heading" accessibilityRole="header">How quoting works</T>
      {STEPS.map((step, i) => (
        <View key={step.title} style={{ flexDirection: 'row', gap: space.md, alignItems: 'flex-start' }}>
          <View style={styles.stepIcon}><Icon name={step.icon} size={18} color={color.forest} /></View>
          <View style={{ flex: 1 }}>
            <T v="bodyStrong">{`${i + 1}. ${step.title}`}</T>
            <T v="caption" c={color.muted}>{step.body}</T>
          </View>
        </View>
      ))}
    </View>
  );

  return (
    <Page maxWidth={wide ? WIDE_MAX : CONTENT_MAX} footer={wide ? undefined : action}>
      <Stack.Screen options={{ title: s.category }} />
      <View style={wide ? styles.columns : { gap: space.lg }}>
        <View style={[{ gap: space.lg }, wide && { flex: 1.5 }]}>
          <Art id={artFor(s.category)} size={0} detail style={{ width: '100%', height: wide ? 280 : 180 }} rounded={radius.xl} />
          <View style={{ gap: space.sm }}>
            <T v="caption" c={color.muted}>{`${s.category}${s.sample ? ' · Sample listing' : ''}`}</T>
            <T v={wide ? 'display' : 'title'} accessibilityRole="header">{s.title}</T>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <T v="body">{`by ${company.name}`}</T>
              <T v="body" c={color.muted}>·</T>
              <Icon name={whereIcon(s.mode)} size={16} color={color.muted} />
              <T v="body" c={color.muted} style={{ flexShrink: 1 }}>{s.mode === 'remote' ? 'Remote' : s.areas.join(', ')}</T>
            </View>
          </View>

          {!wide ? <Card style={{ gap: space.md }}>{glance}</Card> : null}

          <Card style={{ gap: space.sm }}>
            <T v="heading" accessibilityRole="header">What’s included</T>
            <T v="body">{s.description}</T>
          </Card>

          <Card onPress={() => router.push(`/company/${company.id}`)} accessibilityLabel={`Provided by ${company.name}. View company`} style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
            <View style={styles.avatar}><T v="heading" c={color.lime}>{company.name.slice(0, 1).toUpperCase()}</T></View>
            <View style={{ flex: 1 }}>
              <T v="caption" c={color.muted}>Provided by</T>
              <T v="bodyStrong" numberOfLines={2}>{company.name}</T>
              <T v="caption" c={color.muted} numberOfLines={2}>{company.description}</T>
            </View>
            <Icon name="chevron" size={18} color={color.muted} />
          </Card>

          {!wide ? quoting : null}

          {otherServices.length ? <View style={{ gap: space.md }}>
            <T v="heading" accessibilityRole="header">{`More from ${company.name}`}</T>
            {otherServices.map(o => <ServiceCard key={o.id} service={o} />)}
          </View> : null}
        </View>

        {wide ? (
          <View style={{ flex: 1, gap: space.xl }}>
            <Card style={{ gap: space.md, padding: space.xl }}>
              <T v="heading" accessibilityRole="header">Get an exact quote</T>
              {glance}
              <View style={{ marginTop: space.xs }}>{action}</View>
              <T v="caption" c={color.muted}>Asking for or accepting a quote doesn’t charge you. You set the time with the company, and once the work is complete the company can request the agreed total in the job.</T>
            </Card>
            {quoting}
          </View>
        ) : null}
      </View>
    </Page>
  );
}

function Row({ icon, title, body }: { icon: IconName; title: string; body: string }) {
  return (
    <View style={{ flexDirection: 'row', gap: space.md, alignItems: 'flex-start' }}>
      <Icon name={icon} color={color.forest} />
      <View style={{ flex: 1 }}><T v="bodyStrong">{title}</T><T v="caption" c={color.muted}>{body}</T></View>
    </View>
  );
}

const styles = StyleSheet.create({
  columns: { flexDirection: 'row', gap: space.xxxl, alignItems: 'flex-start' },
  stepIcon: { width: 36, height: 36, borderRadius: 18, backgroundColor: color.limeSoft, alignItems: 'center', justifyContent: 'center' },
  avatar: { width: 48, height: 48, borderRadius: 24, backgroundColor: color.forest, alignItems: 'center', justifyContent: 'center' },
});
