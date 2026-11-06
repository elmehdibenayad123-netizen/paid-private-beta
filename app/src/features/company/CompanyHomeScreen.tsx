import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Art, Button, Card, Notice, Page, Pill, SectionTitle, Skeleton, T } from '../../ui/components.tsx';
import { Icon, type IconName } from '../../ui/Icon.tsx';
import { color, radius, space, CONTENT_MAX } from '../../ui/theme.ts';
import { useResource, useSession } from '../../lib/session.tsx';
import { isJob, isRequestSummary, type Job, type RequestSummary } from '../../lib/types.ts';
import { ago } from '../../lib/format.ts';
import { companyAttention, type AttentionItem } from '../../domain/attention.ts';
import { groupPaymentQueues } from '../../domain/payment-queue.ts';
import { countBy, jobQueue, requestQueue } from '../../domain/queues.ts';
import { workQueueRows, type WorkQueueRow } from '../../domain/company-home.ts';
import { companyStatus } from '../../domain/status.ts';
import { CompanyGate } from './CompanyGate.tsx';
import { useCompany } from './useCompany.ts';

export const validRequests = (d: any) => Array.isArray(d?.requests) && d.requests.every(isRequestSummary);
export const validJobs = (d: any) => Array.isArray(d?.jobs) && d.jobs.every(isJob);

const QUEUE_ICON: Record<WorkQueueRow['key'], IconName> = { answer: 'inbox', quotes: 'send', arrange: 'clock', active: 'jobs', finished: 'check' };

export function CompanyHomeScreen() { return <CompanyGate><CompanyHome /></CompanyGate>; }

function CompanyHome() {
  const insets = useSafeAreaInsets();
  const { user } = useSession();
  const company = useCompany();
  const requests = useResource<{ requests: RequestSummary[] }>('/v1/requests', validRequests);
  const jobs = useResource<{ jobs: Job[] }>('/v1/jobs', validJobs);
  const c = company.data?.company;
  const status = c ? companyStatus[c.status] : null;
  const companyRequests = (requests.data?.requests || []).filter(r => r.viewerRole === 'company');
  const companyJobs = (jobs.data?.jobs || []).filter(j => j.viewerRole === 'company');
  // "Needs your attention" is current only when both reads succeeded. After a failed refresh the last
  // successful list may still be shown, labelled as previously loaded; an empty retained list is never
  // read as "all caught up".
  const fresh = !!requests.data && !requests.error && !!jobs.data && !jobs.error;
  const attention = fresh ? companyAttention(companyRequests, companyJobs) : null;
  const retained = !fresh && requests.data && jobs.data ? companyAttention(companyRequests, companyJobs) : null;
  const services = company.data?.services || [];
  const failed = requests.error || jobs.error || company.error;
  const [showAll, setShowAll] = useState(false);
  // Same rules as the filtered Inbox/Jobs lists, so each number matches the list it opens.
  // Numbers only from a fresh, successful load: after a failed reload a row shows a dash, not stale data as current.
  const reqCounts = requests.data && !requests.error ? countBy(companyRequests, requestQueue) : null;
  const jobCounts = jobs.data && !jobs.error ? countBy(companyJobs, jobQueue) : null;
  const queues = jobs.data && !jobs.error ? groupPaymentQueues(companyJobs) : null;
  const liveServices = company.data && !company.error ? services.filter(s => s.status === 'published').length : null;
  const payments = queues ? { toRequest: queues.to_request.jobs.length, awaiting: queues.awaiting_customer.jobs.length, blocked: queues.blocked.jobs.length } : null;
  const rows = workQueueRows(reqCounts, jobCounts);
  const attentionList = (items: AttentionItem[]) => (
    <View style={{ gap: space.sm }}>
      {(showAll ? items : items.slice(0, 5)).map(item => (
        <Card key={item.key} onPress={() => router.push(item.kind === 'job' ? `/job/${item.id}` : `/request/${item.id}`)} accessibilityLabel={`${item.action}: ${item.title}`}
          style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md }}>
          <View style={[styles.dot, { backgroundColor: item.urgent ? color.lime : color.line }]}>
            <Icon name={item.kind === 'job' ? 'jobs' : 'inbox'} size={18} color={color.forest} />
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <T v="label" c={color.forest}>{item.action}</T>
            <T v="bodyStrong">{item.title}</T>
            <T v="caption" c={color.muted}>{`${item.detail} · ${ago(item.at)}`}</T>
          </View>
          <Icon name="chevron" size={18} color={color.muted} />
        </Card>
      ))}
      {items.length > 5 ? <Button title={showAll ? 'Show fewer' : `Show all ${items.length}`} kind="ghost" onPress={() => setShowAll(v => !v)} /> : null}
    </View>
  );

  return (
    <Page padded={false}>
      <View style={[styles.header, { paddingTop: insets.top + space.lg }]}>
        <View style={styles.headerInner}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
            <View style={styles.avatar}><T v="title" c={color.forest}>{(c?.name || user?.companyName || '?').slice(0, 1).toUpperCase()}</T></View>
            <View style={{ flex: 1, gap: 4 }}>
              <T v="heading" c={color.onForest} numberOfLines={2} accessibilityRole="header">{c?.name || user?.companyName || 'Your company'}</T>
              {status ? <Pill label={status.label} tone={status.tone} /> : company.loading ? <Skeleton height={20} width={80} /> : null}
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel="Switch to customer view" onPress={() => router.navigate('/')} style={styles.switch}>
              <Icon name="swap" size={18} color={color.lime} /><T v="label" c={color.onForest}>Customer</T>
            </Pressable>
          </View>
        </View>
      </View>

      <View style={styles.body}>
        {c && c.status !== 'published' ? <Notice tone={c.status === 'suspended' ? 'error' : 'warn'} title={status!.label} body={status!.help} /> : null}
        {failed ? <Notice tone="error" title="Some work couldn’t be loaded" body={failed.message} action="Try again" onAction={() => { company.reload(); requests.reload(); jobs.reload(); }} /> : null}

        <SectionTitle title="Needs your attention" count={attention?.length} />
        {attention ? (
          attention.length ? attentionList(attention) : (
            <Card style={{ flexDirection: 'row', alignItems: 'center', gap: space.lg }}>
              <Art id="state-work" size={84} />
              <View style={{ flex: 1, gap: 4 }}>
                <T v="bodyStrong">You’re all caught up</T>
                <T v="caption" c={color.muted}>New requests, customer messages and job steps will appear here.</T>
              </View>
            </Card>
          )
        ) : retained?.length ? (
          <View style={{ gap: space.sm }}>
            <T v="caption" c={color.muted} accessibilityRole="header">Previously loaded · may be out of date</T>
            {attentionList(retained)}
          </View>
        ) : requests.loading || jobs.loading ? (
          <View style={{ gap: space.md }}>{[0, 1].map(i => <Skeleton key={i} height={76} style={{ borderRadius: radius.lg }} />)}</View>
        ) : (
          <Card style={{ gap: 4 }}>
            <T v="bodyStrong">Couldn’t refresh what needs your attention</T>
            <T v="caption" c={color.muted}>Current work isn’t shown until the lists load. Use Try again above.</T>
          </Card>
        )}

        {/* Compact rows: one line per queue with its live count and the list it opens; a dash until that data has loaded. */}
        <SectionTitle title="Work queues" />
        <Card style={styles.list}>
          {rows.map((row, i) => <QueueRowView key={row.key} row={row} icon={QUEUE_ICON[row.key]} loading={row.destination === 'Inbox' ? requests.loading : jobs.loading} first={i === 0} />)}
        </Card>

        <SectionTitle title="Payments" />
        <Card style={styles.list}>
          <QueueRowView first push icon="check" loading={jobs.loading} row={{ key: 'finished', label: 'Ready to request', destination: 'Payment queue', href: '/payments', count: payments ? payments.toRequest : null,
            help: payments ? `${payments.awaiting} awaiting customer${payments.blocked ? `, ${payments.blocked} blocked` : ''}` : 'Completed work, payment not requested' }} />
        </Card>
        <T v="caption" c={color.muted}>Test checkout · No money moves. Paid doesn’t report bank settlement.</T>

        <SectionTitle title="Your services" />
        <Card style={styles.list}>
          <QueueRowView first icon="services" loading={company.loading} row={{ key: 'finished', label: 'Live services', destination: 'Services', href: '/business/services', count: liveServices,
            help: liveServices !== null ? `${services.filter(s => s.status !== 'published').length} draft or paused` : 'Published, visible to customers' }} />
        </Card>
      </View>
    </Page>
  );
}

