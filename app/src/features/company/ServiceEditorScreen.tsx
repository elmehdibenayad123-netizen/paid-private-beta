import { useRef, useState } from 'react';
import { View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Button, Card, Chip, Field, type InputRef, Notice, Page, Pill, Skeleton, T } from '../../ui/components.tsx';
import { color, radius, space } from '../../ui/theme.ts';
import { isUncertain } from '../../lib/client.ts';
import { useMutation } from '../../lib/session.tsx';
import type { Mode, Service, ServiceStatus } from '../../lib/types.ts';
import { serviceStatus } from '../../domain/status.ts';
import { EMPTY_SERVICE, serviceDirty, serviceFieldsOf, type ServiceFields } from '../../domain/dirty.ts';
import { useLeaveGuard } from '../../ui/LeaveGuard.tsx';
import { CompanyGate } from './CompanyGate.tsx';
import { useCompany } from './useCompany.ts';

const SUGGESTED = ['Cleaning', 'Home maintenance', 'Design & creative', 'Business support', 'Learning & lessons', 'Personal care'];
// Paid has no premises customers visit: a service happens at the customer's location or remotely. An older
// "At our premises" listing keeps its truthful label until the owner chooses one of these; it isn't offered meanwhile.
const MODES: { value: Mode; label: string }[] = [{ value: 'customer_location', label: 'At customer location' }, { value: 'remote', label: 'Remote' }];
type Draft = ServiceFields;
type Errors = Partial<Record<'title' | 'description' | 'category' | 'mode' | 'areas', string>>;

export function ServiceEditorScreen() { return <CompanyGate><Editor /></CompanyGate>; }

/** Loads the service once, then hands it to a form keyed by service + load, so edits never reset mid-typing. */
function Editor() {
  const { id, saved } = useLocalSearchParams<{ id: string; saved?: string }>();
  const isNew = id === 'new';
  const company = useCompany();
  const [load, setLoad] = useState(0);
  const existing = company.data?.services.find(s => s.id === id) ?? null;
  if (company.data && company.data.role !== 'owner') return <Page><Notice tone="info" title="View only" body="Only company owners can edit services." /></Page>;
  if (!isNew && !existing) {
    return <Page><Stack.Screen options={{ title: 'Service' }} />
      {company.loading ? <View style={{ gap: space.md }}><Skeleton height={52} /><Skeleton height={104} /><Skeleton height={52} /></View>
        : company.error && !company.data ? <Notice tone="error" title="Couldn’t load this service" body={company.error.message} action="Try again" onAction={company.reload} />
        : <Notice tone="error" title="Service not found" body="It may belong to another company or have been removed." action="Back to services" onAction={() => router.back()} />}
    </Page>;
  }
  return <EditorForm key={`${id}:${load}`} isNew={isNew} justCreated={saved === 'draft' && load === 0} initial={existing} canPublish={company.data?.company.status === 'published'}
    onSaved={() => company.reload()} onReloadLatest={async () => { await company.reload(); setLoad(n => n + 1); }} />;
}

