import { View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Button, Card, Divider, Notice, Page, Pill, Skeleton, StateView, T } from '../../ui/components.tsx';
import { Icon } from '../../ui/Icon.tsx';
import { color, space } from '../../ui/theme.ts';
import { aed, dubaiDateTime } from '../../lib/format.ts';
import { useMutation, useResource } from '../../lib/session.tsx';
import type { RequestDetail } from '../../lib/types.ts';
import { validRequest } from './RequestDetailScreen.tsx';
import { ReviewRow } from './QuoteComposerScreen.tsx';
import { OutcomeNotice } from '../shared/OutcomeNotice.tsx';

export function OfferReviewScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const req = useResource<{ request: RequestDetail }>(`/v1/requests/${encodeURIComponent(id)}`, validRequest);
  const m = useMutation();
  const r = req.data?.request;
  if (!r) return <Page><Stack.Screen options={{ title: 'Offer' }} />
    {req.loading ? <Skeleton height={260} /> : <StateView art="state-work" title="Couldn’t load this offer" body={req.error?.message} action="Try again" onAction={req.reload} />}</Page>;
  // The exact version on screen is the one accepted: id, version and digest are sent together.
  const entry = r.offers[0];
  if (!entry || r.viewerRole !== 'customer') return <Page><Notice tone="info" title="No offer to review" action="Back to request" onAction={() => router.back()} /></Page>;
  const o = entry.offer;
  const usable = entry.state === 'current' && !entry.expired && r.companyEligible;
  const accept = async () => {
    const res = await m.run<{ request: RequestDetail }>(`/v1/requests/${r.id}/accept`, 'POST',
      { expectedRevision: r.revision, offerId: o.id, offerVersion: o.version, offerDigest: entry.digest },
      { key: 'request', id: r.id, revision: r.revision, offerId: o.id, offerVersion: o.version, offerDigest: entry.digest }, `Accept ${o.number}`);
    if (res?.request.job) router.replace(`/job/${res.request.job.id}?agreed=1`);
  };
  const stale = !!m.error && ['OFFER_CONFLICT', 'REVISION_CONFLICT', 'OFFER_EXPIRED', 'STATE_CONFLICT'].includes(m.error.code);
  return (
    <Page footer={usable ? <View style={{ gap: space.sm }}>
      <Button title={`Accept offer · ${aed(o.priceCents)}`} icon="check" onPress={accept} busy={m.busy} accessibilityHint="Agrees this exact scope and price with the company" />
      <T v="caption" c={color.muted} style={{ textAlign: 'center' }}>Accept the quote to agree the work. Set the time with the company afterwards.</T>
    </View> : <Button title="Back to request" kind="secondary" onPress={() => router.back()} />}>
      <Stack.Screen options={{ title: `Offer v${o.version}` }} />
      <View style={{ gap: space.sm }}>
        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
          <Pill label={`Version ${o.version}`} tone="neutral" />
          <Pill label={entry.state === 'accepted' ? 'Accepted' : entry.expired ? 'Expired' : entry.state === 'current' ? 'Open' : 'Closed'} tone={usable ? 'lime' : 'neutral'} />
        </View>
        <T v="caption" c={color.muted}>{`${o.companyName} · ${o.number} · for “${r.title}”`}</T>
        <T v="display" accessibilityRole="header">{aed(o.priceCents)}</T>
        <T v="caption" c={color.muted}>Total for the whole job, as quoted by the company.</T>
      </View>
      {entry.expired && entry.state === 'current' ? <Notice tone="warn" title="This offer expired" body={`It was valid until ${dubaiDateTime(o.validUntil)}. Nothing was agreed. Message the company to ask for a new version.`} /> : null}
      {!r.companyEligible && entry.state === 'current' ? <Notice tone="error" title="This company can’t take new work right now" body="The offer can’t be accepted at the moment." /> : null}
      {stale ? <Notice tone="warn" title="This offer is no longer current" body={`${m.error!.message} Nothing was agreed.`} action="Load the latest" onAction={() => { m.clear(); req.reload(); }} />
        : <OutcomeNotice error={m.error} what="Acceptance" refused="Offer not accepted" />}
      <Card style={{ gap: space.md }}>
        <ReviewRow label="What’s included" value={o.scope} />
        <Divider /><ReviewRow label="Not included" value={o.exclusions || 'Nothing listed'} />
        <Divider /><ReviewRow label="Proposed timing" value={o.proposedWindow} />
        <Divider /><ReviewRow label="Offer valid until" value={`${dubaiDateTime(o.validUntil)} (Abu Dhabi)`} />
        <Divider /><ReviewRow label="Sent" value={dubaiDateTime(o.issuedAt)} />
      </Card>
      <View style={{ gap: space.sm }}>
        {[['check', 'Accepting agrees this exact scope and total. It can’t be changed afterwards.'], ['clock', 'You’ll confirm the time and arrangements with the company in the job.'], ['info', 'Accepting doesn’t charge you. Once the work is complete, the company can request this exact total in the job.']].map(([icon, text]) => (
          <View key={text} style={{ flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' }}><Icon name={icon as any} size={18} color={color.forest} /><T v="caption" style={{ flex: 1 }}>{text}</T></View>
        ))}
      </View>
    </Page>
  );
}
