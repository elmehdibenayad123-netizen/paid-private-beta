import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { router, Stack } from 'expo-router';
import { Button, Card, Chip, Divider, Field, Notice, Page, Pill, Skeleton, StateView, T } from '../../ui/components.tsx';
import { color, radius, space } from '../../ui/theme.ts';
import { ago, MODE_LABEL } from '../../lib/format.ts';
import { useMutation, useResource, useSession } from '../../lib/session.tsx';
import type { CompanyStatus, Expectation, Job, Payload, RequestSummary } from '../../lib/types.ts';
import { companyStatus } from '../../domain/status.ts';
import { OutcomeNotice } from '../shared/OutcomeNotice.tsx';

type OpsCompany = { id: string; name: string; description: string; status: CompanyStatus; revision: number; sample: boolean; provenance: string; eligible: boolean; categories: string[];
  members: { userId: string; displayName: string; role: string; active: boolean; revision: number }[] };
type OpsReport = { id: string; requestId: string; requestNumber: string; requestTitle: string; companyName: string | null; reporterSide: 'customer' | 'company'; messageId: string | null;
  message: { text: string; senderSide: string; senderLabel: string; createdAt: string } | null; messagingBlocked: boolean; reason: string; status: 'open' | 'resolved'; revision: number; resolution: string | null; createdAt: string };
type Queue = { companies: OpsCompany[]; requests: RequestSummary[]; issues: Job[]; reports: OpsReport[] };
type Tab = 'assign' | 'companies' | 'reports' | 'issues';
const valid = (d: any) => Array.isArray(d?.companies) && Array.isArray(d?.requests) && Array.isArray(d?.issues) && Array.isArray(d?.reports);

/** Paid operations console. Shown only to operations accounts; every action is re-authorised by the API. */
export function OpsScreen() {
  const { user } = useSession();
  const q = useResource<Queue>(user?.isOperations ? '/v1/ops' : null, valid);
  const [tab, setTab] = useState<Tab>('assign');
  if (!user?.isOperations) return <Page><Stack.Screen options={{ title: 'Operations' }} /><StateView art="state-work" title="Operations access needed" body="This console is for Paid operations accounts." /></Page>;
  const data = q.data;
  const unassigned = data?.requests.filter(r => r.status === 'submitted') ?? [];
  const openReports = data?.reports.filter(r => r.status === 'open') ?? [];
  const pendingCompanies = data?.companies.filter(c => c.status === 'pending') ?? [];
  return (
    <Page>
      <Stack.Screen options={{ title: 'Paid operations' }} />
      <View accessibilityRole="radiogroup" accessibilityLabel="Operations queue" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
        {([['assign', 'Assign', unassigned.length], ['companies', 'Companies', pendingCompanies.length], ['reports', 'Reports', openReports.length], ['issues', 'Issues', data?.issues.length ?? 0]] as const)
          .map(([value, label, n]) => <Chip key={value} label={n ? `${label} · ${n}` : label} selected={tab === value} onPress={() => setTab(value)} />)}
      </View>
      {q.error ? <Notice tone="error" title="Queue couldn’t be loaded" body={q.error.message} action="Try again" onAction={q.reload} /> : null}
      {!data ? (q.loading ? <Skeleton height={160} style={{ borderRadius: radius.lg }} /> : null)
        : tab === 'assign' ? <Assign requests={unassigned} companies={data.companies} reload={q.reload} />
        : tab === 'companies' ? <Companies companies={data.companies} reload={q.reload} />
        : tab === 'reports' ? <Reports reports={data.reports} reload={q.reload} />
        : <Issues issues={data.issues} reload={q.reload} />}
    </Page>
  );
}

