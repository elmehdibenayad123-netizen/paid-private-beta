import React, { useEffect, useState } from 'react';
import { ActivityIndicator, AccessibilityInfo, Animated, Image, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
  type StyleProp, type TextInputProps, type TextStyle, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { color, radius, space, type, shadow, CONTENT_MAX, CONTROL_HEIGHT, type TypeVariant } from './theme.ts';
import { Icon, type IconName } from './Icon.tsx';
import { artSource, paperFor, type ArtId } from './art.ts';

// ── Text ──────────────────────────────────────────────────────────────────
export function T({ v = 'body', c = color.ink, style, children, ...rest }: React.ComponentProps<typeof Text> & { v?: TypeVariant; c?: string }) {
  return <Text {...rest} style={[type[v], { color: c }, style]}>{children}</Text>;
}

// ── Motion preference ─────────────────────────────────────────────────────
export function useReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setReduced).catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    return () => sub.remove();
  }, []);
  return reduced;
}

// ── Buttons ───────────────────────────────────────────────────────────────
type ButtonKind = 'primary' | 'accent' | 'secondary' | 'ghost' | 'danger';
const buttonColors: Record<ButtonKind, { bg: string; fg: string; border: string }> = {
  primary: { bg: color.forest, fg: color.onForest, border: color.forest },
  accent: { bg: color.lime, fg: color.forest, border: color.lime },
  secondary: { bg: color.surface, fg: color.forest, border: color.inputBorder },
  ghost: { bg: 'transparent', fg: color.forest, border: 'transparent' },
  danger: { bg: color.surface, fg: color.error, border: color.error },
};
export function Button({ title, onPress, kind = 'primary', icon, busy, disabled, small, style, accessibilityHint }: {
  title: string; onPress?: () => void; kind?: ButtonKind; icon?: IconName; busy?: boolean; disabled?: boolean; small?: boolean; style?: StyleProp<ViewStyle>; accessibilityHint?: string;
}) {
  const c = buttonColors[kind], off = disabled || busy;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityHint={accessibilityHint} accessibilityState={{ disabled: !!off, busy: !!busy }}
      disabled={off} onPress={onPress}
      style={({ pressed }) => [styles.button, { backgroundColor: c.bg, borderColor: c.border, minHeight: small ? 44 : CONTROL_HEIGHT, paddingHorizontal: small ? 14 : 20, opacity: off ? 0.5 : pressed ? 0.85 : 1 }, style]}>
      {busy ? <ActivityIndicator color={c.fg} /> : icon ? <Icon name={icon} size={small ? 18 : 20} color={c.fg} /> : null}
      <Text style={[small ? type.label : type.bodyStrong, { color: c.fg, textAlign: 'center', flexShrink: 1 }]}>{title}</Text>
    </Pressable>
  );
}
export function IconButton({ icon, label, onPress, tone = 'light', badge }: { icon: IconName; label: string; onPress: () => void; tone?: 'light' | 'dark'; badge?: number }) {
  const dark = tone === 'dark';
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={badge ? `${label}, ${badge} unread` : label} onPress={onPress} hitSlop={6}
      style={({ pressed }) => [styles.iconButton, { backgroundColor: dark ? 'rgba(255,255,255,0.12)' : color.surface, opacity: pressed ? 0.75 : 1 }]}>
      <Icon name={icon} color={dark ? color.onForest : color.forest} />
      {badge ? <View style={styles.badge}><Text style={[type.tiny, { color: color.forest }]}>{badge > 9 ? '9+' : badge}</Text></View> : null}
    </Pressable>
  );
}

// ── Chips ─────────────────────────────────────────────────────────────────
/**
 * Selection semantics for both runtimes: native reads `accessibilityState`; react-native-web drops it,
 * so the explicit ARIA attribute is passed too. `checkedProps` is for role radio; `pressedProps` for a
 * toggle button (aria-pressed, not checkbox or aria-selected, which are invalid on a button).
 */
