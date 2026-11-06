import { useCallback, useState } from 'react';
import { Pressable, View } from 'react-native';
import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Button, Card, Divider, Field, Notice, Page, Pill, Segmented, Skeleton, StateView, T } from '../../ui/components.tsx';
import { Icon } from '../../ui/Icon.tsx';
import { color, radius, space } from '../../ui/theme.ts';
import { aed, ago, dubaiDateTime, MODE_LABEL } from '../../lib/format.ts';
import { useMutation, useResource } from '../../lib/session.tsx';
import { isMessage, isRequestDetail, type Message, type OfferEntry, type RequestDetail } from '../../lib/types.ts';
import { requestStatus } from '../../domain/status.ts';
import { journeyStages } from '../../domain/journey.ts';
import { JourneyProgress, SummaryCard } from '../shared/Journey.tsx';
import { History } from './History.tsx';
import { whoCanRead } from '../../domain/privacy.ts';
import { OutcomeNotice } from '../shared/OutcomeNotice.tsx';

export const validRequest = (d: any) => isRequestDetail(d?.request);
const validMessages = (d: any) => Array.isArray(d?.messages) && d.messages.every(isMessage) && typeof d?.blocked === 'boolean';
type Thread = { messages: Message[]; blocked: boolean; blockedByMe: boolean };

/** Reload while the screen is focused so the counterpart's replies appear without leaving. */
export function usePolling(fn: () => void, ms = 8000) {
  useFocusEffect(useCallback(() => { const t = setInterval(fn, ms); return () => clearInterval(t); }, [fn, ms]));
}

type Tab = 'messages' | 'details' | 'history';
const asTab = (v: string | undefined): Tab | null => (v === 'messages' || v === 'details' || v === 'history' ? v : null);

