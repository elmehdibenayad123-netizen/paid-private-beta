import { View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Art, Button, Card, Chip, Notice, Page, Pill, Skeleton, StateView, T } from '../../ui/components.tsx';
import { Icon } from '../../ui/Icon.tsx';
import { artFor } from '../../ui/art.ts';
import { color, radius, space } from '../../ui/theme.ts';
import { aed, ago } from '../../lib/format.ts';
import { useResource, useSession } from '../../lib/session.tsx';
import { isJob, isRequestSummary, type Job, type RequestSummary, type Role } from '../../lib/types.ts';
import { jobStatus, requestStatus, terminalJob } from '../../domain/status.ts';
import { jobStep } from '../../domain/attention.ts';
import { paymentPanel } from '../../domain/payment.ts';
import { countBy, JOB_QUEUES, jobQueue, REQUEST_QUEUES, requestQueue } from '../../domain/queues.ts';

const validRequests = (d: any) => Array.isArray(d?.requests) && d.requests.every(isRequestSummary);
const validJobs = (d: any) => Array.isArray(d?.jobs) && d.jobs.every(isJob);

function SignedOut({ what }: { what: string }) {
  return <Page><StateView art="state-work" title={`Your ${what} live here`} body="Sign in to see what you’ve sent and what’s agreed." action="Sign in" onAction={() => router.push('/sign-in')} secondary="Browse services" onSecondary={() => router.navigate('/')} /></Page>;
}

/** Requests for one side of the account. Navigation picks the side; the server's viewerRole decides membership. */
/** Company queue filter carried in the URL (`?filter=`), so overview tiles open the matching list and Back keeps it. */
function useQueueFilter<K extends string>(keys: readonly K[]): [K | null, (k: K | null) => void] {
  const { filter } = useLocalSearchParams<{ filter?: string }>();
  const current = keys.find(k => k === filter) ?? null;
  return [current, k => router.setParams({ filter: k ?? '' })];
}

function QueueChips<K extends string>({ options, value, onChange, counts }: { options: { key: K; label: string }[]; value: K | null; onChange: (k: K | null) => void; counts: Partial<Record<K, number>> | null }) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel="Filter" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
      <Chip label="All" selected={value === null} onPress={() => onChange(null)} />
      {options.map(o => <Chip key={o.key} label={counts ? `${o.label} · ${counts[o.key] ?? 0}` : o.label} selected={value === o.key} onPress={() => onChange(o.key)} />)}
    </View>
  );
}

export function RequestsList({ side }: { side: Exclude<Role, 'operations'> }) {
  const { user } = useSession();
  const { data, error, loading, reload } = useResource<{ requests: RequestSummary[] }>(user ? '/v1/requests' : null, validRequests);
  const [filter, setFilter] = useQueueFilter(REQUEST_QUEUES.map(q => q.key));
  if (!user) return <SignedOut what="requests" />;
  const mine = (data?.requests || []).filter(r => r.viewerRole === side);
  const company = side === 'company';
  const list = company && filter ? mine.filter(r => requestQueue(r) === filter) : mine;
  return (
    <Page>
      <T v="title" accessibilityRole="header">{company ? 'Inbox' : 'Requests'}</T>
      {company ? <QueueChips options={REQUEST_QUEUES} value={filter} onChange={setFilter} counts={data && !error ? countBy(mine, requestQueue) : null} /> : null}
      {error ? <Notice tone="error" title="Couldn’t load requests" body={data ? 'Showing what we had before.' : error.message} action="Try again" onAction={reload} /> : null}
      {!data && loading ? [0, 1, 2].map(i => <Skeleton key={i} height={96} style={{ borderRadius: radius.lg }} />)
        : data && !list.length && mine.length && filter ? <StateView art="state-work" title="Nothing in this queue right now" body="Other requests are still in your inbox." action="Show all requests" onAction={() => setFilter(null)} />
        : data && !list.length ? (side === 'company'
          ? <StateView art="state-work" title="No requests yet" body="When customers request one of your published services, it arrives here." action="Manage services" onAction={() => router.navigate('/business/services')} />
          : <StateView art="state-search" title="No requests yet" body="Find a service and ask for a quote. Companies reply here." action="Find a service" onAction={() => router.navigate('/')} />)
        : list.map(r => {
          const s = requestStatus[r.status];
          const counterpart = side === 'company' ? 'Customer' : r.companyName || 'Paid is finding a company';
          return (
            <Card key={r.id} onPress={() => router.push(`/request/${r.id}`)} accessibilityLabel={`${r.title}. ${s.label}. ${counterpart}${r.awaitingReply ? '. New message' : ''}`}
              style={{ flexDirection: 'row', gap: space.md, alignItems: 'center', padding: space.md }}>
              <Art id={artFor(r.category)} size={56} rounded={14} />
              <View style={{ flex: 1, gap: 3 }}>
                <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                  <Pill label={s.label} tone={s.tone} />
                  {r.awaitingReply ? <Pill label="New message" tone="lime" /> : null}
                </View>
                <T v="bodyStrong" numberOfLines={2}>{r.title}</T>
                <T v="caption" c={color.muted} numberOfLines={1}>{`${counterpart} · ${r.number} · ${ago(r.updatedAt)}`}</T>
                {r.latestOffer && r.status === 'offer_available' ? <T v="label" c={r.latestOffer.expired ? color.warn : color.forest}>{`${aed(r.latestOffer.priceCents)} · ${r.latestOffer.expired ? 'offer expired' : `offer v${r.latestOffer.version}`}`}</T> : null}
              </View>
              <Icon name="chevron" size={18} color={color.muted} />
            </Card>
          );
        })}
    </Page>
  );
}

