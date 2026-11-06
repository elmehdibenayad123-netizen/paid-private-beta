import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Card, T } from '../../ui/components.tsx';
import { Icon } from '../../ui/Icon.tsx';
import { color, space } from '../../ui/theme.ts';
import { dubaiDateTime } from '../../lib/format.ts';
import type { HistoryEvent, Role } from '../../lib/types.ts';

/** Readable server history, collapsed by default so the current state leads. */
export function History({ events, viewerRole, title = 'History' }: { events: HistoryEvent[]; viewerRole: Role; title?: string }) {
  const [open, setOpen] = useState(false);
  if (!events.length) return null;
  const shown = open ? events : events.slice(-2);
  return (
    <Card style={{ gap: space.md }}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} aria-expanded={open} onPress={() => setOpen(o => !o)} style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 44 }}>
        <Icon name="clock" color={color.forest} /><T v="heading" style={{ flex: 1 }}>{title}</T>
        <T v="label" c={color.forest}>{open ? 'Show less' : `Show all ${events.length}`}</T>
      </Pressable>
      {shown.map((e, i) => (
        <View key={`${e.at}-${i}`} style={{ flexDirection: 'row', gap: space.md }}>
          <View style={{ width: 10, alignItems: 'center' }}><View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: i === shown.length - 1 ? color.forest : color.line, marginTop: 6 }} /></View>
          <View style={{ flex: 1, gap: 2 }}>
            <T v="body">{e.text}</T>
            {e.note ? <T v="caption" c={color.ink}>{`“${e.note}”`}</T> : null}
            <T v="tiny" c={color.muted}>{`${e.actorSide === viewerRole ? 'You' : e.actorLabel} · ${dubaiDateTime(e.at)}`}</T>
          </View>
        </View>
      ))}
    </Card>
  );
}
