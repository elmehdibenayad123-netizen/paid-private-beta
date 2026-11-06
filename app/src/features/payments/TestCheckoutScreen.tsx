import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Button, Card, Divider, Notice, Page, Pill, Skeleton, StateView, T } from '../../ui/components.tsx';
import { Icon } from '../../ui/Icon.tsx';
import { color, radius, space } from '../../ui/theme.ts';
import { aed } from '../../lib/format.ts';
import { ApiError } from '../../lib/client.ts';
import { client, useResource } from '../../lib/session.tsx';
import { isTestCheckout, type TestCheckout } from '../../lib/types.ts';
import { TEST_MARK } from '../../domain/payment.ts';
import { ReviewRow } from '../requests/QuoteComposerScreen.tsx';

const valid = (d: any) => isTestCheckout(d?.checkout);
type Act = 'authorize' | 'decline' | 'cancel';

/**
 * Stands in for a provider's hosted checkout page (local simulator, development
 * only). No card details are collected and no money moves. Whatever happens
 * here, Paid records the payment only from the provider's signed status — not
 * from this page, the return to the app, or a screenshot.
 */
export function TestCheckoutScreen() {
  const { session, job } = useLocalSearchParams<{ session: string; job?: string }>();
  const res = useResource<{ checkout: TestCheckout }>(`/dev/test-provider/sessions/${encodeURIComponent(session)}`, valid);
  const [busy, setBusy] = useState<Act | null>(null);
  const [error, setError] = useState<string | null>(null);
  const backToPaid = () => (job ? router.replace({ pathname: '/job/[id]', params: { id: job } }) : router.navigate('/'));
  const act = async (action: Act) => {
    if (busy) return;
    setBusy(action); setError(null);
    try {
      await client.request(`/dev/test-provider/sessions/${encodeURIComponent(session)}/${action}`, { method: 'POST', body: {}, validate: valid });
      if (action === 'cancel') return backToPaid();
      await res.reload();
    } catch (e) {
      // Repeating an authorisation is safe: the simulator returns the same outcome.
      setError(e instanceof ApiError ? e.message : 'The test provider didn’t answer. Try again or return to Paid.');
    } finally { setBusy(null); }
  };
  const c = res.data?.checkout;
  if (!c) return <Page><Stack.Screen options={{ title: 'Test checkout' }} />
    {res.loading ? <Skeleton height={280} style={{ borderRadius: radius.lg }} />
      : <StateView art="state-search" title="This test checkout isn’t available" body={res.error?.message} action="Return to Paid" onAction={backToPaid} />}</Page>;
  const open = c.status === 'requires_payment';
  const result = { pending: ['Authorised', 'The test provider is confirming it. Paid shows the payment as confirmed only once the provider reports it.'], completed: ['Payment confirmed by the test provider', 'Return to Paid to see the receipt.'],
    failed: ['Declined', 'Nothing was charged. You can try again from the job.'], canceled: ['Checkout cancelled', 'Nothing was charged.'] }[c.status as Exclude<TestCheckout['status'], 'requires_payment'>];
  return (
    <Page>
      <Stack.Screen options={{ title: 'Test checkout' }} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, padding: space.md, borderRadius: radius.md, backgroundColor: color.warnSoft }} accessible accessibilityLabel={`${TEST_MARK}. Local simulator, not a real provider.`}>
        <Icon name="info" size={18} color={color.warn} />
        <T v="label" c={color.warn} style={{ flexShrink: 1 }}>{`${TEST_MARK} · local simulator`}</T>
      </View>
      <Card style={{ gap: space.md }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' }}>
          <Icon name="shield" color={color.forest} />
          <T v="heading" accessibilityRole="header" style={{ flexGrow: 1, flexShrink: 1 }}>{c.provider}</T>
          <Pill label={open ? 'Awaiting you' : result[0]} tone={c.status === 'failed' ? 'warn' : c.status === 'canceled' ? 'neutral' : open ? 'lime' : 'success'} />
        </View>
        <ReviewRow label="Payee · service company" value={c.merchantName} />
        <Divider /><ReviewRow label="Amount" value={aed(c.amountFils)} big />
        <Divider /><ReviewRow label="Reference" value={c.reference} />
        <Divider /><ReviewRow label="Method" value={`${c.method} — no card details are asked for`} />
      </Card>
      {open ? <View style={{ gap: space.sm }}>
        <Button title={`Authorise ${aed(c.amountFils)} (test)`} icon="check" onPress={() => act('authorize')} busy={busy === 'authorize'} disabled={!!busy} />
        <Button title="Simulate a declined payment" kind="secondary" onPress={() => act('decline')} busy={busy === 'decline'} disabled={!!busy} />
        <Button title="Cancel and return to Paid" kind="ghost" onPress={() => act('cancel')} busy={busy === 'cancel'} disabled={!!busy} />
      </View> : <View style={{ gap: space.md }}>
        <Notice tone={c.status === 'failed' ? 'warn' : c.status === 'canceled' ? 'neutral' : 'success'} title={result[0]} body={result[1]} live />
        <Button title="Return to Paid" onPress={backToPaid} />
      </View>}
      {error ? <Notice tone="error" title="Not completed" body={error} /> : null}
    </Page>
  );
}