export const checkedProps = (checked: boolean) => ({ accessibilityState: { checked }, 'aria-checked': checked }) as { accessibilityState: { checked: boolean } };
export const pressedProps = (pressed: boolean) => ({ accessibilityState: { selected: pressed }, 'aria-pressed': pressed }) as { accessibilityState: { selected: boolean } };

export function Chip({ label, selected, onPress, onRemove, icon, tone = 'light' }: { label: string; selected?: boolean; onPress?: () => void; onRemove?: () => void; icon?: IconName; tone?: 'light' | 'dark' }) {
  const dark = tone === 'dark';
  const bg = selected ? (dark ? color.lime : color.forest) : dark ? 'rgba(255,255,255,0.10)' : color.surface;
  const fg = selected ? (dark ? color.forest : color.onForest) : dark ? color.onForest : color.ink;
  const border = selected ? bg : dark ? 'rgba(255,255,255,0.22)' : color.line;
  const content = <>
    {icon ? <Icon name={icon} size={16} color={fg} /> : null}
    <Text style={[type.label, { color: fg }]} numberOfLines={1}>{label}</Text>
    {onRemove ? <Icon name="close" size={14} color={fg} strokeWidth={2.2} /> : null}
  </>;
  const press = onRemove || onPress;
  return (
    <Pressable accessibilityRole={onRemove ? 'button' : 'radio'} accessibilityLabel={onRemove ? `Remove filter ${label}` : label}
      {...(onRemove ? {} : checkedProps(!!selected))} onPress={press} hitSlop={4}
      style={({ pressed }) => [styles.chip, { backgroundColor: bg, borderColor: border, opacity: pressed ? 0.8 : 1 }]}>
      {content}
    </Pressable>
  );
}

// ── Surfaces ──────────────────────────────────────────────────────────────
export function Card({ children, style, onPress, accessibilityLabel, accessibilityHint }: React.PropsWithChildren<{ style?: StyleProp<ViewStyle>; onPress?: () => void; accessibilityLabel?: string; accessibilityHint?: string }>) {
  if (!onPress) return <View style={[styles.card, style]}>{children}</View>;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={accessibilityLabel} accessibilityHint={accessibilityHint}
      style={({ pressed }) => [styles.card, style, pressed && { transform: [{ scale: 0.985 }], opacity: 0.95 }]}>
      {children}
    </Pressable>
  );
}
/** Whole original illustration on its pale paper, contain-fit, never tinted or cropped. */
export function Art({ id, size, detail, rounded = radius.lg, style }: { id: ArtId; size: number; detail?: boolean; rounded?: number; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[{ width: size, height: size, borderRadius: rounded, backgroundColor: paperFor(id), alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }, style]}
      accessible={false} importantForAccessibility="no-hide-descendants">
      <Image source={artSource(id, detail)} style={size ? { width: size * 0.9, height: size * 0.9 } : { width: '90%', height: '90%' }} resizeMode="contain" />
    </View>
  );
}
/**
 * The Paid lockup. The supplied exports sit on a 1920×819 canvas whose empty padding
 * would otherwise render as an undersized, indented mark — and, for an opaque export,
 * as a visible rectangle on the page. `height` is the height of the VISIBLE artwork:
 * the canvas is scaled so the artwork (symbol, letters and lime dot; source bounds
 * [288,231]–[1647,583], kept with an 8-source-pixel guard on every side) fills a
 * transparent box of exactly that size, and the empty canvas around it is clipped
 * away. Proportions are unchanged and nothing of the artwork is cut.
 *  - light: the transparent dark-lime export (PAID_Transparent_Dark_Lime.png, byte-identical)
 *    on light surfaces — no backing, border, shadow or card;
 *  - forest: the opaque deep-green export, whose background matches color.header, for the Home band.
 */