/** One confirmable action with a required reason/note, used across the console. */
function Act({ title, label, kind = 'primary', path, body, expected, onDone, noteLabel = 'Reason (recorded)' }: { title: string; label: string; kind?: 'primary' | 'secondary' | 'danger'; path: string; body: Payload; expected: Expectation; onDone: () => void; noteLabel?: string }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const m = useMutation();
  const noteKey = 'reason' in body ? 'reason' : 'resolution' in body ? 'resolution' : 'note';
  if (!open) return <Button title={title} kind={kind} small onPress={() => { setOpen(true); m.clear(); }} />;
  return (
    <View style={{ gap: space.sm, alignSelf: 'stretch' }}>
      <Field label={noteLabel} value={note} onChangeText={v => { setNote(v); setErr(null); }} error={err} maxLength={2000} />
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <Button title="Back" kind="secondary" small onPress={() => setOpen(false)} style={{ flex: 1 }} />
        <Button title={label} kind={kind === 'secondary' ? 'primary' : kind} small busy={m.busy} style={{ flex: 1 }} onPress={async () => {
          if (!note.trim()) { setErr('Add a short note for the record.'); return; }
          const r = await m.run(path, 'POST', { ...body, [noteKey]: note.trim() }, expected, title);
          if (r) { setOpen(false); setNote(''); onDone(); }
        }} />
      </View>
      <OutcomeNotice error={m.error} what={title} refused={`${title} not saved`} conflictAction="Reload queue" onConflict={() => { m.clear(); onDone(); }} />
    </View>
  );
}

