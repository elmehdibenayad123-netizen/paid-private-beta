import React, { useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { Button, Field, Notice, Page, StateView, T } from '../../ui/components.tsx';
import { color, space } from '../../ui/theme.ts';
import { useMutation, useSession } from '../../lib/session.tsx';

/** Renders children only for a signed-in company member; otherwise the right next step. */
export function CompanyGate({ children }: React.PropsWithChildren) {
  const { user, ready } = useSession();
  if (!ready) return <Page><View /></Page>;
  if (!user) return <Page><StateView art="state-work" title="Run your company on Paid" body="Sign in to manage requests, quotes and jobs for your company." action="Sign in" onAction={() => router.push('/sign-in?next=/business')} secondary="Browse as a customer" onSecondary={() => router.navigate('/')} /></Page>;
  if (user.isOperations && !user.companyId) return <Page><StateView art="state-work" title="Operations account" body="Paid operations accounts don’t belong to a company. Use the operations console in Profile." action="Go to Profile" onAction={() => router.navigate('/business/profile')} /></Page>;
  if (!user.companyId) return <ApplyCompany />;
  return <>{children}</>;
}

function ApplyCompany() {
  const { refresh } = useSession();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [errors, setErrors] = useState<{ name?: string; description?: string }>({});
  const m = useMutation();
  const submit = async () => {
    const next = { name: name.trim() ? undefined : 'Add your company name.', description: description.trim() ? undefined : 'Describe what your company does.' };
    setErrors(next);
    if (next.name || next.description) return;
    const r = await m.run('/v1/company/application', 'POST', { name: name.trim(), description: description.trim() }, { key: 'company' }, 'Company application');
    if (r) await refresh();
  };
  return (
    <Page footer={<Button title="Submit for review" onPress={submit} busy={m.busy} />}>
      <StateView art="state-work" title="Set up your company" body="Tell customers who you are. Paid reviews every company before its services go live." />
      <View style={{ gap: space.lg }}>
        <Field label="Company name" value={name} onChangeText={setName} error={errors.name} maxLength={120} autoCapitalize="words" />
        <Field label="What does your company do?" value={description} onChangeText={setDescription} error={errors.description} multiline maxLength={2000}
          hint="For example: “Home cleaning teams for apartments and villas across Abu Dhabi.”" />
        {m.error ? <Notice tone="error" title="Application not submitted" body={m.error.message} /> : null}
        <T v="caption" c={color.muted}>Submitting doesn’t publish anything. You can prepare services while Paid reviews your application.</T>
      </View>
    </Page>
  );
}
