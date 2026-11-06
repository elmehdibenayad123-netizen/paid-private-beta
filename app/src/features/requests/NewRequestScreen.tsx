import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Art, Button, Card, Chip, Divider, Field, type InputRef, Notice, Page, Skeleton, StateView, T } from '../../ui/components.tsx';
import { Icon } from '../../ui/Icon.tsx';
import { artFor } from '../../ui/art.ts';
import { color, space } from '../../ui/theme.ts';
import { MODE_LABEL } from '../../lib/format.ts';
import { useMutation, useResource, useSession } from '../../lib/session.tsx';
import { isCompany, isService, type Company, type RequestDetail, type Service } from '../../lib/types.ts';
import type { RequestDraft } from '../../lib/drafts.ts';
import { drafts } from '../../lib/draft-store.ts';
import { OutcomeNotice } from '../shared/OutcomeNotice.tsx';

type Detail = { service: Service; company: Company };
const valid = (d: any) => isService(d?.service) && isCompany(d?.company);
const WINDOWS = ['As soon as possible', 'This week', 'Next week', 'Weekend', 'Flexible'];
const STEPS = ['What you need', 'Where and when', 'Review and send'];

export function NewRequestScreen() {
  const { serviceId } = useLocalSearchParams<{ serviceId: string }>();
  const { data, error, loading, reload } = useResource<Detail>(serviceId ? `/v1/services/${encodeURIComponent(serviceId)}` : null, valid, { isPublic: true });
  const { user } = useSession();
  // Drafts are private per actor: a different account (or signing out) loads its own, never this one.
  const owner = user?.id ?? 'guest';
  const [loaded, setLoaded] = useState<{ owner: string; draft: RequestDraft } | null>(null);
  useEffect(() => {
    let live = true;
    drafts.load(owner, serviceId).then(d => { if (live) setLoaded({ owner, draft: d }); });
    return () => { live = false; };
  }, [owner, serviceId]);
  const draft = loaded?.owner === owner ? loaded.draft : null;
  if (!data || !draft) {
    return <Page><Stack.Screen options={{ title: 'Request a quote' }} />
      {loading || !draft ? <View style={{ gap: space.md }}><Skeleton height={72} /><Skeleton height={52} /><Skeleton height={120} /></View>
        : error?.status === 404 ? <StateView art="state-search" title="This service isn’t available now" body="It may have been paused. Your draft is kept on this device." action="Browse services" onAction={() => router.navigate('/')} />
        : <StateView art="state-work" title="Couldn’t load this service" body={error?.message} action="Try again" onAction={reload} />}
    </Page>;
  }
  return <RequestForm key={owner} owner={owner} service={data.service} initial={draft} />;
}

