import { View } from 'react-native';
import { router } from 'expo-router';
import { Art, Button, Card, Notice, Page, Pill, SectionTitle, Skeleton, StateView, T } from '../../ui/components.tsx';
import { Icon } from '../../ui/Icon.tsx';
import { artFor } from '../../ui/art.ts';
import { color, radius, space } from '../../ui/theme.ts';
import { useSession } from '../../lib/session.tsx';
import { serviceStatus } from '../../domain/status.ts';
import type { ServiceStatus } from '../../lib/types.ts';
import { CompanyGate } from './CompanyGate.tsx';
import { useCompany } from './useCompany.ts';

export function ServicesScreen() { return <CompanyGate><Services /></CompanyGate>; }

const ORDER: ServiceStatus[] = ['published', 'draft', 'paused'];

function Services() {
  const { user } = useSession();
  const { data, error, loading, reload } = useCompany();
  const owner = user?.companyRole === 'owner';
  if (!data) return <Page>{loading ? [0, 1, 2].map(i => <Skeleton key={i} height={92} style={{ borderRadius: radius.lg }} />)
    : <StateView art="state-work" title="Services couldn’t be loaded" body={error?.message} action="Try again" onAction={reload} />}</Page>;
  const { company, services } = data;
  return (
    <Page footer={owner ? <Button title="Add a service" icon="plus" onPress={() => router.push('/manage/service/new')} /> : undefined}>
      <T v="title" accessibilityRole="header">Services</T>
      {company.status === 'pending' ? <Notice tone="warn" title="You can publish after approval" body="Prepare drafts now. Publishing becomes available once Paid approves your company." /> : null}
      {company.status === 'suspended' ? <Notice tone="error" title="Publishing is paused" body="Your company is suspended, so services can’t be published." /> : null}
      {!owner ? <Notice tone="info" title="View only" body="Only company owners can create or edit services." /> : null}
      {error ? <Notice tone="error" title="Couldn’t refresh" body="Showing the last saved list." action="Try again" onAction={reload} /> : null}
      {services.length === 0 ? (
        <StateView art="state-work" title="No services yet" body="Add what you offer, where you work and how customers reach you. You’ll quote each request individually." />
      ) : ORDER.map(status => {
        const list = services.filter(s => s.status === status);
        if (!list.length) return null;
        return (
          <View key={status} style={{ gap: space.md }}>
            <SectionTitle title={serviceStatus[status].label} count={list.length} />
            <T v="caption" c={color.muted}>{serviceStatus[status].help}</T>
            {list.map(s => (
              <Card key={s.id} onPress={owner ? () => router.push(`/manage/service/${s.id}`) : undefined} accessibilityLabel={`${s.title}, ${serviceStatus[s.status].label}${owner ? '. Edit' : ''}`}
                style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md }}>
                <Art id={artFor(s.category)} size={60} rounded={14} />
                <View style={{ flex: 1, gap: 3 }}>
                  <T v="bodyStrong" numberOfLines={2}>{s.title}</T>
                  <T v="caption" c={color.muted}>{`${s.category} · ${s.mode === 'remote' ? 'Remote' : `${s.mode === 'customer_location' ? 'At customer location' : 'At our premises'}: ${s.areas.join(', ')}`}`}</T>
                  <Pill label={serviceStatus[s.status].label} tone={serviceStatus[s.status].tone} />
                </View>
                {owner ? <Icon name="edit" size={18} color={color.muted} /> : null}
              </Card>
            ))}
          </View>
        );
      })}
    </Page>
  );
}