const LOGO_CANVAS = { width: 1920, height: 819 };
const LOGO_ART = { x: 280, y: 223, width: 1376, height: 369 };
export function Logo({ variant, height = 24 }: { variant: 'forest' | 'light'; height?: number }) {
  const scale = height / LOGO_ART.height;
  const src = variant === 'forest' ? require('../../assets/brand/paid-deep-green-logo.png') : require('../../assets/brand/paid-dark-lime-transparent.png');
  return (
    <View accessibilityRole="image" accessibilityLabel="Paid." style={{ width: LOGO_ART.width * scale, height, overflow: 'hidden', backgroundColor: 'transparent' }}>
      <Image source={src} accessible={false} aria-hidden importantForAccessibility="no-hide-descendants" resizeMode="stretch"
        style={{ position: 'absolute', left: -LOGO_ART.x * scale, top: -LOGO_ART.y * scale, width: LOGO_CANVAS.width * scale, height: LOGO_CANVAS.height * scale }} />
    </View>
  );
}

type Tone = 'info' | 'warn' | 'error' | 'success' | 'neutral' | 'lime';
const tones: Record<Tone, { bg: string; fg: string; icon: IconName }> = {
  info: { bg: color.infoSoft, fg: color.info, icon: 'info' },
  warn: { bg: color.warnSoft, fg: color.warn, icon: 'alert' },
  error: { bg: color.errorSoft, fg: color.error, icon: 'alert' },
  success: { bg: color.successSoft, fg: color.success, icon: 'check' },
  neutral: { bg: color.forestSoft, fg: color.forest, icon: 'info' },
  lime: { bg: color.limeSoft, fg: color.forest, icon: 'sparkle' },
};
export function Pill({ label, tone = 'neutral' }: { label: string; tone?: Tone }) {
  const t = tones[tone];
  return <View style={[styles.pill, { backgroundColor: t.bg }]}><Text style={[type.tiny, { color: t.fg }]} numberOfLines={1}>{label}</Text></View>;
}
export function Notice({ tone = 'info', title, body, action, onAction, live }: { tone?: Tone; title: string; body?: string; action?: string; onAction?: () => void; live?: boolean }) {
  const t = tones[tone];
  return (
    <View style={[styles.notice, { backgroundColor: t.bg }]} accessibilityRole={tone === 'error' ? 'alert' : undefined} accessibilityLiveRegion={live ? 'polite' : undefined}>
      <Icon name={t.icon} color={t.fg} size={20} />
      <View style={{ flex: 1, gap: 2 }}>
        <T v="label" c={t.fg}>{title}</T>
        {body ? <T v="caption" c={color.ink}>{body}</T> : null}
        {action && onAction ? <Pressable accessibilityRole="button" accessibilityLabel={action} onPress={onAction} hitSlop={8} style={{ alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center', marginTop: 2 }}>
          <T v="label" c={t.fg} style={{ textDecorationLine: 'underline' }}>{action}</T>
        </Pressable> : null}
      </View>
    </View>
  );
}
/** Illustrated empty / error / restricted state. */
export function StateView({ art = 'state-search', title, body, action, onAction, secondary, onSecondary }: { art?: ArtId; title: string; body?: string; action?: string; onAction?: () => void; secondary?: string; onSecondary?: () => void }) {
  return (
    <View style={styles.state}>
      <Art id={art} size={132} rounded={radius.xl} />
      <T v="heading" style={{ textAlign: 'center' }} accessibilityRole="header">{title}</T>
      {body ? <T v="body" c={color.muted} style={{ textAlign: 'center', maxWidth: 420 }}>{body}</T> : null}
      {action && onAction ? <Button title={action} onPress={onAction} style={{ alignSelf: 'stretch', marginTop: space.sm }} /> : null}
      {secondary && onSecondary ? <Button title={secondary} kind="ghost" onPress={onSecondary} /> : null}
    </View>
  );
}
export function Skeleton({ height = 18, width = '100%', style }: { height?: number; width?: number | `${number}%`; style?: StyleProp<ViewStyle> }) {
  const reduced = useReducedMotion();
  const [pulse] = useState(() => new Animated.Value(0.55));
  useEffect(() => {
    if (reduced) return;
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(pulse, { toValue: 1, duration: 700, useNativeDriver: true }),
      Animated.timing(pulse, { toValue: 0.55, duration: 700, useNativeDriver: true }),
    ]));
    loop.start(); return () => loop.stop();
  }, [pulse, reduced]);
  return <Animated.View style={[{ height, width, borderRadius: radius.sm, backgroundColor: color.line, opacity: reduced ? 0.8 : pulse }, style]} />;
}
export function SectionTitle({ title, action, onAction, count }: { title: string; action?: string; onAction?: () => void; count?: number }) {
  return (
    <View style={styles.section}>
      <T v="heading" accessibilityRole="header" style={{ flexGrow: 1, flexShrink: 1 }}>{title}{count !== undefined ? <T v="heading" c={color.muted}>{`  ${count}`}</T> : null}</T>
      {action && onAction ? <Pressable accessibilityRole="button" accessibilityLabel={action} onPress={onAction} hitSlop={8} style={{ flexShrink: 1, minHeight: 44, justifyContent: 'center' }}><T v="label" c={color.forest}>{action}</T></Pressable> : null}
    </View>
  );
}
export function Divider() { return <View style={{ height: 1, backgroundColor: color.line }} />; }

