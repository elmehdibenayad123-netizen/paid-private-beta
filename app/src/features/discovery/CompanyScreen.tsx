import { useState } from 'react';
import { Pressable, useWindowDimensions, View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Art, Button, Card, checkedProps, Page, Pill, Skeleton, StateView, T } from '../../ui/components.tsx';
import { Icon } from '../../ui/Icon.tsx';
import { artFor } from '../../ui/art.ts';
import { BREAK, color, radius, space, WIDE_MAX } from '../../ui/theme.ts';
import { coverage } from '../../lib/format.ts';
import { useResource } from '../../lib/session.tsx';
import { isCompany, isService, type Company, type Service } from '../../lib/types.ts';
import { companyFacts, countLabel } from '../../domain/discovery.ts';
import { whereIcon } from './ServiceCard.tsx';

type Detail = { company: Company; services: Service[] };
const valid = (d: any) => isCompany(d?.company) && Array.isArray(d?.services) && d.services.every(isService);

/**
 * A company profile built from real facts only: identity, its description, and what its
 * published services cover. The customer picks one service (the scope) before requesting;
 * there is no general “contact company” request. No ratings, photos, badges or availability.
 */
export function CompanyScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { width } = useWindowDimensions();
  const wide = width >= BREAK.wide;
  const { data, error, loading, reload } = useResource<Detail>(`/v1/companies/${encodeURIComponent(id)}`, valid, { isPublic: true });
  const [picked, setPicked] = useState<string | null>(null);
  if (!data) {
    return <Page>
      <Stack.Screen options={{ title: 'Company' }} />
      {loading ? <View style={{ gap: space.md }}><Skeleton height={120} style={{ borderRadius: radius.lg }} /><Skeleton height={104} /></View>
        : error?.status === 404 ? <StateView art="state-search" title="This company isn’t listed right now" action="Browse services" onAction={() => router.navigate('/')} />
        : <StateView art="state-work" title="Couldn’t load this company" body={error?.message} action="Try again" onAction={reload} />}
    </Page>;
  }
  const { company, services } = data;
  const facts = companyFacts(services);
  // One service: it is the scope. Several: the customer chooses before the request opens.
  const selected = services.length === 1 ? services[0] : services.find(s => s.id === picked) ?? null;
  const back = () => (router.canGoBack() ? router.back() : router.navigate('/'));

  const identity = (
    <Card style={{ backgroundColor: color.forest, gap: space.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
        {/* Initial only: Paid holds no company logo or photo. */}
        <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: color.lime, alignItems: 'center', justifyContent: 'center' }}>
          <T v="title" c={color.forest}>{company.name.slice(0, 1).toUpperCase()}</T>
        </View>
        <View style={{ flex: 1, gap: 4 }}>
          <T v="title" c={color.onForest} accessibilityRole="header">{company.name}</T>
          {company.sample ? <Pill label="Sample listing" tone="lime" /> : null}
        </View>
      </View>
      <T v="body" c={color.onForestMuted}>{company.description}</T>
    </Card>
  );

  const factsCard = (
    <Card style={{ gap: space.md }}>
      <T v="heading" accessibilityRole="header">What they offer</T>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
        {facts.categories.map(c => (
          <View key={c.name} style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingRight: space.md, borderRadius: radius.pill, backgroundColor: color.canvas }}
            accessible accessibilityLabel={`${c.name}, ${countLabel(c.count, 'service')}`}>
            <Art id={artFor(c.name)} size={36} rounded={18} />
            <T v="label">{`${c.name} · ${c.count}`}</T>
          </View>
        ))}
      </View>
      <T v="heading" accessibilityRole="header">Where the work happens</T>
      {facts.atCustomer.count ? <Row icon="pin" title={`At your place · ${countLabel(facts.atCustomer.count, 'service')}`} body={facts.atCustomer.areas.length ? `Areas listed: ${facts.atCustomer.areas.join(', ')}` : 'No areas listed'} /> : null}
      {facts.remote ? <Row icon="globe" title={`Remote · ${countLabel(facts.remote, 'service')}`} body="Done online or by phone, no address needed." /> : null}
      <T v="caption" c={color.muted}>Each service lists its own areas, so check the service you choose. Prices are agreed through a quote for each request.</T>
    </Card>
  );

  const chooser = (
    <View style={{ gap: space.md }}>
      <T v="heading" accessibilityRole="header">{services.length > 1 ? `Choose a service · ${services.length}` : 'Service'}</T>
      {services.length === 0 ? <StateView art="state-search" title="No services listed right now" body="This company has no published services at the moment." action="Ask Paid to find a company" onAction={() => router.push('/request/assisted')} /> : null}
      <View accessibilityRole={services.length > 1 ? 'radiogroup' : undefined} style={{ gap: space.sm }}>
        {services.map(s => <ServiceChoice key={s.id} service={s} selected={selected?.id === s.id} single={services.length === 1} onPick={() => setPicked(s.id)} />)}
      </View>
    </View>
  );

  return (
    <Page maxWidth={wide ? WIDE_MAX : undefined} footer={services.length ? (
      <Button title={selected ? `Request a quote · ${selected.title}` : 'Choose a service to request'} disabled={!selected}
        accessibilityHint="Opens the request form for this service" onPress={() => selected && router.push(`/request/new?serviceId=${selected.id}`)} />
    ) : undefined}>
      <Stack.Screen options={{ title: company.name }} />
      <Pressable accessibilityRole="button" accessibilityLabel="Back to results" onPress={back} hitSlop={8} style={{ flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 44, alignSelf: 'flex-start' }}>
        <Icon name="back" size={18} color={color.forest} /><T v="label" c={color.forest}>Back to results</T>
      </Pressable>
      {wide ? (
        <View style={{ flexDirection: 'row', gap: space.xxl, alignItems: 'flex-start' }}>
          <View style={{ flex: 1, gap: space.lg }}>{identity}{factsCard}</View>
          <View style={{ flex: 1.2 }}>{chooser}</View>
        </View>
      ) : <>{identity}{chooser}{factsCard}</>}
    </Page>
  );
}

