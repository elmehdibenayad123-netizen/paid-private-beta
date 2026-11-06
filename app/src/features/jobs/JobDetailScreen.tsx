import { useCallback, useState } from 'react';
import { Pressable, View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Button, Card, Chip, Divider, Field, Notice, Page, Pill, Segmented, Skeleton, StateView, T } from '../../ui/components.tsx';
import { Icon } from '../../ui/Icon.tsx';
import { color, radius, space } from '../../ui/theme.ts';
import { aed, dubaiDateTime, MODE_LABEL, windowChoices } from '../../lib/format.ts';
import { useMutation, useResource } from '../../lib/session.tsx';
import { isJob, type Job, type Payload } from '../../lib/types.ts';
import { jobStatus, terminalJob } from '../../domain/status.ts';
import { jobStep } from '../../domain/attention.ts';
import { History } from '../requests/History.tsx';
import { ReviewRow } from '../requests/QuoteComposerScreen.tsx';
import { usePolling } from '../requests/RequestDetailScreen.tsx';
import { OutcomeNotice } from '../shared/OutcomeNotice.tsx';
import { PaymentPanel } from './PaymentPanel.tsx';
import { paymentPanel } from '../../domain/payment.ts';
import { journeyStages } from '../../domain/journey.ts';
import { JourneyProgress, SummaryCard } from '../shared/Journey.tsx';

const validJob = (d: any) => isJob(d?.job);
type Panel = null | 'propose' | 'cancel' | 'issue' | 'complete';

