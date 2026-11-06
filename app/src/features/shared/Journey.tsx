import type { PropsWithChildren } from 'react';
import { View } from 'react-native';
import { Card, T } from '../../ui/components.tsx';
import { Icon, type IconName } from '../../ui/Icon.tsx';
import { color, space } from '../../ui/theme.ts';
import type { Stage } from '../../domain/journey.ts';

const WORD: Record<Stage['state'], string> = { done: 'done', current: 'now', upcoming: 'not yet', stopped: 'stopped' };

/**
 * The request → job → payment journey in two compact lines: a six-part bar and the
 * step in words. The words carry the state, so it never depends on colour alone.
 */
export function JourneyProgress({ stages }: { stages: Stage[] }) {
  const at = stages.findIndex(s => s.state === 'current' || s.state === 'stopped');
  const here = at >= 0 ? stages[at] : null;
  const text = here
    ? `Step ${at + 1} of ${stages.length} · ${here.state === 'stopped' ? `Stopped at ${here.label}` : `Now: ${here.label}`}${at + 1 < stages.length && here.state === 'current' ? ` · Next: ${stages[at + 1].label}` : ''}`
    : `All ${stages.length} steps done`;
  return (
    <View accessible accessibilityLabel={`Progress. ${text}. ${stages.map(s => `${s.label} ${WORD[s.state]}`).join(', ')}`} style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', gap: 4 }}>
        {stages.map(s => (
          <View key={s.key} style={{ flex: 1, height: 6, borderRadius: 3,
            backgroundColor: s.state === 'done' ? color.forest : s.state === 'current' ? color.lime : s.state === 'stopped' ? color.warn : color.line,
            borderWidth: s.state === 'current' ? 1 : 0, borderColor: color.forest }} />
        ))}
      </View>
      <T v="caption" c={color.ink}>{text}</T>
    </View>
  );
}

export type Fact = { icon: IconName; label: string; value: string; strong?: boolean };

/** Reference facts (company, service, where, amount): real values only, two-up where they fit. */
export function SummaryCard({ facts, children }: PropsWithChildren<{ facts: Fact[] }>) {
  return (
    <Card style={{ gap: space.md, padding: space.md }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: space.lg, rowGap: space.md }}>
        {facts.map(f => (
          <View key={f.label} style={{ flexGrow: 1, flexBasis: 120, gap: 2 }} accessible accessibilityLabel={`${f.label}: ${f.value}`}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Icon name={f.icon} size={14} color={color.muted} />
              <T v="tiny" c={color.muted}>{f.label}</T>
            </View>
            <T v={f.strong ? 'bodyStrong' : 'body'}>{f.value}</T>
          </View>
        ))}
      </View>
      {children}
    </Card>
  );
}