export function RequestDetailScreen() {
  const { id, sent, tab: initialTab } = useLocalSearchParams<{ id: string; sent?: string; tab?: string }>();
  // Messages first: the conversation is the main place both sides work together. Links may open another section.
  // The URL decides the section; a tap overrides it only for the URL it was made under. When a reused
  // (already mounted) route receives a new `tab` param, the old choice no longer applies and the link wins.
  // Sections stay mounted, so switching never clears a message or report draft.
  const [picked, setPicked] = useState<{ tab: Tab; under: string | undefined } | null>(null);
  const tab: Tab = picked && picked.under === initialTab ? picked.tab : asTab(initialTab) ?? 'messages';
  const setTab = (next: Tab) => setPicked({ tab: next, under: initialTab });
  const req = useResource<{ request: RequestDetail }>(`/v1/requests/${encodeURIComponent(id)}`, validRequest);
  const thread = useResource<Thread>(`/v1/requests/${encodeURIComponent(id)}/messages`, validMessages);
  const { reload: reloadReq } = req, { reload: reloadThread } = thread;
  usePolling(useCallback(() => { reloadReq(); reloadThread(); }, [reloadReq, reloadThread]));
  const r = req.data?.request;
  if (!r) {
    return <Page><Stack.Screen options={{ title: 'Request' }} />
      {req.loading ? <View style={{ gap: space.md }}><Skeleton height={120} style={{ borderRadius: radius.lg }} /><Skeleton height={80} /><Skeleton height={160} /></View>
        : req.error?.status === 404 ? <StateView art="state-search" title="This request isn’t available" body="It may belong to another account, or your access changed." action="Go to Home" onAction={() => router.navigate('/')} />
        : <StateView art="state-work" title="Couldn’t load this request" body={req.error?.message} action="Try again" onAction={reloadReq} />}
    </Page>;
  }
  const s = requestStatus[r.status], company = r.viewerRole === 'company';
  const where = r.mode === 'remote' ? 'Remote' : `${MODE_LABEL[r.mode]} · ${r.area}`;
  const messageCount = thread.data?.messages.length ?? r.messageCount;
  const counterpart = r.companyName || (r.status === 'submitted' ? 'Paid is finding a company' : 'No company was assigned');
  const stages = journeyStages({ requestStatus: r.status, hadOffer: r.offers.length > 0,
    job: r.job ? { status: r.job.status, previousStatus: r.job.previousStatus, arrangementConfirmed: !!r.job.arrangement?.confirmedAt, paymentState: r.job.payment.state } : null });
  return (
    <Page>
      <Stack.Screen options={{ title: r.number }} />
      {sent ? <Notice tone="success" title="Request sent" body={`${r.companyName || 'Paid'} has your request. Replies appear here.`} live /> : null}
      {req.error ? <Notice tone="warn" title="Showing saved details" body="The latest version couldn’t be loaded." action="Try again" onAction={reloadReq} /> : null}
      <View style={{ gap: space.sm }}>
        <Pill label={s.label} tone={s.tone} />
        <T v="title" accessibilityRole="header">{r.title}</T>
        <T v="caption" c={color.muted}>{company ? `From a customer · ${r.number} · sent ${ago(r.createdAt)}` : `${counterpart} · ${r.number}`}</T>
      </View>
      {/* The one current action leads; the facts and progress follow as reference. */}
      <NextStep r={r} onChanged={reloadReq} companyReplied={!!thread.data?.messages.some(msg => msg.senderSide === 'company')} />
      <SummaryCard facts={[
        company ? { icon: 'account', label: 'From', value: 'A customer (private request)' } : { icon: 'store', label: 'Company', value: counterpart },
        { icon: 'services', label: 'Service', value: r.serviceTitle || `${r.category} · Ask Paid request` },
        { icon: r.mode === 'remote' ? 'globe' : 'pin', label: 'Where', value: where },
        { icon: 'requests', label: r.status === 'accepted' ? 'Agreed total' : 'Latest quote', value: latestAmount(r), strong: true },
      ]}>
        <JourneyProgress stages={stages} />
      </SummaryCard>
      <Segmented label="Request sections" value={tab} onChange={setTab} options={[
        { value: 'messages', label: r.awaitingReply ? 'Messages · new' : messageCount ? `Messages · ${messageCount}` : 'Messages' },
        { value: 'details', label: 'Details' },
        { value: 'history', label: 'History' },
      ]} />
      {/* Hidden sections stay mounted so a half-written message or report survives switching. */}
      <View style={{ display: tab === 'messages' ? 'flex' : 'none' }}>
        <Conversation r={r} thread={thread.data} error={thread.error?.message} reload={reloadThread} />
      </View>
      <View style={{ display: tab === 'details' ? 'flex' : 'none', gap: space.lg }}>
        <Card style={{ gap: space.md }}>
          <T v="heading" accessibilityRole="header">{company ? 'What the customer asked for' : 'Your request'}</T>
          <T v="body">{r.details}</T>
          <Divider />
          <View style={{ flexDirection: 'row', gap: space.lg, flexWrap: 'wrap' }}>
            <Meta icon={r.mode === 'remote' ? 'globe' : 'pin'} label={where} />
            <Meta icon="clock" label={`Preferred: ${r.preferredWindow}`} />
          </View>
          <T v="caption" c={color.muted}>{origin(r)}</T>
        </Card>
        {r.offers.length ? <Card style={{ gap: space.sm }}>
          <T v="heading" accessibilityRole="header">{`Quote versions from ${r.companyName || 'the company'}`}</T>
          <T v="caption" c={color.muted}>One company handles this request. Each new version replaces the one before; only the current, unexpired version can be accepted.</T>
          {[...r.offers].sort((a, b) => b.offer.version - a.offer.version).map(o => <View key={o.offer.id} style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 32 }}>
            <T v="bodyStrong" style={{ flex: 1 }}>{`Version ${o.offer.version} · ${aed(o.offer.priceCents)}`}</T>
            <Pill label={offerLabel(o)} tone={o.state === 'accepted' ? 'success' : o.state === 'current' && !o.expired ? 'lime' : 'neutral'} />
          </View>)}
        </Card> : null}
        {r.jobId ? <Button title="Open the agreed job" icon="jobs" kind="secondary" onPress={() => router.push(`/job/${r.jobId}`)} /> : null}
      </View>
      <View style={{ display: tab === 'history' ? 'flex' : 'none' }}>
        <History events={r.history} viewerRole={r.viewerRole} />
      </View>
    </Page>
  );
}

/** How the request reached its company, from actual assignment state: Ask Paid routing is claimed only once it happened. */
function origin(r: RequestDetail): string {
  if (r.serviceTitle) return `Requested service: ${r.serviceTitle}`;
  if (!r.companyId || r.status === 'submitted') return 'Sent through Ask Paid. No company is assigned yet.';
  return `Sent through Ask Paid. Paid operations assigned ${r.companyName || 'a company'}.`;
}

function offerLabel(o: OfferEntry) {
  return o.state === 'replaced' ? 'Replaced' : o.state === 'accepted' ? 'Accepted' : o.expired ? 'Expired' : o.state === 'closed' ? 'Closed' : 'Current';
}

