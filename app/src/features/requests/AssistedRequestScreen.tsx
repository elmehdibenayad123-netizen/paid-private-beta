import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { router, Stack } from 'expo-router';
import { Art, Button, Card, Chip, Divider, Field, type InputRef, Notice, Page, Skeleton, T } from '../../ui/components.tsx';
import { Icon } from '../../ui/Icon.tsx';
import { color, space } from '../../ui/theme.ts';
import { MODE_LABEL } from '../../lib/format.ts';
import { useMutation, useResource, useSession } from '../../lib/session.tsx';
import { isCatalog, type Catalog, type Mode, type RequestDetail } from '../../lib/types.ts';
import type { RequestDraft } from '../../lib/drafts.ts';
import { drafts } from '../../lib/draft-store.ts';
import { OutcomeNotice } from '../shared/OutcomeNotice.tsx';

// "Ask Paid to find a company": a request with no service selected. Paid
// operations assigns an eligible company; nothing is sent to companies before that.
const KEY = 'assisted';
const STEPS = ['What you need', 'Where and when', 'Review and send'];
// Paid has no premises customers visit: work happens at the customer's place or remotely.
const MODES: { value: Mode; label: string }[] = [{ value: 'customer_location', label: 'At my place' }, { value: 'remote', label: 'Remote' }];
const WINDOWS = ['As soon as possible', 'This week', 'Next week', 'Weekend', 'Flexible'];

export function AssistedRequestScreen() {
  const { user } = useSession();
  const owner = user?.id ?? 'guest';
  const catalog = useResource<Catalog>('/v1/catalog', isCatalog, { isPublic: true });
  const [loaded, setLoaded] = useState<{ owner: string; draft: RequestDraft } | null>(null);
  useEffect(() => { let live = true; drafts.load(owner, KEY).then(d => { if (live) setLoaded({ owner, draft: d }); }); return () => { live = false; }; }, [owner]);
  const draft = loaded?.owner === owner ? loaded.draft : null;
  if (!draft) return <Page><Stack.Screen options={{ title: 'Ask Paid' }} /><Skeleton height={200} /></Page>;
  return <Form key={owner} owner={owner} initial={draft} categories={catalog.data?.categories.map(c => c.name) ?? []} areas={catalog.data?.areas ?? []} />;
}