export function JobDetailScreen() {
  const { id, agreed } = useLocalSearchParams<{ id: string; agreed?: string }>();
  const [tab, setTab] = useState<'agreement' | 'history'>('agreement');
  const res = useResource<{ job: Job }>(`/v1/jobs/${encodeURIComponent(id)}`, validJob);
  const { reload } = res;
  usePolling(useCallback(() => { reload(); }, [reload]));
  const j = res.data?.job;
  if (!j) return <Page><Stack.Screen options={{ title: 'Job' }} />
    {res.loading ? <View style={{ gap: space.md }}><Skeleton height={140} style={{ borderRadius: radius.lg }} /><Skeleton height={200} /></View>
      : res.error?.status === 404 ? <StateView art="state-search" title="This job isn’t available" body="It may belong to another account, or your access changed." action="Go to Home" onAction={() => router.navigate('/')} />
      : <StateView art="state-work" title="Couldn’t load this job" body={res.error?.message} action="Try again" onAction={res.reload} />}</Page>;
  const s = jobStatus[j.status], company = j.viewerRole === 'company';
  const where = j.agreement.mode === 'remote' ? 'Remote' : `${MODE_LABEL[j.agreement.mode]} · ${j.agreement.area}`;
  const pay = paymentPanel(j.payment, j.viewerRole, j.status);
  const stages = journeyStages({ requestStatus: 'accepted', hadOffer: true,
    job: { status: j.status, previousStatus: j.previousStatus, arrangementConfirmed: !!j.arrangement?.confirmedAt, paymentState: j.payment.state } });
  return (
    <Page>
      <Stack.Screen options={{ title: j.number }} />
      {agreed && j.status === 'agreed' && j.viewerRole === 'customer' ? <Notice tone="success" title="Agreed" body="You accepted the exact offer. Next, agree the time with the company. Accepting didn’t charge you." live /> : null}
      {res.error ? <Notice tone="warn" title="Showing saved details" body="The latest version couldn’t be loaded." action="Try again" onAction={res.reload} /> : null}
      <View style={{ gap: space.sm }}>
        <Pill label={s.label} tone={s.tone} />
        <T v="title" accessibilityRole="header">{j.title}</T>
        <T v="caption" c={color.muted}>{`${company ? 'Customer job' : j.companyName} · ${j.number} · ${aed(j.offer.priceCents)}`}</T>
      </View>
      {/* The one current action leads, then payment; facts, progress and records follow. */}
      {j.viewerRole === 'operations' ? <OperationsPanel j={j} /> : <Actions j={j} onChanged={res.reload} />}
      {j.payment.state !== 'not_due' ? <PaymentPanel j={j} onChanged={res.reload} /> : null}
      <SummaryCard facts={[
        company ? { icon: 'account', label: 'For', value: 'A customer (private job)' } : { icon: 'store', label: 'Company', value: j.companyName },
        { icon: 'requests', label: 'Agreed total', value: `${aed(j.offer.priceCents)} · ${j.offer.number}`, strong: true },        { icon: j.agreement.mode === 'remote' ? 'globe' : 'pin', label: 'Where', value: where },
        { icon: 'clock', label: 'Time', value: j.arrangement ? `${j.arrangement.window} · ${j.arrangement.confirmedAt ? 'confirmed' : 'proposed, not confirmed'}` : 'Not arranged yet' },
        { icon: 'check', label: 'Payment', value: pay.pill.label },
      ]}>
        <JourneyProgress stages={stages} />
        <T v="caption" c={color.muted}>Work, payment confirmation and bank settlement are separate. Paid doesn’t report bank settlement.</T>
      </SummaryCard>
      <Button title="Messages" icon="chat" kind="secondary" accessibilityHint="Opens the private conversation for this job’s request" onPress={() => router.push(`/request/${j.requestId}?tab=messages`)} />
      <Segmented label="Job sections" value={tab} onChange={setTab} options={[{ value: 'agreement', label: 'Agreement' }, { value: 'history', label: 'History' }]} />
      <View style={{ display: tab === 'agreement' ? 'flex' : 'none', gap: space.lg }}>
      {j.arrangement ? <Card style={{ gap: space.sm }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}><Icon name="clock" color={color.forest} /><T v="heading" style={{ flex: 1 }}>Arrangements</T>
          <Pill label={j.arrangement.confirmedAt ? 'Confirmed' : 'Proposed'} tone={j.arrangement.confirmedAt ? 'success' : 'info'} /></View>
        <T v="bodyStrong">{j.arrangement.window}</T>
        {j.arrangement.note ? <T v="body">{j.arrangement.note}</T> : null}
        <T v="caption" c={color.muted}>{`Proposed by ${j.arrangement.proposedBy === j.viewerRole ? 'you' : j.arrangement.proposedBy === 'company' ? j.companyName : 'the customer'}${j.arrangement.confirmedAt ? ` · confirmed ${dubaiDateTime(j.arrangement.confirmedAt)}` : ''}`}</T>
      </Card> : null}
      <Card style={{ gap: space.md }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}><Icon name="shield" color={color.forest} /><T v="heading" style={{ flex: 1 }}>Agreement</T><Pill label={`${j.offer.number}`} tone="neutral" /></View>
        <ReviewRow label="Total" value={aed(j.offer.priceCents)} big />
        <Divider /><ReviewRow label="What’s included" value={j.offer.scope} />
        <Divider /><ReviewRow label="Not included" value={j.offer.exclusions || 'Nothing listed'} />
        <Divider /><ReviewRow label="Where" value={j.agreement.mode === 'remote' ? 'Remote' : `${MODE_LABEL[j.agreement.mode]} · ${j.agreement.area}`} />
        <Divider /><ReviewRow label="Accepted" value={dubaiDateTime(j.acceptedAt)} />
        <T v="caption" c={color.muted}>This agreement doesn’t change. Arrangements, progress and payment are tracked separately. Once the job is complete, the company can request this exact total here.</T>
      </Card>
      <Button title="Original request details" kind="ghost" onPress={() => router.push(`/request/${j.requestId}?tab=details`)} />
      </View>
      <View style={{ display: tab === 'history' ? 'flex' : 'none' }}>
        <History events={j.history} viewerRole={j.viewerRole} />
      </View>
    </Page>
  );
}

/**
 * Paid operations sees the shared details read-only, in every state: no
 * participant actions or instructions. Open issues point to the console,
 * where operations records an outcome.
 */
function OperationsPanel({ j }: { j: Job }) {
  const issue = j.status === 'issue_open';
  return (
    <Card style={{ gap: space.sm, borderWidth: 2, borderColor: color.line }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}><Icon name="shield" size={16} color={color.forest} /><T v="label" c={color.forest}>Paid operations · read-only</T></View>
      <T v="body">{issue ? `An issue is open (raised by the ${j.issueRaisedBy}). Record an outcome in the operations console.` : 'Participants manage arrangements and progress. Operations can review this job but not act for either side.'}</T>
      <Button title={issue ? 'Resolve in the operations console' : 'Open the operations console'} kind={issue ? 'primary' : 'secondary'} onPress={() => router.push('/ops')} />
    </Card>
  );
}