function RequestForm({ owner, service: s, initial }: { owner: string; service: Service; initial: RequestDraft }) {
  const { user, accountSwitched, acknowledgeSwitch } = useSession();
  const [d, setD] = useState<RequestDraft>(() => ({ ...initial, area: s.mode === 'remote' ? '' : initial.area || (s.areas.length === 1 ? s.areas[0] : '') }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const m = useMutation();
  const titleRef = useRef<InputRef>(null), detailsRef = useRef<InputRef>(null), windowRef = useRef<InputRef>(null);
  const update = (patch: Partial<RequestDraft>) => setD(prev => { const next = { ...prev, ...patch }; void drafts.save(owner, s.id, next); return next; });
  const own = user?.companyId === s.companyId;

  const check = (step: number) => {
    const e: Record<string, string> = {};
    if (step === 0) {
      if (!d.title.trim()) e.title = 'Give your request a short title.';
      if (d.details.trim().length < 10) e.details = 'Add a few details so the company can quote accurately.';
    }
    if (step === 1) {
      if (s.mode !== 'remote' && !d.area) e.area = 'Choose the area where you need the service.';
      if (!d.preferredWindow.trim()) e.preferredWindow = 'Choose or describe when suits you.';
    }
    setErrors(e);
    if (e.title) titleRef.current?.focus(); else if (e.details) detailsRef.current?.focus(); else if (e.preferredWindow && !e.area) windowRef.current?.focus();
    return Object.keys(e).length === 0;
  };
  const next = () => { if (check(d.step)) update({ step: d.step + 1 }); };
  const here = `/request/new?serviceId=${s.id}`;
  const send = async () => {
    if (!user) { const claim = await drafts.markClaim(s.id); router.push(`/sign-in?claim=${claim}&next=${encodeURIComponent(here)}`); return; }
    // Unconfirmed address: the server refuses private activity; the draft stays on this device for review afterwards.
    if (!user.emailVerified) { router.push(`/verify-pending?next=${encodeURIComponent(here)}` as any); return; }
    const r = await m.run<{ request: RequestDetail }>('/v1/requests', 'POST', {
      serviceId: s.id, title: d.title.trim(), details: d.details.trim(), category: s.category, mode: s.mode, area: s.mode === 'remote' ? '' : d.area, preferredWindow: d.preferredWindow.trim(),
    }, { key: 'request' }, 'Service request', { kind: 'request-draft', owner, serviceId: s.id });
    if (r) { void drafts.clear(owner, s.id); router.replace(`/request/${r.request.id}?sent=1`); }
  };

  const footer = own ? <Notice tone="info" title="This is your company’s service" body="You can’t request your own service." />
    : d.step < 2 ? <View style={{ flexDirection: 'row', gap: space.sm }}>
        {d.step > 0 ? <Button title="Back" kind="secondary" onPress={() => update({ step: d.step - 1 })} style={{ flex: 1 }} /> : null}
        <Button title="Continue" onPress={next} style={{ flex: 2 }} />
      </View>
    : <View style={{ gap: space.sm }}>
        {user && !user.emailVerified ? <Notice tone="info" title="Confirm your email to send" body="What you’ve written is kept on this device until then." /> : null}
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <Button title="Edit" kind="secondary" onPress={() => update({ step: 0 })} style={{ flex: 1 }} />
          <Button title={!user ? 'Sign in to send' : user.emailVerified ? 'Send request' : 'Confirm email to send'} icon="send" onPress={send} busy={m.busy} style={{ flex: 2 }} />
        </View>
      </View>;

  return (
    <Page footer={footer}>
      <Stack.Screen options={{ title: 'Request a quote' }} />
      <View style={{ flexDirection: 'row', gap: space.md, alignItems: 'center' }}>
        <Art id={artFor(s.category)} size={52} rounded={12} />
        <View style={{ flex: 1 }}><T v="bodyStrong" numberOfLines={2}>{s.title}</T><T v="caption" c={color.muted}>{s.companyName}</T></View>
      </View>
      {accountSwitched ? <Notice tone="warn" title="Account changed" body="Another tab signed in as a different account, so nothing was sent. An unsent draft stays with the account that wrote it." action="OK" onAction={acknowledgeSwitch} /> : null}
      <View accessibilityRole="progressbar" accessibilityLabel={`Step ${d.step + 1} of 3: ${STEPS[d.step]}`} style={{ gap: 6 }}>
        <View style={{ flexDirection: 'row', gap: 6 }}>{STEPS.map((_, i) => <View key={i} style={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: i <= d.step ? color.forest : color.line }} />)}</View>
        <T v="label" c={color.muted}>{`Step ${d.step + 1} of 3 · ${STEPS[d.step]}`}</T>
      </View>

      {d.step === 0 ? <>
        <Field ref={titleRef} label="Title" value={d.title} onChangeText={title => update({ title })} error={errors.title} maxLength={120} placeholder="e.g. Deep clean of a 2-bedroom flat" />
        <Field ref={detailsRef} label="Details" value={d.details} onChangeText={details => update({ details })} error={errors.details} multiline maxLength={4000}
          hint="Size, what needs doing, anything the company should know. Don’t include passwords or payment details." />
      </> : null}

      {d.step === 1 ? <>
        {s.mode === 'remote' ? <Notice tone="info" title="Remote service" body="No address needed. You’ll arrange the details in messages." />
          : <View style={{ gap: space.sm }}>
            <T v="label">{s.mode === 'customer_location' ? 'Where do you need it?' : 'Which location will you visit?'}</T>
            <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
              {s.areas.map(a => <Chip key={a} icon="pin" label={a} selected={d.area === a} onPress={() => update({ area: a })} />)}
            </View>
            {errors.area ? <T v="caption" c={color.error}>{errors.area}</T> : <T v="caption" c={color.muted}>{s.companyName} covers these areas. Share your exact address only when you agree arrangements.</T>}
          </View>}
        <View style={{ gap: space.sm }}>
          <T v="label">When suits you?</T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
            {WINDOWS.map(w => <Chip key={w} label={w} selected={d.preferredWindow === w} onPress={() => update({ preferredWindow: w })} />)}
          </View>
          <Field ref={windowRef} label="Or describe it" value={d.preferredWindow} onChangeText={preferredWindow => update({ preferredWindow })} error={errors.preferredWindow} maxLength={240} placeholder="e.g. Saturday morning" />
          <T v="caption" c={color.muted}>This is a preference, not a booking. You’ll agree the actual time with the company after accepting a quote.</T>
        </View>
      </> : null}

      {d.step === 2 ? <>
        <Card style={{ gap: space.md }}>
          <ReviewRow label="Title" value={d.title} />
          <Divider />
          <ReviewRow label="Details" value={d.details} />
          <Divider />
          <ReviewRow label="Where" value={s.mode === 'remote' ? 'Remote' : `${MODE_LABEL[s.mode]} · ${d.area}`} />
          <Divider />
          <ReviewRow label="When" value={d.preferredWindow} />
        </Card>
        <View style={{ gap: space.sm }}>
          {[['send', `${s.companyName} receives your request and can message you.`], ['requests', 'They may send an exact quote in AED.'], ['check', 'Nothing is agreed until you accept a quote.']].map(([icon, text]) => (
            <View key={text} style={{ flexDirection: 'row', gap: space.sm, alignItems: 'center' }}><Icon name={icon as any} size={18} color={color.forest} /><T v="caption" style={{ flex: 1 }}>{text}</T></View>
          ))}
        </View>
        {!user ? <Notice tone="info" title="Sign in to send" body="Your request is kept on this device while you sign in or create an account." /> : null}
        <OutcomeNotice error={m.error} what="Request" refused={m.error?.code === 'SERVICE_CHANGED' ? 'This service changed — request not sent' : 'Request not sent'} />
      </> : null}
    </Page>
  );
}

function ReviewRow({ label, value }: { label: string; value: string }) {
  return <View style={{ gap: 2 }}><T v="label" c={color.muted}>{label}</T><T v="body">{value}</T></View>;
}