// ── Inputs ────────────────────────────────────────────────────────────────
export type InputRef = React.ComponentRef<typeof TextInput>;
const MULTILINE_MIN = 112, MULTILINE_MAX = 260, WEB_MULTILINE_HEIGHT = 140;
export const Field = React.forwardRef<InputRef, TextInputProps & { label: string; hint?: string; error?: string | null; multiline?: boolean }>(
  function Field({ label, hint, error, multiline, style, onFocus, onBlur, ...rest }, ref) {
    const [focused, setFocused] = useState(false);
    const [height, setHeight] = useState(MULTILINE_MIN);
    // Web: a fixed box that scrolls internally. Feeding web scrollHeight back into
    // the rendered height grows it on every layout (React #185 update loop).
    // Native: grow with content, bounded, and only when the size really changes.
    const grow = multiline && Platform.OS !== 'web';
    // Stable ids tie the control to its error/hint text: aria-invalid + aria-describedby on
    // web; accessibilityHint carries the same text on native. The error sits in a polite
    // live region so it is announced when validation adds or changes it.
    const base = `field-${React.useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
    const describedBy = error ? `${base}-error` : hint ? `${base}-hint` : undefined;
    return (
      <View style={{ gap: 6 }}>
        <T v="label" nativeID={`${base}-label`}>{label}</T>
        <TextInput ref={ref} {...rest} multiline={multiline} accessibilityLabel={label} accessibilityHint={error || hint}
          nativeID={base} aria-invalid={!!error} aria-describedby={describedBy}
          placeholderTextColor="#7F9087"
          onFocus={e => { setFocused(true); onFocus?.(e); }} onBlur={e => { setFocused(false); onBlur?.(e); }}
          onContentSizeChange={grow ? e => {
            const next = Math.min(MULTILINE_MAX, Math.max(MULTILINE_MIN, Math.ceil(e.nativeEvent.contentSize.height) + 28));
            setHeight(h => (Math.abs(h - next) > 1 ? next : h));
          } : undefined}
          style={[styles.input, multiline && { textAlignVertical: 'top', paddingTop: 14, paddingBottom: 14 },
            multiline && (grow ? { height } : { height: WEB_MULTILINE_HEIGHT, overflow: 'auto' as any }),
            { borderColor: error ? color.error : focused ? color.forest : color.inputBorder, borderWidth: focused || error ? 2 : 1 }, style as StyleProp<TextStyle>]} />
        <View accessibilityLiveRegion="polite" aria-live="polite">
          {error ? <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}><Icon name="alert" size={16} color={color.error} /><T v="caption" c={color.error} nativeID={`${base}-error`} style={{ flex: 1 }}>{error}</T></View>
            : hint ? <T v="caption" c={color.muted} nativeID={`${base}-hint`}>{hint}</T> : null}
        </View>
      </View>
    );
  });
/**
 * Each segment is at least as wide as its whole label, and the track wraps, so with enlarged text the segments
 * stack on their own rows instead of a label being cut or broken into fragments (ellipsis would only appear for
 * a single label wider than the whole track, which none of the app's labels reach at 200%). A trailing " · count"
 * keeps the count beside the dot (display only; the accessible name stays the plain label).
 */
export function Segmented<V extends string>({ value, options, onChange, label }: { value: V; options: { value: V; label: string; icon?: IconName }[]; onChange: (v: V) => void; label: string }) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.segmented}>
      {options.map(o => {
        const on = o.value === value;
        return (
          <Pressable key={o.value} accessibilityRole="radio" {...checkedProps(on)} accessibilityLabel={o.label} onPress={() => onChange(o.value)}
            style={[styles.segment, on && { backgroundColor: color.forest }]}>
            {o.icon ? <Icon name={o.icon} size={16} color={on ? color.onForest : color.ink} /> : null}
            <Text style={[type.label, { color: on ? color.onForest : color.ink, textAlign: 'center' }]} numberOfLines={1}>{o.label.replace(/ · (\d+)$/, ' · $1')}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

// ── Layout ────────────────────────────────────────────────────────────────
/** Scrollable page on canvas with a readable max width on large screens (`maxWidth` widens it; `null` removes the cap). */
export const Page = React.forwardRef<React.ComponentRef<typeof ScrollView>, React.PropsWithChildren<{ footer?: React.ReactNode; padded?: boolean; maxWidth?: number | null; refreshControl?: React.ComponentProps<typeof ScrollView>['refreshControl']; onScroll?: React.ComponentProps<typeof ScrollView>['onScroll'] }>>(
  function Page({ children, footer, padded = true, maxWidth = CONTENT_MAX, refreshControl, onScroll }, ref) {
    const insets = useSafeAreaInsets();
    const cap = maxWidth ?? undefined;
    return (
      <View style={{ flex: 1, backgroundColor: color.canvas }}>
        <ScrollView ref={ref} keyboardShouldPersistTaps="handled" refreshControl={refreshControl} onScroll={onScroll} scrollEventThrottle={64}
          contentContainerStyle={{ paddingBottom: footer ? 120 : space.xxxl + insets.bottom }}>
          <View style={[{ width: '100%', maxWidth: cap, alignSelf: 'center' }, padded && { padding: space.lg, gap: space.lg }]}>{children}</View>
        </ScrollView>
        {footer ? <View style={[styles.footer, { paddingBottom: space.md + insets.bottom }]}><View style={{ width: '100%', maxWidth: cap, alignSelf: 'center' }}>{footer}</View></View> : null}
      </View>
    );
  });

const styles = StyleSheet.create({
  button: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: radius.pill, borderWidth: 1.5 },
  iconButton: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  badge: { position: 'absolute', top: 2, right: 2, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, backgroundColor: color.lime, alignItems: 'center', justifyContent: 'center' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, paddingHorizontal: 14, borderRadius: radius.pill, borderWidth: 1 },
  card: { backgroundColor: color.surface, borderRadius: radius.lg, padding: space.lg, ...shadow.card },
  pill: { alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.pill },
  notice: { flexDirection: 'row', gap: space.md, padding: space.md + 2, borderRadius: radius.md, alignItems: 'flex-start' },
  state: { alignItems: 'center', gap: space.md, paddingVertical: space.xxl, paddingHorizontal: space.lg },
  // Wraps at large text sizes so a trailing action moves to its own line instead of clipping.
  section: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: space.md, rowGap: 2 },
  input: { ...type.body, color: color.ink, backgroundColor: color.surface, borderRadius: radius.md, minHeight: CONTROL_HEIGHT, paddingHorizontal: 14 },
  // Segments are equal shares of one row while every label fits (basis 0); a segment is never narrower than its
  // longest word (minWidth auto), so with enlarged text the row wraps and each segment takes its own row instead
  // of a label spilling past its segment.
  segmented: { flexDirection: 'row', flexWrap: 'wrap', backgroundColor: color.surface, borderRadius: radius.pill, padding: 4, borderWidth: 1, borderColor: color.line },
  segment: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 'auto', flexDirection: 'row', gap: 6, minHeight: 44, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8, paddingVertical: 8 },
  footer: { position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: color.surface, paddingTop: space.md, paddingHorizontal: space.lg, borderTopWidth: 1, borderTopColor: color.line },
});
