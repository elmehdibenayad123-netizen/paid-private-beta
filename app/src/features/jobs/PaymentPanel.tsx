import { Pressable, View } from 'react-native';
import { router } from 'expo-router';
import { Button, Card, Divider, Pill, T } from '../../ui/components.tsx';
import { Icon } from '../../ui/Icon.tsx';
import { color, space } from '../../ui/theme.ts';
import { aed } from '../../lib/format.ts';
import { useMutation } from '../../lib/session.tsx';
import type { Job } from '../../lib/types.ts';
import { paymentPanel, TEST_MARK } from '../../domain/payment.ts';
import { ReviewRow } from '../requests/QuoteComposerScreen.tsx';
import { OutcomeNotice } from '../shared/OutcomeNotice.tsx';

/**
 * Role-specific payment panel on the job: what is owed, to whom, its status,
 * and one action. Everything shown comes from the server's payment view.
 */
export function PaymentPanel({ j, onChanged }: { j: Job; onChanged: () => void }) {
  const p = j.payment, m = useMutation();
  const panel = paymentPanel(p, j.viewerRole, j.status);
  const participant = j.viewerRole !== 'operations';
  const openCheckout = (session: string) => router.push({ pathname: '/test-checkout/[session]', params: { session, job: j.id } });
  const run = async (path: 'request' | 'checkout' | 'cancel', payload: Record<string, string>, label: string) => {
    const r = await m.run<{ job: Job; checkout?: { session: string } | null }>(`/v1/jobs/${j.id}/payment/${path}`, 'POST', payload, { key: 'job', id: j.id }, label);
    if (!r) return;
    if (path === 'checkout' && r.checkout?.session) openCheckout(r.checkout.session);
    else onChanged();
  };
  const onAction = () => {
    switch (panel.action) {
      case 'request': return run('request', {}, 'Request payment');
      case 'pay': case 'check': return run('checkout', { paymentRequestId: p.request!.id }, panel.action === 'pay' ? 'Start checkout' : 'Check payment');
      case 'resume': return p.checkoutSession ? openCheckout(p.checkoutSession) : run('checkout', { paymentRequestId: p.request!.id }, 'Continue checkout');
      case 'receipt': return router.push({ pathname: '/receipt/[id]', params: { id: j.id } });
    }
  };
  const showTerms = !!p.request || panel.action === 'request';
  return (
    <Card style={{ gap: space.md }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' }}>
        <Icon name={p.state === 'paid' ? 'check' : 'shield'} color={color.forest} />
        <T v="heading" accessibilityRole="header" style={{ flexGrow: 1, flexShrink: 1 }}>{panel.title}</T>
        <Pill label={panel.pill.label} tone={panel.pill.tone} />
      </View>
      <View accessibilityLiveRegion="polite" aria-live="polite"><T v="body">{panel.body}</T></View>
      {showTerms ? <>
        <ReviewRow label="Amount" value={aed(p.request?.amountFils ?? p.amountFils)} big />
        {/* "Paid to" only once the provider has confirmed; before that it is the payee. */}
        <Divider /><ReviewRow label={p.state === 'paid' ? 'Paid to' : 'Payee · service company'} value={p.receipt?.payee.name ?? p.request?.payeeName ?? p.payeeName} />
        <Divider /><ReviewRow label="For" value={`${j.number} · offer ${p.request?.offerNumber ?? j.offer.number} (version ${p.request?.offerVersion ?? j.offer.version})`} />
        {p.request ? <><Divider /><ReviewRow label="Invoice" value={p.request.number} /></> : null}
      </> : null}
      {p.testMode && showTerms ? <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }} accessible accessibilityLabel={TEST_MARK}>
        <Icon name="info" size={16} color={color.warn} /><T v="label" c={color.warn} style={{ flexShrink: 1 }}>{TEST_MARK}</T></View> : null}
      {participant && panel.action ? <Button title={panel.actionLabel!} kind={panel.action === 'receipt' || panel.action === 'check' ? 'secondary' : 'primary'} onPress={onAction} busy={m.busy} /> : null}
      {j.viewerRole === 'operations' && panel.action === 'receipt' ? <Button title="View receipt" kind="secondary" onPress={onAction} /> : null}
      {participant && panel.canCancelCheckout && p.attempt ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Cancel this checkout" hitSlop={8} style={{ minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' }}
          onPress={() => run('cancel', { attemptId: p.attempt!.id }, 'Cancel checkout')}>
          <T v="label" c={color.muted} style={{ textDecorationLine: 'underline' }}>Cancel this checkout</T>
        </Pressable>) : null}
      <OutcomeNotice error={m.error} what="Payment step" refused="Not updated" conflictAction="Load latest" onConflict={() => { m.clear(); onChanged(); }} />
      {p.state === 'paid' || p.state === 'pending' ? <T v="caption" c={color.muted}>Refunds and payouts aren’t handled in this test flow. Accepting the quote and payment are separate steps.</T> : null}
    </Card>
  );
}