function Actions({ j, onChanged }: { j: Job; onChanged: () => void }) {
  const [panel, setPanel] = useState<Panel>(null);
  const [when, setWhen] = useState('');
  const [note, setNote] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const m = useMutation();
  const step = jobStep(j), me = j.viewerRole, company = me === 'company';
  // The latest operations outcome stays visible beside the next step until another issue is raised.
  const lastResolve = j.history.map(e => e.kind).lastIndexOf('resolve_issue'), lastRaise = j.history.map(e => e.kind).lastIndexOf('raise_issue');
  const decision = lastResolve > lastRaise && j.status !== 'issue_open' ? j.history[lastResolve] : null;
  const act = async (type: string, extra: Payload = {}) => {
    const r = await m.run(`/v1/jobs/${j.id}/actions`, 'POST', { expectedRevision: j.revision, type, ...extra }, { key: 'job', id: j.id, revision: j.revision }, type.replace(/_/g, ' '));
    if (r) { setPanel(null); setWhen(''); setNote(''); onChanged(); }
  };
  const open = (p: Panel) => { setPanel(p); setFieldError(null); m.clear(); };
  const eligible = j.companyEligible;
  const primary: React.ReactNode[] = [];
  if (!terminalJob(j.status) && eligible) {
    if (j.status === 'arrangements_proposed' && j.arrangement?.proposedBy !== me) primary.push(<Button key="c" title="Confirm arrangements" icon="check" onPress={() => act('confirm_arrangement')} busy={m.busy} />);
    if (['agreed', 'arrangements_proposed', 'scheduled'].includes(j.status)) primary.push(<Button key="p" title={j.status === 'agreed' ? 'Propose a time' : 'Suggest a different time'} kind={j.status === 'agreed' ? 'primary' : 'secondary'} onPress={() => open('propose')} />);
    if (j.status === 'scheduled' && company) primary.unshift(<Button key="s" title="Start work" icon="jobs" onPress={() => act('start')} busy={m.busy} />);
    if (j.status === 'in_progress' && company) primary.push(<Button key="r" title="Report work complete" icon="check" onPress={() => open('complete')} />);
    if (j.status === 'completion_reported' && !company) primary.push(<Button key="cc" title="Confirm the work is complete" icon="check" onPress={() => act('confirm_completion')} busy={m.busy} />);
  }
  if (j.status === 'cancellation_requested') {
    if (j.cancellationRequestedBy !== me) primary.push(<Button key="cx" title="Agree to cancel" kind="danger" onPress={() => act('confirm_cancellation')} busy={m.busy} />);
    else primary.push(<Button key="wx" title="Withdraw cancellation request" kind="secondary" onPress={() => act('withdraw_cancellation')} busy={m.busy} />);
  }
  const canCancel = !['completed', 'cancelled', 'cancellation_requested', 'issue_open'].includes(j.status);
  const canIssue = !['cancelled', 'issue_open', 'cancellation_requested'].includes(j.status);
  return (
    <Card style={{ gap: space.md, borderWidth: 2, borderColor: step.mine ? color.lime : color.line }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}><Icon name="sparkle" size={16} color={color.forest} /><T v="label" c={color.forest}>{step.mine ? 'Your next step' : 'Current status'}</T></View>
      <T v="bodyStrong">{step.label}</T>
      {!eligible && !terminalJob(j.status) ? <Notice tone="error" title="Work updates are paused" body="The company can’t take new steps right now. Cancellation and issue reporting stay available." /> : null}
      {decision ? (
        <View style={{ gap: 2, padding: space.md, borderRadius: radius.md, backgroundColor: color.infoSoft }} accessible accessibilityLabel={`Paid operations decision: ${decision.text}${decision.note ? ` ${decision.note}` : ''}`}>
          <T v="label" c={color.info}>{`Paid operations decision · ${dubaiDateTime(decision.at)}`}</T>
          <T v="body">{decision.text}</T>
          {decision.note ? <T v="caption">{`“${decision.note}”`}</T> : null}
          <T v="caption" c={color.muted}>The agreed scope and total below are unchanged.</T>
        </View>) : null}
      {j.status === 'issue_open' ? <T v="caption" c={color.muted}>{`Raised by ${j.issueRaisedBy === me ? 'you' : j.issueRaisedBy === 'company' ? j.companyName : 'the customer'}. Paid operations will review and record an outcome.`}</T> : null}
      {panel === null && j.status === 'arrangements_proposed' && j.arrangement && j.arrangement.proposedBy !== me ? (
        <View style={{ gap: 4, padding: space.md, borderRadius: radius.md, backgroundColor: color.limeSoft }} accessible accessibilityLabel={`Proposed: ${j.arrangement.window}. ${j.arrangement.note}`}>
          <T v="label" c={color.muted}>{`Proposed by ${j.arrangement.proposedBy === 'company' ? j.companyName : 'the customer'}`}</T>
          <T v="bodyStrong">{j.arrangement.window}</T>
          {j.arrangement.note ? <T v="body">{j.arrangement.note}</T> : null}
        </View>) : null}
      {panel === null ? primary : null}
      {panel === 'propose' ? <View style={{ gap: space.sm }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>{windowChoices().map(w => <Chip key={w.label} label={w.label} selected={when === w.value} onPress={() => setWhen(w.value)} />)}</View>
        <Field label="Date and time" value={when} onChangeText={v => { setWhen(v); setFieldError(null); }} error={fieldError} maxLength={240} placeholder="e.g. Saturday 9 Nov, 10am–1pm" hint="Times are Abu Dhabi time." />
        <Field label="Note (optional)" value={note} onChangeText={setNote} multiline maxLength={2000} hint="Access, parking, what to prepare." />
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <Button title="Cancel" kind="secondary" onPress={() => setPanel(null)} style={{ flex: 1 }} />
          <Button title="Send proposal" onPress={() => when.trim() ? act('propose_arrangement', { window: when.trim(), ...(note.trim() ? { note: note.trim() } : {}) }) : setFieldError('Add a date and time.')} busy={m.busy} style={{ flex: 1 }} />
        </View>
      </View> : null}
      {panel === 'complete' || panel === 'cancel' || panel === 'issue' ? <View style={{ gap: space.sm }}>
        <Field label={panel === 'complete' ? 'Completion note (optional)' : panel === 'cancel' ? 'Why do you want to cancel?' : 'What’s the issue?'} value={note} onChangeText={v => { setNote(v); setFieldError(null); }} error={fieldError} multiline maxLength={2000}
          hint={panel === 'cancel' ? 'The other party needs to agree before the job is cancelled.' : panel === 'issue' ? 'Paid operations reviews issues. The agreement stays unchanged.' : undefined} />
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <Button title="Back" kind="secondary" onPress={() => setPanel(null)} style={{ flex: 1 }} />
          <Button title={panel === 'complete' ? 'Report complete' : panel === 'cancel' ? 'Ask to cancel' : 'Report issue'} kind={panel === 'complete' ? 'primary' : 'danger'} busy={m.busy} style={{ flex: 1 }}
            onPress={() => panel !== 'complete' && !note.trim() ? setFieldError('Add a short explanation.') : act(panel === 'complete' ? 'report_completion' : panel === 'cancel' ? 'request_cancellation' : 'raise_issue', note.trim() ? { note: note.trim() } : {})} />
        </View>
      </View> : null}
      <OutcomeNotice error={m.error} what="Job update" refused={m.error?.code === 'REVISION_CONFLICT' ? 'This job changed — not updated' : 'Not updated'} conflictAction="Load latest" onConflict={() => { m.clear(); onChanged(); }} />
      {panel === null && (canCancel || canIssue) ? <View style={{ flexDirection: 'row', gap: space.lg, flexWrap: 'wrap' }}>
        {canCancel ? <Link label="Ask to cancel" onPress={() => open('cancel')} /> : null}
        {canIssue ? <Link label="Report an issue" onPress={() => open('issue')} /> : null}
      </View> : null}
    </Card>
  );
}
function Link({ label, onPress }: { label: string; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} hitSlop={8} style={{ minHeight: 44, justifyContent: 'center' }}><T v="label" c={color.muted} style={{ textDecorationLine: 'underline' }}>{label}</T></Pressable>;
}