function Row({ icon, title, body }: { icon: 'pin' | 'globe'; title: string; body: string }) {
  return (
    <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' }}>
      <Icon name={icon} size={18} color={color.forest} />
      <View style={{ flex: 1, gap: 2 }}><T v="bodyStrong">{title}</T><T v="caption" c={color.muted}>{body}</T></View>
    </View>
  );
}

/** A selectable service row: choosing sets the request scope; “Details” opens the full service page. */
function ServiceChoice({ service, selected, single, onPick }: { service: Service; selected: boolean; single: boolean; onPick: () => void }) {
  const where = service.mode === 'remote' ? 'Remote' : coverage(service.mode, service.areas);
  return (
    <View style={{ borderRadius: radius.lg, borderWidth: 2, borderColor: selected ? color.forest : 'transparent', backgroundColor: color.surface, overflow: 'hidden' }}>
      <Pressable accessibilityRole={single ? undefined : 'radio'} {...(single ? {} : checkedProps(selected))} accessibilityLabel={`${service.title}. ${service.category}. ${where}`}
        disabled={single} onPress={onPick} style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, minHeight: 72 }}>
        <Art id={artFor(service.category)} size={56} rounded={radius.md} />
        <View style={{ flex: 1, gap: 3 }}>
          <T v="bodyStrong" numberOfLines={2}>{service.title}</T>
          <T v="caption" c={color.muted}>{service.category}</T>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
            <Icon name={whereIcon(service.mode)} size={14} color={color.muted} />
            <T v="caption" c={color.muted} numberOfLines={2} style={{ flexShrink: 1 }}>{where}</T>
          </View>
        </View>
        {single ? null : (
          <View style={{ width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: color.forest, alignItems: 'center', justifyContent: 'center', backgroundColor: selected ? color.forest : 'transparent' }}>
            {selected ? <Icon name="check" size={14} color={color.onForest} strokeWidth={2.6} /> : null}
          </View>
        )}
      </Pressable>
      <Pressable accessibilityRole="link" accessibilityLabel={`Details for ${service.title}`} onPress={() => router.push(`/service/${service.id}`)}
        style={{ minHeight: 44, paddingHorizontal: space.md, justifyContent: 'center', borderTopWidth: 1, borderTopColor: color.line }}>
        <T v="label" c={color.forest}>Service details</T>
      </Pressable>
    </View>
  );
}