export function JobsList({ side }: { side: Exclude<Role, 'operations'> }) {
  const { user } = useSession();
  const { data, error, loading, reload } = useResource<{ jobs: Job[] }>(user ? '/v1/jobs' : null, validJobs);
  const [filter, setFilter] = useQueueFilter(JOB_QUEUES.map(q => q.key));
  if (!user) return <SignedOut what="jobs" />;
  const mine = (data?.jobs || []).filter(j => j.viewerRole === side);
  const company = side === 'company';
  const list = company && filter ? mine.filter(j => jobQueue(j) === filter) : mine;
  const active = list.filter(j => !terminalJob(j.status)), done = list.filter(j => terminalJob(j.status));
  const render = (j: Job) => {
    const s = jobStatus[j.status], step = jobStep(j);
    return (
      <Card key={j.id} onPress={() => router.push(`/job/${j.id}`)} accessibilityLabel={`${j.title}. ${s.label}. ${step.label}`} style={{ gap: 6, padding: space.md }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <Pill label={s.label} tone={s.tone} /><View style={{ flex: 1 }} /><T v="label">{aed(j.offer.priceCents)}</T>
        </View>
        <T v="bodyStrong" numberOfLines={2}>{j.title}</T>
        <T v="caption" c={color.muted} numberOfLines={1}>{`${side === 'company' ? 'Customer' : j.companyName} · ${j.number}`}</T>
        {step.mine ? <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}><Icon name="sparkle" size={16} color={color.forest} /><T v="label" c={color.forest}>{step.label}</T></View>
          : j.arrangement?.confirmedAt && j.status === 'scheduled' ? <T v="caption" c={color.ink}>{`Agreed time: ${j.arrangement.window}`}</T> : null}
        {j.status === 'completed' ? <T v="caption" c={color.muted}>{`Payment: ${paymentPanel(j.payment, j.viewerRole, j.status).pill.label}`}</T> : null}
      </Card>
    );
  };
  return (
    <Page>
      <T v="title" accessibilityRole="header">Jobs</T>
      {company ? <QueueChips options={JOB_QUEUES} value={filter} onChange={setFilter} counts={data && !error ? countBy(mine, jobQueue) : null} /> : null}
      {company ? <Button title="Payment queue" icon="check" kind="secondary" onPress={() => router.push('/payments')} /> : null}
      {error ? <Notice tone="error" title="Couldn’t load jobs" body={data ? 'Showing what we had before.' : error.message} action="Try again" onAction={reload} /> : null}
      {!data && loading ? [0, 1].map(i => <Skeleton key={i} height={110} style={{ borderRadius: radius.lg }} />)
        : data && !list.length && mine.length && filter ? <StateView art="state-work" title="Nothing in this queue right now" body="Your other jobs are still here." action="Show all jobs" onAction={() => setFilter(null)} />
        : data && !list.length ? <StateView art="state-work" title="No jobs yet" body={side === 'company' ? 'A job starts when a customer accepts one of your offers.' : 'A job starts when you accept a company’s offer.'} />
        : <>
          {active.length ? <View style={{ gap: space.md }}><T v="heading">Active</T>{active.map(render)}</View> : null}
          {done.length ? <View style={{ gap: space.md }}><T v="heading" c={color.muted}>Finished</T>{done.map(render)}</View> : null}
        </>}
    </Page>
  );
}