function Assign({ requests, companies, reload }: { requests: RequestSummary[]; companies: OpsCompany[]; reload: () => void }) {
  if (!requests.length) return <StateView art="state-work" title="No requests to assign" body="Requests sent with “Ask Paid” appear here until you assign a company." />;
  return <View style={{ gap: space.md }}>{requests.map(r => <AssignCard key={r.id} r={r} companies={companies} reload={reload} />)}</View>;
}
function AssignCard({ r, companies, reload }: { r: RequestSummary; companies: OpsCompany[]; reload: () => void }) {
  const [pick, setPick] = useState<string | null>(null);
  const m = useMutation();
  const eligible = companies.filter(c => c.eligible);
  const match = (c: OpsCompany) => c.categories.some(x => x.toLowerCase() === r.category.toLowerCase());
  const sorted = [...eligible].sort((a, b) => Number(match(b)) - Number(match(a)) || a.name.localeCompare(b.name));
  const chosen = sorted.find(c => c.id === pick);
  const assign = async () => {
    if (!chosen) return;
    const res = await m.run(`/v1/requests/${r.id}/route`, 'POST', { expectedRevision: r.revision, companyId: chosen.id }, { key: 'request', id: r.id, revision: r.revision }, `Assign ${r.number}`);
    if (res) reload();
  };
  return (
    <Card style={{ gap: space.md }}>
      <View style={{ gap: 2 }}>
        <T v="label" c={color.muted}>{`${r.number} · ${ago(r.createdAt)}`}</T>
        <T v="bodyStrong">{r.title}</T>
        <T v="caption">{`${r.category} · ${r.mode === 'remote' ? 'Remote' : `${MODE_LABEL[r.mode]} · ${r.area}`} · ${r.preferredWindow}`}</T>
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel="Read full request" onPress={() => router.push(`/request/${r.id}`)} hitSlop={8} style={{ minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' }}><T v="label" c={color.forest} style={{ textDecorationLine: 'underline' }}>Read full request</T></Pressable>
      <T v="label">Assign to an eligible company</T>
      <T v="caption" c={color.muted}>“Same category” means the company publishes a service in this category. It does not confirm area or mode coverage. Other eligible companies can still be chosen.</T>
      {sorted.length ? <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
        {/* Only the category is compared; area and mode coverage are not checked here, so they aren't claimed. */}
        {sorted.map(c => <Chip key={c.id} label={`${c.name}${match(c) ? ' · Same category' : ''}`} selected={pick === c.id} onPress={() => setPick(c.id)} />)}
      </View> : <Notice tone="warn" title="No eligible company" body="No company is currently published with an active member." />}
      {companies.length > eligible.length ? <T v="caption" c={color.muted}>{`${companies.length - eligible.length} pending or suspended companies are not listed.`}</T> : null}
      <Button title={chosen ? `Assign to ${chosen.name}` : 'Choose a company'} disabled={!chosen} busy={m.busy} onPress={assign} />
      <OutcomeNotice error={m.error} what="Assignment" refused="Not assigned" conflictAction="Reload queue" onConflict={() => { m.clear(); reload(); }} />
    </Card>
  );
}

function Companies({ companies, reload }: { companies: OpsCompany[]; reload: () => void }) {
  const order: CompanyStatus[] = ['pending', 'suspended', 'published'];
  const sorted = [...companies].sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status));
  return <View style={{ gap: space.md }}>{sorted.map(c => (
    <Card key={c.id} style={{ gap: space.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' }}>
        <T v="bodyStrong" style={{ flexShrink: 1 }}>{c.name}</T>
        <Pill label={companyStatus[c.status].label} tone={companyStatus[c.status].tone} />
        {c.sample ? <Pill label="Sample" tone="neutral" /> : null}
        {c.status === 'published' && !c.eligible ? <Pill label="No active member" tone="warn" /> : null}
      </View>
      <T v="caption" c={color.muted}>{c.description}</T>
      {c.categories.length ? <T v="caption">{`Publishes: ${c.categories.join(', ')}`}</T> : <T v="caption" c={color.muted}>No published services</T>}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
        {c.status === 'pending' ? <Act title="Approve" label="Approve company" path={`/v1/ops/companies/${c.id}/status`} body={{ expectedRevision: c.revision, status: 'published', reason: '' }} expected={{ key: 'company', id: c.id, revision: c.revision }} onDone={reload} /> : null}
        {c.status === 'published' ? <Act title="Suspend" label="Suspend company" kind="danger" path={`/v1/ops/companies/${c.id}/status`} body={{ expectedRevision: c.revision, status: 'suspended', reason: '' }} expected={{ key: 'company', id: c.id, revision: c.revision }} onDone={reload} /> : null}
        {c.status === 'suspended' ? <Act title="Reinstate" label="Reinstate company" path={`/v1/ops/companies/${c.id}/status`} body={{ expectedRevision: c.revision, status: 'published', reason: '' }} expected={{ key: 'company', id: c.id, revision: c.revision }} onDone={reload} /> : null}
      </View>
      {c.members.length ? <><Divider />{c.members.map(mb => (
        <View key={mb.userId} style={{ gap: space.sm }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
            <T v="body" style={{ flex: 1 }}>{`${mb.displayName} · ${mb.role}`}</T>
            <Pill label={mb.active ? 'Active' : 'Revoked'} tone={mb.active ? 'success' : 'neutral'} />
          </View>
          <Act title={mb.active ? `Revoke ${mb.displayName}` : `Restore ${mb.displayName}`} label={mb.active ? 'Revoke access' : 'Restore access'} kind={mb.active ? 'danger' : 'secondary'}
            path={`/v1/ops/memberships/${mb.userId}/status`} body={{ expectedRevision: mb.revision, active: !mb.active, reason: '' }} expected={{ key: 'membership', id: mb.userId, revision: mb.revision }} onDone={reload} />
        </View>))}</> : null}
    </Card>
  ))}</View>;
}

function Reports({ reports, reload }: { reports: OpsReport[]; reload: () => void }) {
  if (!reports.length) return <StateView art="state-work" title="No safety reports" body="Reports from customers or companies appear here with the message they refer to." />;
  const open = reports.filter(r => r.status === 'open'), done = reports.filter(r => r.status !== 'open');
  const card = (r: OpsReport) => (
    <Card key={r.id} style={{ gap: space.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' }}>
        <Pill label={r.status === 'open' ? 'Open' : 'Resolved'} tone={r.status === 'open' ? 'warn' : 'success'} />
        <T v="caption" c={color.muted}>{`Reported by the ${r.reporterSide} · ${ago(r.createdAt)}`}</T>
        {r.messagingBlocked ? <Pill label="Messaging paused" tone="neutral" /> : null}
      </View>
      <T v="bodyStrong">{`“${r.reason}”`}</T>
      <T v="caption">{`${r.requestNumber} · ${r.requestTitle}${r.companyName ? ` · ${r.companyName}` : ''}`}</T>
      {r.message ? <View style={{ padding: space.md, borderRadius: radius.md, backgroundColor: color.canvas, gap: 2 }} accessible accessibilityLabel={`Reported message from ${r.message.senderLabel}: ${r.message.text}`}>
        <T v="label" c={color.muted}>{`Reported message · ${r.message.senderLabel}`}</T>
        <T v="body">{r.message.text}</T>
      </View> : <T v="caption" c={color.muted}>About the request as a whole</T>}
      <Pressable accessibilityRole="button" accessibilityLabel="Read the conversation" onPress={() => router.push(`/request/${r.requestId}`)} hitSlop={8} style={{ minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' }}><T v="label" c={color.forest} style={{ textDecorationLine: 'underline' }}>Read the conversation</T></Pressable>
      {r.status === 'open' ? <Act title="Resolve report" label="Record resolution" path={`/v1/ops/reports/${r.id}/resolve`} body={{ expectedRevision: r.revision, resolution: '' }} expected={{ key: 'report', id: r.id, revision: r.revision }} onDone={reload} noteLabel="Resolution (recorded, not shown to participants)" />
        : <T v="caption">{`Resolution: ${r.resolution}`}</T>}
    </Card>
  );
  return <View style={{ gap: space.md }}>{open.map(card)}{done.length ? <T v="heading" c={color.muted}>Resolved</T> : null}{done.map(card)}</View>;
}

function Issues({ issues, reload }: { issues: Job[]; reload: () => void }) {
  if (!issues.length) return <StateView art="state-work" title="No open issues" body="Issues raised on jobs appear here for an outcome." />;
  return <View style={{ gap: space.md }}>{issues.map(j => <IssueCard key={j.id} j={j} reload={reload} />)}</View>;
}
function IssueCard({ j, reload }: { j: Job; reload: () => void }) {
  const [outcome, setOutcome] = useState<'resumed' | 'completed' | 'cancelled'>('resumed');
  const raised = [...j.history].reverse().find(e => e.kind === 'raise_issue');
  return (
    <Card style={{ gap: space.sm }}>
      <T v="label" c={color.muted}>{`${j.number} · ${j.companyName} · raised by the ${j.issueRaisedBy}`}</T>
      <T v="bodyStrong">{j.title}</T>
      {raised?.note ? <T v="body">{`“${raised.note}”`}</T> : null}
      <T v="caption" c={color.muted}>{`Before the issue: ${j.previousStatus?.replace(/_/g, ' ') ?? '—'}. The agreement stays unchanged.`}</T>
      <Pressable accessibilityRole="button" accessibilityLabel="Open the job" onPress={() => router.push(`/job/${j.id}`)} hitSlop={8} style={{ minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' }}><T v="label" c={color.forest} style={{ textDecorationLine: 'underline' }}>Open the job</T></Pressable>
      <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
        {(['resumed', 'completed', 'cancelled'] as const).map(o => <Chip key={o} label={o === 'resumed' ? 'Continue the job' : o === 'completed' ? 'Mark completed' : 'Cancel the job'} selected={outcome === o} onPress={() => setOutcome(o)} />)}
      </View>
      <Act key={outcome} title="Record outcome" label="Record outcome" kind={outcome === 'cancelled' ? 'danger' : 'primary'} path={`/v1/jobs/${j.id}/actions`} body={{ expectedRevision: j.revision, type: 'resolve_issue', outcome, note: '' }} expected={{ key: 'job', id: j.id, revision: j.revision }} onDone={reload} noteLabel="Outcome note (shared in the job history)" />
    </Card>
  );
}
