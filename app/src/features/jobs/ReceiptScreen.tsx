import { Image, useWindowDimensions, View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Button, Card, Divider, Page, Pill, Skeleton, StateView, T } from '../../ui/components.tsx';
import { Icon } from '../../ui/Icon.tsx';
import { color, radius, space } from '../../ui/theme.ts';
import { aed, dubaiDateTime } from '../../lib/format.ts';
import { useResource } from '../../lib/session.tsx';
import { isJob, type Job } from '../../lib/types.ts';
import { TEST_MARK } from '../../domain/payment.ts';
import { jobStatus } from '../../domain/status.ts';
import { ReviewRow } from '../requests/QuoteComposerScreen.tsx';

const validJob = (d: any) => isJob(d?.job);
const RECEIPT_ART = require('../../../assets/art/receipt-payment.png');

/** The shared receipt: the customer and the company read the same server record. */
export function ReceiptScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const res = useResource<{ job: Job }>(`/v1/jobs/${encodeURIComponent(id)}`, validJob);
  const { width } = useWindowDimensions(), art = width >= 390 ? 88 : 64;
  const j = res.data?.job, r = j?.payment.receipt;
  const back = () => (router.canGoBack() ? router.back() : router.replace({ pathname: '/job/[id]', params: { id } }));
  if (!j || !r) return <Page><Stack.Screen options={{ title: 'Receipt' }} />
    {res.loading && !j ? <Skeleton height={320} style={{ borderRadius: radius.lg }} />
      : res.error?.status === 404 ? <StateView art="state-search" title="This receipt isn’t available" body="It may belong to another account, or your access changed." action="Go to Home" onAction={() => router.navigate('/')} />
      : res.error ? <StateView art="state-work" title="Couldn’t load this receipt" body={res.error.message} action="Try again" onAction={res.reload} />
      : <StateView art="state-work" title="No receipt yet" body={j?.payment.state === 'pending' ? 'The test provider hasn’t confirmed this payment yet.' : 'A receipt appears here once a payment is confirmed.'} action="Back to job" onAction={back} />}</Page>;
  const you = j.viewerRole === 'customer';
  return (
    <Page>
      <Stack.Screen options={{ title: r.number }} />
      <Card style={{ gap: space.md }}>
        {r.testMode ? <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, padding: space.sm, borderRadius: radius.md, backgroundColor: color.warnSoft }} accessible accessibilityLabel={TEST_MARK}>
          <Icon name="info" size={16} color={color.warn} /><T v="label" c={color.warn} style={{ flexShrink: 1 }}>{TEST_MARK}</T></View> : null}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
          <View style={{ flex: 1, gap: space.xs }}>
            <T v="label" c={color.muted}>{`Receipt ${r.number}`}</T>
            <T v="title" accessibilityRole="header">{aed(r.amountFils)}</T>
            <T v="body">{`${you ? 'You paid' : 'The customer paid'} ${r.payee.name}`}</T>
            <Pill label="Payment confirmed" tone="success" />
          </View>
          {/* Decorative only (ChatGPT-supplied original); everything it suggests is stated in text. Dropped on very narrow screens. */}
          {width >= 340 ? <Image source={RECEIPT_ART} style={{ width: art, height: art }} resizeMode="contain" accessible={false} importantForAccessibility="no-hide-descendants" aria-hidden /> : null}
        </View>
        {/* Three separate facts: the work, the customer's payment, and the bank settlement. */}
        <Divider /><ReviewRow label="Work" value={jobStatus[j.status].label} />
        <Divider /><ReviewRow label="Payment" value="Confirmed by the test provider" />
        <Divider /><ReviewRow label="Bank settlement" value="Not reported" />
        <Divider /><ReviewRow label="Paid to" value={r.payee.name} />
        <Divider /><ReviewRow label="For" value={`${r.jobNumber} · ${r.jobTitle}`} />
        <Divider /><ReviewRow label="Agreement" value={`Offer ${r.offer.number}, version ${r.offer.version}`} />
        <Divider /><ReviewRow label="Invoice" value={r.invoiceNumber} />
        <Divider /><ReviewRow label="Confirmed" value={`${dubaiDateTime(r.confirmedAt)} (Abu Dhabi)`} />
        <Divider /><ReviewRow label="Method" value={r.provider.method} />
        <Divider /><ReviewRow label="Provider" value={`${r.provider.label} · ${r.provider.reference}`} />
        <T v="caption" c={color.muted}>“Payment confirmed” means the test provider reported this payment. Bank settlement to the company isn’t reported by this flow. Refunds aren’t available here; for a problem with the work, report an issue on the job.</T>
      </Card>
      <Button title="Back to job" kind="secondary" onPress={back} />
    </Page>
  );
}
