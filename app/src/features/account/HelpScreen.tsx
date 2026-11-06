import { View } from 'react-native';
import { Stack } from 'expo-router';
import { Card, Page, T } from '../../ui/components.tsx';
import { color, space } from '../../ui/theme.ts';

// Accurate to what this version supports; unbuilt capabilities are named as unavailable.
const SECTIONS: { title: string; items: string[] }[] = [
  { title: 'How Paid works', items: [
    'You send a request to a company. They can message you and send an exact quote in AED.',
    'Accepting a quote agrees the work and total. You then agree the time with the company in the job.',
    'Accepting a quote doesn’t charge you. Once the job is complete, the company can request the agreed total in the job, paid to the company.',
    'In this version checkout is a test: no money moves. Paid doesn’t hold money, pay out to companies or issue refunds.',
  ] },
  { title: 'If something goes wrong', items: [
    'Either side can ask to cancel a job; the other side needs to agree.',
    'Use “Report an issue” on a job for Paid operations to review. The agreement stays unchanged.',
    'Messages stay private to you and the company on that request.',
  ] },
  { title: 'Your account and data', items: [
    'Your email must be confirmed before you can send requests or messages. The link is in the email Paid sends you; you can resend it from your profile.',
    'Forgot your password? Use “Forgot your password?” on the sign-in screen. Changing it ends every existing sign-in to your account.',
    'On the web your sign-in is kept in a secure cookie; in the phone app it is kept in the device’s secure storage.',
    'Account deletion requests are not yet available in this version.',
    'Phone push notifications aren’t available yet; updates appear in Notifications.',
  ] },
];

export function HelpScreen() {
  return (
    <Page>
      <Stack.Screen options={{ title: 'Help and safety' }} />
      {SECTIONS.map(s => (
        <Card key={s.title} style={{ gap: space.sm }}>
          <T v="heading" accessibilityRole="header">{s.title}</T>
          {s.items.map(i => <View key={i} style={{ flexDirection: 'row', gap: space.sm }}><T v="body" c={color.forest}>•</T><T v="body" style={{ flex: 1 }}>{i}</T></View>)}
        </Card>
      ))}
    </Page>
  );
}