function Form({ owner, initial, categories, areas }: { owner: string; initial: RequestDraft; categories: string[]; areas: string[] }) {
  const { user, accountSwitched, acknowledgeSwitch } = useSession();
  const [d, setD] = useState<RequestDraft>(() => ({ ...initial, mode: initial.mode || 'customer_location', category: initial.category || '' }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const m = useMutation();
  const titleRef = useRef<InputRef>(null), detailsRef = useRef<InputRef>(null), categoryRef = useRef<InputRef>(null), areaRef = useRef<InputRef>(null), windowRef = useRef<InputRef>(null);
  const update = (patch: Partial<RequestDraft>) => setD(prev => { const next = { ...prev, ...patch }; void drafts.save(owner, KEY, next); return next; });
  // A draft saved before provider-location was withdrawn falls back to the customer's place.
  const mode = (d.mode && d.mode !== 'provider_location' ? d.mode : 'customer_location') as Mode;

  const check = (step: number) => {
    const e: Record<string, string> = {};
    if (step === 0) {
      if (!d.category?.trim()) e.category = 'Choose or type the kind of service.';
      if (!d.title.trim()) e.title = 'Give your request a short title.';
      if (d.details.trim().length < 10) e.details = 'Add a few details so Paid can find the right company.';
    } else if (step === 1) {
      if (mode !== 'remote' && !d.area.trim()) e.area = 'Add the area, for example Al Reem Island.';
      if (!d.preferredWindow.trim()) e.preferredWindow = 'Choose or describe when suits you.';
    }
    setErrors(e);
    const order: [string, React.RefObject<InputRef | null>][] = [['category', categoryRef], ['title', titleRef], ['details', detailsRef], ['area', areaRef], ['preferredWindow', windowRef]];
    order.find(([k]) => e[k])?.[1].current?.focus();
    return !Object.keys(e).length;
  };
  const send = async () => {
    if (!user) { const claim = await drafts.markClaim(KEY); router.push(`/sign-in?claim=${claim}&next=${encodeURIComponent('/request/assisted')}`); return; }
    if (!user.emailVerified) { router.push(`/verify-pending?next=${encodeURIComponent('/request/assisted')}` as any); return; }
    const r = await m.run<{ request: RequestDetail }>('/v1/requests', 'POST', {
      serviceId: null, title: d.title.trim(), details: d.details.trim(), category: d.category!.trim(), mode, area: mode === 'remote' ? '' : d.area.trim(), preferredWindow: d.preferredWindow.trim(),
    }, { key: 'request' }, 'Request to Paid', { kind: 'request-draft', owner, serviceId: KEY });
    if (r) { void drafts.clear(owner, KEY); router.replace(`/request/${r.request.id}?sent=1`); }
  };
  const footer = d.step < 2
    ? <View style={{ flexDirection: 'row', gap: space.sm }}>
        {d.step > 0 ? <Button title="Back" kind="secondary" onPress={() => update({ step: d.step - 1 })} style={{ flex: 1 }} /> : null}
        <Button title="Continue" onPress={() => { if (check(d.step)) update({ step: d.step + 1 }); }} style={{ flex: 2 }} />
      </View>
    : <View style={{ gap: space.sm }}>
        {user && !user.emailVerified ? <Notice tone="info" title="Confirm your email to send" body="What you’ve written is kept on this device until then." /> : null}
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <Button title="Edit" kind="secondary" onPress={() => update({ step: 0 })} style={{ flex: 1 }} />
          <Button title={!user ? 'Sign in to send' : user.emailVerified ? 'Send to Paid' : 'Confirm email to send'} icon="send" onPress={send} busy={m.busy} style={{ flex: 2 }} />
        </View>
      </View>;

  return (
    <Page footer={footer}>
      <Stack.Screen options={{ title: 'Ask Paid' }} />
      <View style={{ flexDirection: 'row', gap: space.md, alignItems: 'center' }}>
        <Art id="state-search" size={56} rounded={12} />
        <View style={{ flex: 1 }}><T v="bodyStrong">Ask Paid to find a company</T><T v="caption" c={color.muted}>Paid reviews your request and assigns a suitable company. They then reply and can quote.</T></View>
      </View>
      {accountSwitched ? <Notice tone="warn" title="Account changed" body="Another tab signed in as a different account, so nothing was sent. An unsent draft stays with the account that wrote it." action="OK" onAction={acknowledgeSwitch} /> : null}
      <View accessibilityRole="progressbar" accessibilityLabel={`Step ${d.step + 1} of 3: ${STEPS[d.step]}`} style={{ gap: 6 }}>
        <View style={{ flexDirection: 'row', gap: 6 }}>{STEPS.map((_, i) => <View key={i} style={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: i <= d.step ? color.forest : color.line }} />)}</View>
        <T v="label" c={color.muted}>{`Step ${d.step + 1} of 3 · ${STEPS[d.step]}`}</T>
      </View>

      {d.step === 0 ? <>
        <View style={{ gap: space.sm }}>
          <T v="label">Kind of service</T>
          {categories.length ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>{categories.map(c => <Chip key={c} label={c} selected={d.category === c} onPress={() => update({ category: c })} />)}</View> : null}
          <Field ref={categoryRef} label="Or describe the kind of service" value={d.category ?? ''} onChangeText={category => update({ category })} error={errors.category} maxLength={80} placeholder="e.g. Pest control" />
        </View>
        <Field ref={titleRef} label="Title" value={d.title} onChangeText={title => update({ title })} error={errors.title} maxLength={120} placeholder="e.g. Ants in the kitchen" />
        <Field ref={detailsRef} label="Details" value={d.details} onChangeText={details => update({ details })} error={errors.details} multiline maxLength={4000}
          hint="What needs doing and anything a company should know. Don’t include passwords or payment details." />
      </> : null}

      {d.step === 1 ? <>
        <View style={{ gap: space.sm }}>
          <T v="label">Where should the work happen?</T>
          <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>{MODES.map(o => <Chip key={o.value} label={o.label} selected={mode === o.value} onPress={() => update({ mode: o.value })} />)}</View>
        </View>
        {mode === 'remote' ? <Notice tone="info" title="Remote" body="No address needed." /> : <View style={{ gap: space.sm }}>
          <Field ref={areaRef} label="Area" value={d.area} onChangeText={area => update({ area })} error={errors.area} maxLength={160} placeholder="e.g. Al Reem Island" hint="Just the area. Share an exact address only when you agree arrangements." />
          {areas.length ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>{areas.slice(0, 8).map(a => <Chip key={a} icon="pin" label={a} selected={d.area === a} onPress={() => update({ area: a })} />)}</View> : null}
        </View>}
        <View style={{ gap: space.sm }}>
          <T v="label">When suits you?</T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>{WINDOWS.map(w => <Chip key={w} label={w} selected={d.preferredWindow === w} onPress={() => update({ preferredWindow: w })} />)}</View>
          <Field ref={windowRef} label="Or describe it" value={d.preferredWindow} onChangeText={preferredWindow => update({ preferredWindow })} error={errors.preferredWindow} maxLength={240} />
        </View>
      </> : null}

      {d.step === 2 ? <>
        <Card style={{ gap: space.md }}>
          {[['Kind of service', d.category ?? ''], ['Title', d.title], ['Details', d.details], ['Where', mode === 'remote' ? 'Remote' : `${MODE_LABEL[mode]} · ${d.area}`], ['When', d.preferredWindow]].map(([k, v], i) => (
            <View key={k} style={{ gap: space.md }}>{i ? <Divider /> : null}<View style={{ gap: 2 }}><T v="label" c={color.muted}>{k}</T><T v="body">{v}</T></View></View>
          ))}
        </Card>
        {[['shield', 'Paid reviews the request and assigns a company that offers this kind of service.'], ['chat', 'The company can message you and send an exact quote in AED.'], ['check', 'Nothing is agreed until you accept a quote.']].map(([icon, text]) => (
          <View key={text} style={{ flexDirection: 'row', gap: space.sm, alignItems: 'center' }}><Icon name={icon as any} size={18} color={color.forest} /><T v="caption" style={{ flex: 1 }}>{text}</T></View>
        ))}
        {!user ? <Notice tone="info" title="Sign in to send" body="Your request is kept on this device while you sign in or create an account." /> : null}
        <OutcomeNotice error={m.error} what="Request" refused="Request not sent" />
      </> : null}
    </Page>
  );
}
