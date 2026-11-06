import { useRef, useState } from 'react';
import { View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Button, Card, Chip, Divider, Field, type InputRef, Notice, Page, Skeleton, StateView, T } from '../../ui/components.tsx';
import { color, space } from '../../ui/theme.ts';
import { aed, dubaiDateTime, endOfDubaiDayIn, parseAed } from '../../lib/format.ts';
import { isUncertain } from '../../lib/client.ts';
import { useMutation, useResource } from '../../lib/session.tsx';
import type { RequestDetail } from '../../lib/types.ts';
import { quoteDirty, type QuoteFields } from '../../domain/dirty.ts';
import { useLeaveGuard } from '../../ui/LeaveGuard.tsx';
import { validRequest } from './RequestDetailScreen.tsx';
import { OutcomeNotice } from '../shared/OutcomeNotice.tsx';

const VALIDITY = [{ days: 1, label: '1 day' }, { days: 3, label: '3 days' }, { days: 7, label: '7 days' }, { days: 14, label: '14 days' }];

export function QuoteComposerScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const req = useResource<{ request: RequestDetail }>(`/v1/requests/${encodeURIComponent(id)}`, validRequest);
  const r = req.data?.request;
  if (!r) return <Page><Stack.Screen options={{ title: 'Prepare a quote' }} />
    {req.loading ? <Skeleton height={200} /> : <StateView art="state-work" title="Couldn’t load this request" body={req.error?.message} action="Try again" onAction={req.reload} />}</Page>;
  if (r.viewerRole !== 'company') return <Page><Notice tone="info" title="Only the assigned company can send a quote" /></Page>;
  if (!['with_company', 'offer_available'].includes(r.status)) return <Page><Notice tone="info" title="This request can’t receive a new offer" body="It has been accepted, declined or withdrawn." action="Back to request" onAction={() => router.back()} /></Page>;
  if (!r.companyEligible) return <Page><Notice tone="error" title="New offers are paused for your company" /></Page>;
  return <Composer r={r} />;
}

