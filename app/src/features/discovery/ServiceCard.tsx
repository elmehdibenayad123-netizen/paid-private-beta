import { View } from 'react-native';
import { router } from 'expo-router';
import { Art, Card, T } from '../../ui/components.tsx';
import { Icon, type IconName } from '../../ui/Icon.tsx';
import { artFor, paperFor } from '../../ui/art.ts';
import { color, radius, space } from '../../ui/theme.ts';
import { coverage } from '../../lib/format.ts';
import type { Service } from '../../lib/types.ts';

export const whereIcon = (mode: Service['mode']): IconName => (mode === 'remote' ? 'globe' : mode === 'provider_location' ? 'store' : 'pin');

/**
 * A listing leads with the service, then the provider, then where it happens
 * (the areas covered, or Remote). `row` for phones; `tile` for wide grids.
 * Nothing here is invented: no ratings, prices, availability or popularity.
 */
export function ServiceCard({ service, layout = 'row', width }: { service: Service; layout?: 'row' | 'tile'; width?: number }) {
  const art = artFor(service.category);
  const where = service.mode === 'remote' ? 'Remote' : coverage(service.mode, service.areas);
  const label = `${service.title} by ${service.companyName}. ${where}. Quote on request.`;
  const open = () => router.push(`/service/${service.id}`);
  const text = (
    <View style={{ flex: 1, gap: 4 }}>
      <T v="bodyStrong" numberOfLines={2}>{service.title}</T>
      <T v="caption" c={color.ink} numberOfLines={1}>{service.companyName}{service.sample ? <T v="caption" c={color.muted}>{' · Sample listing'}</T> : null}</T>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
        <Icon name={whereIcon(service.mode)} size={14} color={color.muted} />
        <T v="caption" c={color.muted} numberOfLines={1} style={{ flexShrink: 1 }}>{where}</T>
      </View>
    </View>
  );
  if (layout === 'tile') {
    return (
      <Card onPress={open} accessibilityLabel={label} accessibilityHint="Opens the service details" style={{ width, padding: 0, overflow: 'hidden' }}>
        <View style={{ height: 132, backgroundColor: paperFor(art), alignItems: 'center', justifyContent: 'center' }}>
          <Art id={art} size={100} rounded={0} style={{ backgroundColor: 'transparent' }} />
        </View>
        <View style={{ padding: space.md, paddingBottom: space.lg }}>{text}</View>
      </Card>
    );
  }
  return (
    <Card onPress={open} accessibilityLabel={label} accessibilityHint="Opens the service details" style={{ width, flexDirection: 'row', gap: space.md, alignItems: 'center', padding: space.md }}>
      <Art id={art} size={72} rounded={radius.md} />
      {text}
      <Icon name="chevron" size={18} color={color.muted} />
    </Card>
  );
}