/**
 * One queue row: the label with its live count on one line (a dash when unavailable), then a short
 * meaning ending in the list it opens. The text column keeps the full width, so at 320px the rows
 * stay two lines tall instead of wrapping around a count column.
 */
function QueueRowView({ row, icon, loading, first, push }: { row: Omit<WorkQueueRow, 'destination'> & { destination: string }; icon: IconName; loading: boolean; first?: boolean; push?: boolean }) {
  const unavailable = row.count === null && !loading;
  const spoken = row.count !== null ? String(row.count) : loading ? 'loading' : 'unavailable';
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${row.label}: ${spoken}. ${row.help}. Opens ${row.destination}`}
      onPress={() => (push ? router.push(row.href) : router.navigate(row.href))}
      style={({ pressed }) => [styles.row, !first && styles.rowDivider, pressed && { backgroundColor: color.canvas }]}>
      <View style={styles.rowIcon}><Icon name={icon} size={18} color={color.forest} /></View>
      <View style={{ flex: 1, gap: 2 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <T v="label" style={{ flex: 1 }}>{row.label}</T>
          {row.count !== null ? <T v="heading" c={row.count ? color.forest : color.muted}>{String(row.count)}</T>
            : loading ? <Skeleton height={24} width={28} /> : <T v="heading" c={color.muted} accessibilityLabel="unavailable">–</T>}
        </View>
        <T v="caption" c={color.muted}>{row.help}<T v="caption" c={unavailable ? color.muted : color.forest}>{` · ${row.destination}`}</T></T>
      </View>
      <Icon name="chevron" size={18} color={color.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  header: { backgroundColor: color.header, paddingHorizontal: space.lg, paddingBottom: space.xl, borderBottomLeftRadius: radius.xl, borderBottomRightRadius: radius.xl },
  headerInner: { width: '100%', maxWidth: CONTENT_MAX - space.lg * 2, alignSelf: 'center' },
  avatar: { width: 52, height: 52, borderRadius: 26, backgroundColor: color.lime, alignItems: 'center', justifyContent: 'center' },
  switch: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, paddingHorizontal: 12, borderRadius: radius.pill, backgroundColor: 'rgba(255,255,255,0.12)' },
  body: { width: '100%', maxWidth: CONTENT_MAX, alignSelf: 'center', padding: space.lg, gap: space.lg },
  dot: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  list: { padding: 0, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 56, paddingVertical: 10, paddingHorizontal: space.md },
  rowDivider: { borderTopWidth: 1, borderTopColor: color.line },
  rowIcon: { width: 32, height: 32, borderRadius: 16, backgroundColor: color.canvas, alignItems: 'center', justifyContent: 'center' },
});