function EditorForm({ isNew, justCreated, initial, canPublish, onSaved, onReloadLatest }: { isNew: boolean; justCreated?: boolean; initial: Service | null; canPublish: boolean; onSaved: () => void; onReloadLatest: () => Promise<void> }) {
  const [draft, setDraft] = useState<Draft>(() => (initial ? serviceFieldsOf(initial) : { ...EMPTY_SERVICE }));
  const [base, setBase] = useState<Service | null>(initial);
  const [areaText, setAreaText] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [saved, setSaved] = useState<string | null>(justCreated ? 'Saved as a draft.' : null);
  const m = useMutation();
  const titleRef = useRef<InputRef>(null), descriptionRef = useRef<InputRef>(null), categoryRef = useRef<InputRef>(null), areasRef = useRef<InputRef>(null);
  // Back (header, browser, hardware) while the form differs from the saved service (or from a blank
  // new one), or while a save is in flight, asks first. A pending or unconfirmed save is never
  // cancelled or resent by leaving; a confirmed save makes the form clean again.
  const guard = useLeaveGuard(serviceDirty(draft, base ? serviceFieldsOf(base) : null, areaText) || m.busy, {
    what: isNew ? 'this new service' : 'this service',
    note: m.busy ? 'The service is still being saved. Leaving won’t cancel it: if Paid doesn’t confirm it, it stays in Pending actions.'
      : isUncertain(m.error) ? 'This save may already have gone through. It won’t be sent again automatically — check Pending actions before saving again.' : null,
  });
  const set = (patch: Partial<Draft>) => { setDraft(d => ({ ...d, ...patch })); setSaved(null); };
  const addArea = () => {
    const a = areaText.trim();
    if (a && !draft.areas.some(x => x.toLowerCase() === a.toLowerCase())) set({ areas: [...draft.areas, a] });
    setAreaText('');
  };
  const validate = (): boolean => {
    const e: Errors = {};
    if (!draft.title.trim()) e.title = 'Give the service a clear name.';
    if (!draft.description.trim()) e.description = 'Describe what’s included so customers know what to ask for.';
    if (!draft.category.trim()) e.category = 'Choose or type a category.';
    if (draft.mode === 'provider_location') e.mode = 'Choose where the work happens now: at the customer’s location or remote.';
    if (draft.mode !== 'remote' && !draft.areas.length) e.areas = 'Add at least one area you cover.';
    setErrors(e);
    const first = (['title', 'description', 'category', 'areas'] as const).find(k => e[k]);
    if (first) ({ title: titleRef, description: descriptionRef, category: categoryRef, areas: areasRef })[first].current?.focus();
    return !first;
  };
  const save = async (status: ServiceStatus) => {
    if (!validate()) return;
    const fields = { title: draft.title.trim(), description: draft.description.trim(), category: draft.category.trim(), mode: draft.mode, areas: draft.mode === 'remote' ? [] : draft.areas };
    const result = isNew
      ? await m.run<{ service: Service }>('/v1/company/services', 'POST', fields, { key: 'service' }, 'New service')
      : await m.run<{ service: Service }>(`/v1/company/services/${base!.id}`, 'PUT', { ...fields, expectedRevision: base!.revision, status }, { key: 'service', id: base!.id, revision: base!.revision }, 'Service');
    if (!result) return;
    setBase(result.service);
    setSaved(isNew ? 'Saved as a draft.' : status === base!.status ? 'Changes saved.' : `Service is now ${serviceStatus[status].label.toLowerCase()}.`);
    onSaved();
    // A confirmed new draft opens as an existing service; not if the user already left while it was saving.
    if (isNew && guard.allow()) router.replace(`/manage/service/${result.service.id}?saved=draft`);
  };
  const reloadLatest = async () => { m.clear(); await onReloadLatest(); };
  const status = base?.status ?? 'draft';

  return (
    <Page footer={
      <View style={{ gap: space.sm }}>
        {isNew ? <Button title="Save as draft" onPress={() => save('draft')} busy={m.busy} />
          : <>
            <View style={{ flexDirection: 'row', gap: space.sm }}>
              <Button title="Save changes" kind="secondary" onPress={() => save(status)} busy={m.busy} style={{ flex: 1 }} />
              {status !== 'published' ? <Button title="Publish" onPress={() => save('published')} disabled={!canPublish || m.busy} style={{ flex: 1 }} />
                : <Button title="Pause" kind="secondary" onPress={() => save('paused')} disabled={m.busy} style={{ flex: 1 }} />}
            </View>
            {status !== 'published' && !canPublish ? <T v="caption" c={color.muted} style={{ textAlign: 'center' }}>Publishing unlocks once Paid approves your company.</T> : null}
          </>}
      </View>}>
      <Stack.Screen options={{ title: isNew ? 'New service' : 'Edit service', headerBackButtonMenuEnabled: false }} />
      {guard.dialog}
      {!isNew ? <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
        <Pill label={serviceStatus[status].label} tone={serviceStatus[status].tone} /><T v="caption" c={color.muted} style={{ flex: 1 }}>{serviceStatus[status].help}</T>
      </View> : <T v="body" c={color.muted}>New services start as drafts. Customers see them only after you publish.</T>}

      {saved ? <Notice tone="success" title={saved} live /> : null}
      {m.error?.code === 'REVISION_CONFLICT' ? <Notice tone="warn" title="This service changed elsewhere" body="Your edits are still on screen but weren’t saved. Loading the latest version replaces them." action="Load latest" onAction={reloadLatest} />
        : m.error ? <Notice tone="error" title="Not saved" body={m.error.message} /> : null}

      <Field ref={titleRef} label="Service name" value={draft.title} onChangeText={title => set({ title })} error={errors.title} maxLength={120} placeholder="e.g. Home deep cleaning" />
      <Field ref={descriptionRef} label="What’s included" value={draft.description} onChangeText={description => set({ description })} error={errors.description} multiline maxLength={2000}
        hint="Say what you do, what customers should tell you, and how you quote." />

      <View style={{ gap: space.sm }}>
        <T v="label">Category</T>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
          {SUGGESTED.map(c => <Chip key={c} label={c} selected={draft.category === c} onPress={() => set({ category: c })} />)}
        </View>
        <Field ref={categoryRef} label="Or type a category" value={draft.category} onChangeText={category => set({ category })} error={errors.category} maxLength={80} />
      </View>

      <View style={{ gap: space.sm }}>
        <T v="label">Where the work happens</T>
        {draft.mode === 'provider_location' ? <Notice tone="warn" title="Visits to your premises are no longer offered on Paid" body="This service was set to “At our premises”, so customers can’t see or request it. Choose where the work happens now and save to list it again." /> : null}
        <View accessibilityRole="radiogroup" accessibilityLabel="Where the work happens" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
          {MODES.map(o => <Chip key={o.value} label={o.label} selected={draft.mode === o.value} onPress={() => { set({ mode: o.value }); setErrors(e => ({ ...e, mode: undefined })); }} />)}
        </View>
        {errors.mode ? <T v="caption" c={color.error} accessibilityLiveRegion="polite">{errors.mode}</T> : null}
      </View>

      {draft.mode !== 'remote' ? (
        <Card style={{ gap: space.md, borderRadius: radius.md }}>
          <T v="label">{draft.mode === 'customer_location' ? 'Areas you travel to' : 'Where customers visit you'}</T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
            {draft.areas.map(a => <Chip key={a} label={a} selected onRemove={() => set({ areas: draft.areas.filter(x => x !== a) })} />)}
          </View>
          <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'flex-end' }}>
            <View style={{ flex: 1 }}><Field ref={areasRef} label="Add an area" value={areaText} onChangeText={setAreaText} onSubmitEditing={addArea} returnKeyType="done" error={errors.areas} maxLength={160} placeholder="e.g. Al Reem Island" /></View>
            <Button title="Add" kind="secondary" onPress={addArea} small style={{ marginBottom: errors.areas ? 26 : 6 }} />
          </View>
        </Card>
      ) : <Notice tone="info" title="Remote service" body="Customers anywhere can request it; no address is collected." />}
    </Page>
  );
}
