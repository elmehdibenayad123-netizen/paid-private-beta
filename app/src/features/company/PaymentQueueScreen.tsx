import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { router, Stack } from 'expo-router';
import { Card, Chip, Notice, Page, Pill, Skeleton, StateView, T } from '../../ui/components.tsx';
import { Icon } from '../../ui/Icon.tsx';
import { color, radius, space } from '../../ui/theme.ts';
import { useResource } from '../../lib/session.tsx';
import { aed, ago } from '../../lib/format.ts';
import type { Job } from '../../lib/types.ts';
import { PAYMENT_QUEUES, groupPaymentQueues, queueAmount, type PaymentQueueKey, type QueueAmount } from '../../domain/payment-queue.ts';
import { TEST_MARK } from '../../domain/payment.ts';
import { CompanyGate } from './CompanyGate.tsx';
import { validJobs } from './CompanyHomeScreen.tsx';

const TONE: Record<PaymentQueueKey, 'lime' | 'info' | 'success' | 'warn'> = {
  to_request: 'lime', awaiting_customer: 'info', pending_confirmation: 'info', confirmed: 'success', blocked: 'warn',
};
// What each queue's total means, in words: never "income" or "bank balance".
const TOTAL_LABEL: Partial<Record<PaymentQueueKey, string>> = {
  to_request: 'ready to request',
  awaiting_customer: 'requested, not yet paid',
  pending_confirmation: 'authorised, not yet confirmed',
  confirmed: 'confirmed by the test provider',
};
const BASIS: Record<QueueAmount['basis'], string> = { confirmed: 'Confirmed', requested: 'Requested', agreed: 'Agreed total' };

export function PaymentQueueScreen() { return <CompanyGate><PaymentQueue /></CompanyGate>; }

/**
 * Company payments grouped by the server's payment state. Only queues with jobs are
 * shown. Counts and totals come only from a fresh, successful load; after a failed
 * reload the last rows stay visible but no number is presented as current.
 */
function PaymentQueue() {
  const jobs = useResource<{ jobs: Job[] }>('/v1/jobs', validJobs);
  const [picked, setPicked] = useState<PaymentQueueKey | null>(null);
  const queues = useMemo(() => groupPaymentQueues(jobs.data?.jobs ?? []), [jobs.data]);
  const fresh = !!jobs.data && !jobs.error;
  const nonEmpty = PAYMENT_QUEUES.filter(q => queues[q.key].jobs.length > 0);
  // A filter whose queue has emptied falls back to all.
  const filter = picked && nonEmpty.some(q => q.key === picked) ? picked : null;
  const visible = nonEmpty.filter(q => !filter || q.key === filter);

  return (
    <Page>
      <Stack.Screen options={{ title: 'Payments' }} />
      <View style={{ gap: 4 }}>
        <T v="title" accessibilityRole="header">Payments</T>
        <Pill label={TEST_MARK} tone="neutral" />
        <T v="caption" c={color.muted}>“Confirmed” means the test provider confirmed it. Paid doesn’t report bank settlement.</T>
      </View>

      {jobs.error ? <Notice tone="error" title="Payments couldn’t be loaded" body={jobs.data ? 'Showing the last jobs we had. Counts and totals are hidden until a fresh load succeeds.' : jobs.error.message} action="Try again" onAction={jobs.reload} /> : null}

      {!jobs.data && jobs.loading ? (
        <View style={{ gap: space.md }}>{[0, 1, 2].map(i => <Skeleton key={i} height={84} style={{ borderRadius: radius.lg }} />)}</View>
      ) : jobs.data && !nonEmpty.length ? (
        fresh ? <StateView art="state-work" title="No payments to track yet" body="When a customer confirms a job is complete, it appears here so you can request the agreed total."
          action="View jobs" onAction={() => router.navigate('/business/jobs')} /> : null
      ) : jobs.data ? (
        <>
          {nonEmpty.length > 1 ? (
            <View accessibilityRole="radiogroup" accessibilityLabel="Filter payments" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
              <Chip label="All" selected={!filter} onPress={() => setPicked(null)} />
              {nonEmpty.map(q => <Chip key={q.key} label={fresh ? `${q.label} · ${queues[q.key].jobs.length}` : q.label} selected={filter === q.key} onPress={() => setPicked(q.key)} />)}
            </View>
          ) : null}
          {visible.map(q => {
            const bucket = queues[q.key];
            const total = fresh && bucket.totalFils !== null && TOTAL_LABEL[q.key] ? `${aed(bucket.totalFils)} ${TOTAL_LABEL[q.key]}` : null;
            return (
              <View key={q.key} style={{ gap: space.sm }}>
                <View style={{ gap: 2 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' }}>
                    <T v="heading" accessibilityRole="header">{q.label}</T>
                    {fresh ? <Pill label={String(bucket.jobs.length)} tone={TONE[q.key]} /> : null}
                  </View>
                  <T v="caption" c={color.muted}>{q.help}</T>
                  {total ? <T v="label" c={color.forest}>{total}</T> : null}
                </View>
                {bucket.jobs.map(j => <JobRow key={j.id} job={j} queue={q.key} />)}
              </View>
            );
          })}
        </>
      ) : null}
    </Page>
  );
}

function JobRow({ job, queue }: { job: Job; queue: PaymentQueueKey }) {
  const label = PAYMENT_QUEUES.find(q => q.key === queue)!.label;
  const amount = queueAmount(job);
  const amountText = `${BASIS[amount.basis]} ${aed(amount.fils)}`;
  const why = queue !== 'blocked' ? null
    : job.payment.state === 'on_hold' ? 'An issue or cancellation is open'
    : job.payment.blockedReason === 'below_minimum' ? 'Below the test checkout minimum'
    : 'Your company can’t take payments through Paid right now';
  return (
    <Card onPress={() => router.push(`/job/${job.id}`)} accessibilityLabel={`${job.title}. ${label}. ${amountText}${why ? `. ${why}` : ''}`} accessibilityHint="Opens the job"
      style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, minHeight: 64 }}>
      <View style={{ flex: 1, gap: 2 }}>
        <T v="bodyStrong" numberOfLines={2}>{job.title}</T>
        <T v="label" c={color.forest}>{amountText}</T>
        {why ? <T v="caption" c={color.ink}>{why}</T> : null}
        <T v="caption" c={color.muted}>{`${job.number} · ${ago(job.updatedAt)}`}</T>
      </View>
      <Icon name="chevron" size={18} color={color.muted} />
    </Card>
  );
}