/** The amount that matters now: the accepted total, else the current quote and its validity. */
function latestAmount(r: RequestDetail): string {
  const accepted = r.offers.find(o => o.state === 'accepted');
  if (accepted) return `${aed(accepted.offer.priceCents)} · version ${accepted.offer.version} accepted`;
  const current = r.offers.find(o => o.state === 'current');
  if (current) return `${aed(current.offer.priceCents)} · version ${current.offer.version}${current.expired ? ' · expired' : ` · valid until ${dubaiDateTime(current.offer.validUntil)}`}`;
  return 'No quote yet · price by quote';
}

function Meta({ icon, label }: { icon: 'pin' | 'clock' | 'globe'; label: string }) {
  return <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 }}><Icon name={icon} size={16} color={color.muted} /><T v="caption" style={{ flexShrink: 1 }}>{label}</T></View>;
}

function NextStep({ r, onChanged, companyReplied }: { r: RequestDetail; onChanged: () => void; companyReplied: boolean }) {
  const [closing, setClosing] = useState(false);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);
  const m = useMutation();
  const company = r.viewerRole === 'company', current = r.offers.find(o => o.state === 'current');
  const close = async () => {
    if (company && !reason.trim()) { setReasonError('Tell the customer briefly why.'); return; }
    const res = await m.run(`/v1/requests/${r.id}/${company ? 'decline' : 'withdraw'}`, 'POST', { expectedRevision: r.revision, reason: reason.trim() }, { key: 'request', id: r.id, revision: r.revision }, company ? 'Decline request' : 'Withdraw request');
    if (res) { setClosing(false); onChanged(); }
  };
  let body: React.ReactNode = null;
  if (r.viewerRole === 'operations') {
    return (
      <Card style={{ gap: space.sm, borderWidth: 2, borderColor: color.line }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}><Icon name="shield" size={16} color={color.forest} /><T v="label" c={color.forest}>Paid operations · read-only</T></View>
        <T v="body">{r.status === 'submitted' ? 'No company is assigned yet.' : `Assigned to ${r.companyName}.`}</T>
        <Button title={r.status === 'submitted' ? 'Assign in the operations console' : 'Open the operations console'} kind={r.status === 'submitted' ? 'primary' : 'secondary'} onPress={() => router.push('/ops')} />
      </Card>
    );
  }
  if (r.status === 'accepted' && r.jobId) {
    body = <><T v="bodyStrong">The offer was accepted — this is now a job.</T><T v="caption" c={color.muted}>Arrange the time and track progress in the job.</T>
      <Button title="Open job" icon="jobs" onPress={() => router.push(`/job/${r.jobId}`)} /></>;
  } else if (r.status === 'declined' || r.status === 'withdrawn') {
    body = <T v="body">{r.status === 'declined' ? 'The company declined this request. Its history stays here.' : 'This request was withdrawn. Its history stays here.'}</T>;
  } else if (company) {
    if (!r.companyEligible) body = <Notice tone="error" title="New offers are paused" body="Your company can’t send offers right now. You can still read this request." />;
    else if (current && !current.expired) body = <><T v="bodyStrong">{`Offer v${current.offer.version} sent · ${aed(current.offer.priceCents)}`}</T><T v="caption" c={color.muted}>{`Waiting for the customer. Valid until ${dubaiDateTime(current.offer.validUntil)} (Abu Dhabi).`}</T>
      <Button title="Replace offer" kind="secondary" onPress={() => router.push(`/request/${r.id}/quote`)} /></>;
    else body = <><T v="bodyStrong">{current?.expired ? 'Your offer expired' : 'Send the customer a quote'}</T><T v="caption" c={color.muted}>Ask questions in messages first if you need to.</T>
      <Button title={current?.expired ? 'Send a new offer' : 'Prepare a quote'} icon="requests" onPress={() => router.push(`/request/${r.id}/quote`)} /></>;
  } else if (r.status === 'offer_available' && current) {
    body = current.expired
      ? <><T v="bodyStrong">The offer expired</T><T v="caption" c={color.muted}>Message the company to ask for a new one. Nothing was agreed.</T></>
      : <><T v="bodyStrong">{`${r.companyName} sent an offer: ${aed(current.offer.priceCents)}`}</T><T v="caption" c={color.muted}>{`Version ${current.offer.version} · valid until ${dubaiDateTime(current.offer.validUntil)}`}</T>
        <Button title="Review offer" onPress={() => router.push(`/request/${r.id}/offer`)} /></>;
  } else if (r.status === 'submitted') {
    body = <><T v="bodyStrong">Paid is finding a suitable company</T><T v="caption" c={color.muted}>Once a company is assigned, its messages and any quote appear here.</T></>;
  } else if (companyReplied) {
    body = <><T v="bodyStrong">Waiting for a quote</T><T v="caption" c={color.muted}>{`${r.companyName} has replied in messages below. You can answer there; any quote will appear here.`}</T></>;
  } else {
    body = <><T v="bodyStrong">{`Waiting for ${r.companyName} to reply`}</T><T v="caption" c={color.muted}>You’ll see their messages and any quote here.</T></>;
  }
  const canClose = ['with_company', 'offer_available'].includes(r.status) && (company ? r.companyEligible : true) || (!company && r.status === 'submitted');
  return (
    <Card style={{ gap: space.md, borderWidth: 2, borderColor: color.lime }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}><Icon name="sparkle" size={16} color={color.forest} /><T v="label" c={color.forest}>Next step</T></View>
      {body}
      {canClose && !closing ? <Pressable accessibilityRole="button" accessibilityLabel={company ? 'Decline this request' : 'Withdraw this request'} onPress={() => setClosing(true)} hitSlop={8} style={{ alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' }}>
        <T v="label" c={color.muted} style={{ textDecorationLine: 'underline' }}>{company ? 'Decline this request' : 'Withdraw this request'}</T></Pressable> : null}
      {closing ? <View style={{ gap: space.sm }}>
        <Field label={company ? 'Reason (shared with the customer)' : 'Reason (optional)'} value={reason} onChangeText={v => { setReason(v); setReasonError(null); }} error={reasonError} maxLength={2000} />
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <Button title="Keep it open" kind="secondary" onPress={() => setClosing(false)} style={{ flex: 1 }} />
          <Button title={company ? 'Decline' : 'Withdraw'} kind="danger" onPress={close} busy={m.busy} style={{ flex: 1 }} />
        </View>
        <OutcomeNotice error={m.error} what={company ? 'Decline' : 'Withdrawal'} refused="Not changed" conflictAction="Load latest" onConflict={() => { m.clear(); onChanged(); }} />
      </View> : null}
    </Card>
  );
}

function Conversation({ r, thread, error, reload }: { r: RequestDetail; thread: Thread | null; error?: string; reload: () => void }) {
  const [text, setText] = useState('');
  const m = useMutation();
  const closed = r.status === 'declined' || r.status === 'withdrawn';
  const companyPaused = r.viewerRole === 'company' && !r.companyEligible;
  const send = async () => {
    if (!text.trim()) return;
    const res = await m.run(`/v1/requests/${r.id}/messages`, 'POST', { text: text.trim() }, { key: 'message' }, 'Message');
    if (res) { setText(''); reload(); }
  };
  const ops = r.viewerRole === 'operations';
  const [reporting, setReporting] = useState<{ messageId: string | null } | null>(null);
  return (
    <Card style={{ gap: space.md }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
        <Icon name="chat" color={color.forest} /><T v="heading" accessibilityRole="header" style={{ flex: 1 }}>Messages</T>
        <T v="caption" c={color.muted} style={{ flexShrink: 1 }}>{ops ? 'Read-only review for Paid operations' : 'Not public'}</T>
      </View>
      {!ops ? <T v="caption" c={color.muted}>{whoCanRead(r)}</T> : null}
      {error && !thread ? <Notice tone="error" title="Messages couldn’t be loaded" body={error} action="Try again" onAction={reload} /> : null}
      {!thread && !error ? <Skeleton height={60} /> : null}
      {thread && !thread.messages.length ? <T v="caption" c={color.muted}>No messages yet. Ask a question or share a detail.</T> : null}
      {thread?.messages.map(msg => (
        <View key={msg.id} style={{ alignSelf: msg.isOwn ? 'flex-end' : 'flex-start', maxWidth: '86%', gap: 2 }} accessible accessibilityLabel={`${msg.isOwn ? 'You' : msg.senderLabel}: ${msg.text}`}>
          <View style={{ backgroundColor: msg.isOwn ? color.forest : color.canvas, borderRadius: 16, borderBottomRightRadius: msg.isOwn ? 4 : 16, borderBottomLeftRadius: msg.isOwn ? 16 : 4, paddingHorizontal: 14, paddingVertical: 10 }}>
            <T v="body" c={msg.isOwn ? color.onForest : color.ink}>{msg.text}</T>
          </View>
          <View style={{ flexDirection: 'row', gap: space.sm, justifyContent: msg.isOwn ? 'flex-end' : 'flex-start' }}>
            <T v="tiny" c={color.muted}>{`${msg.isOwn ? 'You' : msg.senderLabel} · ${ago(msg.createdAt)}`}</T>
            {!msg.isOwn && !ops ? <Pressable accessibilityRole="button" accessibilityLabel={`Report message from ${msg.senderLabel}`} hitSlop={8} onPress={() => setReporting({ messageId: msg.id })}>
              <T v="tiny" c={color.muted} style={{ textDecorationLine: 'underline' }}>Report</T></Pressable> : null}
          </View>
        </View>
      ))}
      {!ops ? <Safety r={r} thread={thread} reporting={reporting} setReporting={setReporting} reload={reload} /> : null}
      {ops ? null : closed ? <T v="caption" c={color.muted}>This request is closed, so new messages are off.</T>
        : thread?.blocked ? <Notice tone="warn" title="Messaging is paused" body={thread.blockedByMe ? 'You paused messages on this request.' : 'Messages are paused on this request.'} />
        : companyPaused ? <Notice tone="error" title="Messaging is paused for your company" body="You can still read this conversation." />
        : <View style={{ gap: space.sm }}>
          <Field label="Write a message" value={text} onChangeText={setText} maxLength={2000} multiline placeholder="Ask a question or share a detail" />
          <Button title="Send message" icon="send" kind="secondary" onPress={send} busy={m.busy} disabled={!text.trim()} />
          <OutcomeNotice error={m.error} what="Message" refused="Message not sent" />
          <T v="tiny" c={color.muted}>Saved messages appear here. Phone alerts aren’t available yet.</T>
        </View>}
    </Card>
  );
}

/**
 * Participant safety controls: report a message or the request to Paid
 * operations, and pause/resume messaging. Pausing never removes history, the
 * agreement or the ability to report.
 */
function Safety({ r, thread, reporting, setReporting, reload }: { r: RequestDetail; thread: Thread | null; reporting: { messageId: string | null } | null; setReporting: (v: { messageId: string | null } | null) => void; reload: () => void }) {
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const report = useMutation(), block = useMutation();
  const quoted = reporting?.messageId ? thread?.messages.find(x => x.id === reporting.messageId) : null;
  const submit = async () => {
    if (!reason.trim()) { setErr('Tell Paid briefly what happened.'); return; }
    const res = await report.run(`/v1/requests/${r.id}/reports`, 'POST', { messageId: reporting?.messageId ?? null, reason: reason.trim() }, { key: 'report' }, 'Safety report');
    if (res) { setSent(true); setReporting(null); setReason(''); }
  };
  const toggle = async () => {
    if (!thread) return;
    const res = await block.run(`/v1/requests/${r.id}/block`, 'POST', { blocked: !thread.blockedByMe }, { key: 'blocked' }, thread.blockedByMe ? 'Resume messages' : 'Pause messages');
    if (res) reload();
  };
  if (reporting) {
    return (
      <View style={{ gap: space.sm, padding: space.md, borderRadius: radius.md, backgroundColor: color.warnSoft }}>
        <T v="label">{quoted ? 'Report this message to Paid' : 'Report a problem with this request'}</T>
        {quoted ? <T v="caption">{`“${quoted.text}” — ${quoted.senderLabel}`}</T> : null}
        <Field label="What happened?" value={reason} onChangeText={v => { setReason(v); setErr(null); }} error={err} multiline maxLength={2000} hint="Only Paid operations sees your report. The other party isn’t told who reported." />
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <Button title="Cancel" kind="secondary" small onPress={() => { setReporting(null); report.clear(); }} style={{ flex: 1 }} />
          <Button title="Send report" kind="danger" small busy={report.busy} onPress={submit} style={{ flex: 1 }} />
        </View>
        <OutcomeNotice error={report.error} what="Report" refused="Report not sent" />
      </View>
    );
  }
  return (
    <View style={{ gap: space.sm }}>
      {sent ? <Notice tone="success" title="Report sent to Paid operations" body="Thanks. Paid reviews reports privately." live /> : null}
      <View style={{ flexDirection: 'row', gap: space.lg, flexWrap: 'wrap' }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Report a problem" hitSlop={8} onPress={() => { setSent(false); setReporting({ messageId: null }); }} style={{ minHeight: 44, justifyContent: 'center' }}>
          <T v="label" c={color.muted} style={{ textDecorationLine: 'underline' }}>Report a problem</T></Pressable>
        {thread ? <Pressable accessibilityRole="button" accessibilityLabel={thread.blockedByMe ? 'Resume messages' : 'Pause messages'} hitSlop={8} onPress={toggle} disabled={block.busy} style={{ minHeight: 44, justifyContent: 'center' }}>
          <T v="label" c={color.muted} style={{ textDecorationLine: 'underline' }}>{thread.blockedByMe ? 'Resume messages' : 'Pause messages'}</T></Pressable> : null}
      </View>
      <OutcomeNotice error={block.error} what="Messaging change" refused="Not changed" />
    </View>
  );
}