function Composer({ r }: { r: RequestDetail }) {
  const prev = r.offer;
  // How the composer opened: the current offer when replacing one, else the customer's preferred timing.
  const [initial, setInitial] = useState<QuoteFields>(() => ({ scope: prev?.scope ?? '', exclusions: prev?.exclusions ?? '', total: prev ? (prev.priceCents / 100).toFixed(2) : '', timing: prev?.proposedWindow ?? r.preferredWindow, days: 7 }));
  const [scope, setScope] = useState(initial.scope);
  const [exclusions, setExclusions] = useState(initial.exclusions);
  const [total, setTotal] = useState(initial.total);
  const [timing, setTiming] = useState(initial.timing);
  const [days, setDays] = useState(initial.days);
  const [reviewing, setReviewing] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const m = useMutation();
  const scopeRef = useRef<InputRef>(null), totalRef = useRef<InputRef>(null), timingRef = useRef<InputRef>(null);
  const fils = parseAed(total);
  const validUntil = endOfDubaiDayIn(days);
  const current: QuoteFields = { scope, exclusions, total, timing, days };
  // Back (header, browser, hardware) while the offer differs from how it opened, or while it is
  // being sent, asks first. A pending or unconfirmed send is never cancelled or resent by leaving.
  const guard = useLeaveGuard(quoteDirty(current, initial) || m.busy, {
    what: 'this offer',
    note: m.busy ? 'The offer is still being sent. Leaving won’t cancel it: if Paid doesn’t confirm it, it stays in Pending actions.'
      : isUncertain(m.error) ? 'This offer may already have been sent. It won’t be sent again automatically — check Pending actions before sending another.' : null,
  });

  const review = () => {
    const e: Record<string, string> = {};
    if (!scope.trim()) e.scope = 'Describe exactly what the price covers.';
    if (fils === null) e.total = 'Enter the total in AED, e.g. 330 or 330.50.';
    if (!timing.trim()) e.timing = 'Say when you could do the work.';
    setErrors(e);
    if (e.scope) scopeRef.current?.focus(); else if (e.total) totalRef.current?.focus(); else if (e.timing) timingRef.current?.focus();
    if (!Object.keys(e).length) setReviewing(true);
  };
  const send = async () => {
    const sent = current;
    const res = await m.run(`/v1/requests/${r.id}/offers`, 'POST', {
      expectedRevision: r.revision, scope: scope.trim(), exclusions: exclusions.trim(), priceCents: fils!, currency: 'AED', proposedWindow: timing.trim(), validUntil,
    }, { key: 'request', id: r.id, revision: r.revision }, 'Offer');
    if (!res) return;
    setInitial(sent); // confirmed: the form now matches the saved offer, so nothing is unsaved
    if (guard.allow()) router.back(); // not if the user already left while it was sending
  };

  if (reviewing) {
    return (
      <Page footer={<View style={{ flexDirection: 'row', gap: space.sm }}>
        <Button title="Edit" kind="secondary" onPress={() => setReviewing(false)} style={{ flex: 1 }} />
        <Button title={`Send offer · ${aed(fils!)}`} icon="send" onPress={send} busy={m.busy} style={{ flex: 2 }} />
      </View>}>
        <Stack.Screen options={{ title: 'Review offer', headerBackButtonMenuEnabled: false }} />
        {guard.dialog}
        <T v="title" accessibilityRole="header">Check before sending</T>
        <T v="body" c={color.muted}>The customer sees exactly this. If they accept it, this becomes the agreement and can’t be edited.</T>
        {prev ? <Notice tone="warn" title={`This replaces version ${prev.version}`} body="The customer will need to review the new version. The earlier one stays in history." /> : null}
        <Card style={{ gap: space.md }}>
          <ReviewRow label="Total" value={aed(fils!)} big />
          <Divider /><ReviewRow label="What’s included" value={scope.trim()} />
          <Divider /><ReviewRow label="Not included" value={exclusions.trim() || 'Nothing listed'} />
          <Divider /><ReviewRow label="Proposed timing" value={timing.trim()} />
          <Divider /><ReviewRow label="Valid until" value={`${dubaiDateTime(validUntil)} (Abu Dhabi)`} />
        </Card>
        <T v="caption" c={color.muted}>Sending or accepting an offer doesn’t charge the customer; once the job is complete you can request this exact total in the job. Timing is a proposal; you’ll confirm arrangements together after acceptance.</T>
        <OutcomeNotice error={m.error} what="Offer" refused={m.error?.code === 'REVISION_CONFLICT' ? 'The request changed — offer not sent' : 'Offer not sent'} conflictAction="Back to request" onConflict={() => router.back()} />
      </Page>
    );
  }
  return (
    <Page footer={<Button title="Review offer" onPress={review} />}>
      <Stack.Screen options={{ title: prev ? `Replace offer v${prev.version}` : 'Prepare a quote', headerBackButtonMenuEnabled: false }} />
      {guard.dialog}
      <Card style={{ gap: 4, backgroundColor: color.canvas }}>
        <T v="label" c={color.muted}>Customer asked</T>
        <T v="bodyStrong">{r.title}</T>
        <T v="caption" numberOfLines={4}>{r.details}</T>
      </Card>
      <Field ref={scopeRef} label="What’s included" value={scope} onChangeText={setScope} error={errors.scope} multiline maxLength={4000} hint="List the work this price covers." />
      <Field label="Not included (optional)" value={exclusions} onChangeText={setExclusions} multiline maxLength={2000} hint="e.g. materials, parking, extra rooms." />
      <Field ref={totalRef} label="Total price (AED)" value={total} onChangeText={setTotal} error={errors.total} keyboardType="decimal-pad" maxLength={12} placeholder="0.00"
        hint={fils ? `Customer sees ${aed(fils)}` : 'One total for the whole job.'} />
      <Field ref={timingRef} label="When you could do it" value={timing} onChangeText={setTiming} error={errors.timing} maxLength={240} />
      <View style={{ gap: space.sm }}>
        <T v="label">Offer valid for</T>
        <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
          {VALIDITY.map(v => <Chip key={v.days} label={v.label} selected={days === v.days} onPress={() => setDays(v.days)} />)}
        </View>
        <T v="caption" c={color.muted}>{`Until ${dubaiDateTime(validUntil)} Abu Dhabi time`}</T>
      </View>
    </Page>
  );
}

export function ReviewRow({ label, value, big }: { label: string; value: string; big?: boolean }) {
  return <View style={{ gap: 2 }}><T v="label" c={color.muted}>{label}</T><T v={big ? 'title' : 'body'}>{value}</T></View>;
}
