import { View } from 'react-native';
import { router } from 'expo-router';
import { Art, Card, T } from '../../ui/components.tsx';
import { Icon } from '../../ui/Icon.tsx';
import { artFor } from '../../ui/art.ts';
import { color, radius, space } from '../../ui/theme.ts';
import { coverage } from '../../lib/format.ts';
import { countLabel, type CompanyResult } from '../../domain/discovery.ts';
import { whereIcon } from './ServiceCard.tsx';

/** Where the company works, from its matched services only: Remote and/or the areas it covers. */
export function companyWhere(g: CompanyResult): string {
  return [...new Set(g.modes.map(m => (m === 'remote' ? 'Remote' : coverage(m, g.areas))))].join(' · ');
}

/**
 * One company, one card. It names the services that matched the search, where the work
 * happens, and opens the real profile. Category art is decoration beside the text; it is
 * not a photo of the company’s work. No rating, verification, price or availability is shown.
 */
export function CompanyCard({ company, width }: { company: CompanyResult; width?: number }) {
  const titles = company.services.map(s => s.title);
  const shown = titles.slice(0, 2).join(' · ') + (titles.length > 2 ? ` · +${titles.length - 2} more` : '');
  const where = companyWhere(company);
  const open = () => router.push(`/company/${company.companyId}`);
  return (
    <Card onPress={open} accessibilityLabel={`${company.companyName}${company.sample ? '. Sample listing' : ''}. ${company.description ? `${company.description}. ` : ''}${countLabel(company.services.length, 'matching service')}: ${titles.join(', ')}. ${where}.`}
      accessibilityHint="Opens the company profile" style={{ width, flexDirection: 'row', gap: space.md, alignItems: 'center', padding: space.md }}>
      <Art id={artFor(company.categories[0])} size={64} rounded={radius.md} />
      <View style={{ flex: 1, gap: 4 }}>
        <T v="bodyStrong" numberOfLines={2}>{company.companyName}{company.sample ? <T v="caption" c={color.muted}>{' · Sample listing'}</T> : null}</T>
        {company.description ? <T v="caption" c={color.muted} numberOfLines={2}>{company.description}</T> : null}
        <T v="caption" c={color.ink} numberOfLines={2}>{`Matches ${shown}`}</T>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          <Icon name={whereIcon(company.modes[0])} size={14} color={color.muted} />
          <T v="caption" c={color.muted} numberOfLines={1} style={{ flexShrink: 1 }}>{where}</T>
        </View>
        <T v="label" c={color.forest}>View company</T>
      </View>
      <Icon name="chevron" size={18} color={color.muted} />
    </Card>
  );
}
