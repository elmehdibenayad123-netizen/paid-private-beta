import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, TextInput, useWindowDimensions, View, type LayoutChangeEvent } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Art, Button, checkedProps, Chip, Logo, Notice, Page, pressedProps, SectionTitle, Segmented, Skeleton, StateView, T } from '../../ui/components.tsx';
import { Icon, type IconName } from '../../ui/Icon.tsx';
import { artFor } from '../../ui/art.ts';
import { BREAK, color, radius, space, type, shadow, CONTENT_MAX, WIDE_MAX } from '../../ui/theme.ts';
import { useResource, useSession } from '../../lib/session.tsx';
import { isCatalog, type Catalog, type Category, type Mode } from '../../lib/types.ts';
import { countLabel, groupByCompany } from '../../domain/discovery.ts';
import { ServiceCard } from './ServiceCard.tsx';
import { CompanyCard } from './CompanyCard.tsx';

type ModeFilter = 'any' | Mode;
// Visible labels are plain language; values are the exact API mode keys. Paid has no premises customers
// visit, so only at-your-place and remote work is offered (older provider-location records still read truthfully).
const MODE_OPTIONS: { value: ModeFilter; label: string; short: string; help: string; icon: IconName }[] = [
  { value: 'any', label: 'Any way', short: 'Any way', help: 'Show every service', icon: 'services' },
  { value: 'customer_location', label: 'At my place', short: 'At my place', help: 'The company comes to you', icon: 'pin' },
  { value: 'remote', label: 'Remote', short: 'Remote', help: 'Done online or by phone, no address needed', icon: 'globe' },
];
const GAP = 10, TILE_MIN = 100;

function useDebounced<T>(value: T, ms: number) {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}
/** Measured width of a wrapping grid, so columns never overflow (the window width includes the web scrollbar). */
function useMeasured(): [number, (e: LayoutChangeEvent) => void] {
  const [w, setW] = useState(0);
  const onLayout = useCallback((e: LayoutChangeEvent) => { const next = Math.floor(e.nativeEvent.layout.width); setW(prev => (Math.abs(prev - next) > 1 ? next : prev)); }, []);
  return [w, onLayout];
}
/** Columns for n category tiles in `width`: as many tiles of at least TILE_MIN as fit, preferring a count that fills every row. */
function columnsFor(width: number, n: number): number {
  const fit = Math.max(2, Math.floor((width + GAP) / (TILE_MIN + GAP)));
  if (fit >= n) return Math.max(2, n);
  for (let c = fit; c >= 2; c--) if (n % c === 0) return c;
  return fit;
}

export function HomeScreen() {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const wide = width >= BREAK.wide;
  const { user } = useSession();
  const [text, setText] = useState('');
  const query = useDebounced(text.trim(), 300);
  const [category, setCategory] = useState<string | null>(null);
  const [mode, setMode] = useState<ModeFilter>('any');
  const [area, setArea] = useState<string | null>(null);
  // Services lists each matching service; Companies groups the same matches into one result per company.
  const [view, setView] = useState<'services' | 'companies'>('services');
  const [sheet, setSheet] = useState<null | 'area' | 'mode' | 'categories'>(null);
  const [gridW, onGrid] = useMeasured();
  const [listW, onList] = useMeasured();

  const path = useMemo(() => {
    const p = new URLSearchParams();
    if (query) p.set('query', query);
    if (category) p.set('category', category);
    if (mode !== 'any') p.set('mode', mode);
    if (area) p.set('area', area);
    const s = p.toString();
    return `/v1/catalog${s ? `?${s}` : ''}`;
  }, [query, category, mode, area]);
  // keepPrevious: typing never blanks the list while the next query loads.
  const { data, error, loading, reload } = useResource<Catalog>(path, isCatalog, { isPublic: true, keepPrevious: true });
  // Category and area choices come from the unfiltered fields the API returns with every query.
  const categories = data?.categories ?? [];
  const areas = data?.areas ?? [];
  const companies = useMemo(() => groupByCompany(data?.services ?? [], data?.companies), [data]);
  const modeOption = MODE_OPTIONS.find(o => o.value === mode)!;

  const filters = [
    query && { key: 'q', label: `“${query}”`, clear: () => setText('') },
    category && { key: 'c', label: category, clear: () => setCategory(null) },
    mode !== 'any' && { key: 'm', label: modeOption.label, clear: () => setMode('any') },
    area && { key: 'a', label: area, clear: () => setArea(null) },
  ].filter(Boolean) as { key: string; label: string; clear: () => void }[];
  const clearAll = useCallback(() => { setText(''); setCategory(null); setMode('any'); setArea(null); }, []);
  const showCategories = categories.length > 0 || (!data && loading);

  // Listings: one column on phones, two from medium widths, three on wide screens.
  const listWidth = listW || Math.min(width, WIDE_MAX) - (wide ? space.xxl : space.lg) * 2;
  const cols = listWidth >= 1000 ? 3 : listWidth >= 620 ? 2 : 1;
  const cardW = Math.floor((listWidth - space.lg * (cols - 1)) / cols);
  // Wide screens only: the illustrated grid beside search (reviewed layout). Phones use the rail below.
  const grid = <CategoryGrid categories={categories} loading={!data && loading} selected={category} onSelect={name => setCategory(category === name ? null : name)} width={gridW} onLayout={onGrid} compact={false} />;
  const allCategories = () => setSheet('categories');

  return (
    <View style={{ flex: 1, backgroundColor: color.canvas }}>
      <Page padded={false} maxWidth={null}>
        {/* Header band: search is the main control; "Ask Paid" sits right under it, above the listings. */}
        <View style={[styles.header, { paddingTop: insets.top + space.md }, wide && styles.headerWide]}>
          <View style={[styles.headerInner, wide && styles.headerRow]}>
            <View style={[{ gap: wide ? space.md : space.sm }, wide && { flex: 1.1 }]}>
              {/* The row keeps the band's accepted height now that the logo box is only the visible mark (22/26 px artwork = the earlier 52/60 px canvases). */}
              <View style={[styles.topRow, { minHeight: wide ? 60 : 52 }]}>
                <Logo variant="forest" height={wide ? 26 : 22} />
                <View style={{ flex: 1 }} />
                {!user ? <Pressable accessibilityRole="button" accessibilityLabel="Sign in" onPress={() => router.push('/sign-in')} style={styles.signIn}><T v="label" c={color.forest}>Sign in</T></Pressable> : null}
              </View>
              <View style={{ gap: 6, marginTop: wide ? space.lg : 0 }}>
                <T v={wide ? 'display' : 'title'} c={color.onForest} accessibilityRole="header">What do you need done?</T>
                {wide ? <T v="body" c={color.onForestMuted}>Find a service company in Abu Dhabi, tell them what you need, and get an exact quote in AED.</T> : null}
              </View>
              <View style={styles.search}>
                <Icon name="search" color={color.forest} />
                <TextInput value={text} onChangeText={setText} placeholder="Search services or companies" placeholderTextColor="#6B7F74"
                  accessibilityLabel="Search services" returnKeyType="search" style={styles.searchInput} autoCorrect={false} />
                {text ? <Pressable accessibilityRole="button" accessibilityLabel="Clear search" onPress={() => setText('')} style={styles.clearSearch}><Icon name="close" size={18} color={color.muted} /></Pressable> : null}
              </View>
              <View style={styles.contextRow}>
                <ContextButton icon="pin" label={area || 'All of Abu Dhabi'} a11y={`Area: ${area || 'All of Abu Dhabi'}. Change area`} onPress={() => setSheet('area')} />
                <ContextButton icon={modeOption.icon} label={modeOption.short} a11y={`Where the work happens: ${modeOption.label}. Change`} onPress={() => setSheet('mode')} active={mode !== 'any'} />
              </View>
              <AskPaid compact={!wide} />
            </View>
            {wide && showCategories ? (
              <View style={{ flex: 1, gap: space.md, paddingTop: 2 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44 }}>
                  <T v="heading" c={color.onForest} accessibilityRole="header">Browse by category</T>
                  <Pressable accessibilityRole="button" accessibilityLabel="All categories" onPress={allCategories} hitSlop={8} style={{ minHeight: 44, justifyContent: 'center' }}>
                    <T v="label" c={color.lime} style={{ textDecorationLine: 'underline' }}>All categories</T>
                  </Pressable>
                </View>
                {grid}
              </View>
            ) : null}
          </View>
        </View>

        <View style={[styles.body, wide && styles.bodyWide]}>
          {/* Phones: one scrolling rail of every category (the sheet lists them all too), so a result shows early. */}
          {!wide && !query && showCategories ? (
            <View style={{ gap: 4 }}>
              <SectionTitle title="Browse by category" action={categories.length ? 'All categories' : undefined} onAction={allCategories} />
              <CategoryRail categories={categories} loading={!data && loading} selected={category} onSelect={name => setCategory(category === name ? null : name)} />
            </View>
          ) : null}

          <View style={{ gap: space.md }} onLayout={onList}>
            {/* The view switch is the results heading: each side carries its own count, so there is no extra title row. */}
            <View style={{ maxWidth: 420 }}>
              <Segmented label={filters.length ? 'Matching results: show services or companies' : 'Results: show services or companies'} value={view} onChange={setView}
                options={[
                  { value: 'services', label: data ? `Services · ${data.services.length}` : 'Services' },
                  { value: 'companies', label: data ? `Companies · ${companies.length}` : 'Companies' },
                ]} />
            </View>
            {filters.length ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, alignItems: 'center' }}>
                {filters.map(f => <Chip key={f.key} label={f.label} selected onRemove={f.clear} />)}
                <Pressable accessibilityRole="button" accessibilityLabel="Clear all filters" onPress={clearAll} hitSlop={8} style={{ minHeight: 44, justifyContent: 'center' }}>
                  <T v="label" c={color.forest} style={{ textDecorationLine: 'underline' }}>Clear all</T>
                </Pressable>
              </View>
            ) : null}
            {mode === 'remote' && area ? <T v="caption" c={color.muted}>Remote services are shown for every area.</T> : null}
            {error ? <Notice tone="error" title="Services couldn’t be loaded" body={data ? 'Showing the last results we had.' : error.message} action="Try again" onAction={reload} /> : null}
            {!data && loading ? (
              <View style={styles.results}>{[0, 1, 2].map(i => <Skeleton key={i} width={cardW} height={cols > 1 ? 232 : 104} style={{ borderRadius: radius.lg }} />)}</View>
            ) : data && data.services.length ? (
              view === 'companies' ? (
                <View style={{ gap: space.md }}>
                  {/* Phones: the switch already shows both counts, so the sentence is wide-screen only. */}
                  {wide ? <T v="caption" c={color.muted}>{`${countLabel(companies.length, 'company', 'companies')} with ${countLabel(data.services.length, 'matching service')}`}</T> : null}
                  <View style={styles.results}>{companies.map(g => <CompanyCard key={g.companyId} company={g} width={cardW} />)}</View>
                </View>
              ) : (
                <View style={styles.results}>{data.services.map(s => <ServiceCard key={s.id} service={s} layout={cols > 1 ? 'tile' : 'row'} width={cardW} />)}</View>
              )
            ) : data && data.total === 0 ? (
              <StateView art="state-work" title="No published services are available yet" body="Check back soon as companies publish their services." />
            ) : data ? (
              <StateView art="state-search" title={view === 'companies' ? 'No companies match' : 'No services match'} body={`Nothing matches ${filters.map(f => f.label).join(' + ')}. Try fewer filters or another word.`}
                action="Clear all filters" onAction={clearAll} secondary="Ask Paid to find a company" onSecondary={() => router.push('/request/assisted')} />
            ) : null}
          </View>
        </View>
      </Page>

      <Sheet visible={sheet === 'area'} title="Where do you need it?" note="Companies list the areas they cover. Remote services work anywhere." onClose={() => setSheet(null)}>
        {[null, ...areas].map(a => <Option key={a || 'all'} icon="pin" label={a || 'All of Abu Dhabi'} selected={area === a} onPress={() => { setArea(a); setSheet(null); }} />)}
      </Sheet>
      <Sheet visible={sheet === 'mode'} title="Where should the work happen?" onClose={() => setSheet(null)}>
        {MODE_OPTIONS.map(o => <Option key={o.value} icon={o.icon} label={o.label} help={o.help} selected={mode === o.value} onPress={() => { setMode(o.value); setSheet(null); }} />)}
      </Sheet>
      <Sheet visible={sheet === 'categories'} title="All categories" onClose={() => setSheet(null)}>
        <Option icon="services" label="All categories" selected={!category} onPress={() => { setCategory(null); setSheet(null); }} />
        {categories.map(c => (
          <Pressable key={c.name} accessibilityRole="radio" {...checkedProps(category === c.name)} accessibilityLabel={`${c.name}, ${c.count} ${c.count === 1 ? 'service' : 'services'}`}
            onPress={() => { setCategory(c.name); setSheet(null); }} style={[styles.option, category === c.name && styles.optionOn]}>
            <Art id={artFor(c.name)} size={44} rounded={10} />
            <View style={{ flex: 1 }}><T v="bodyStrong">{c.name}</T><T v="caption" c={color.muted}>{`${c.count} ${c.count === 1 ? 'service' : 'services'}`}</T></View>
            {category === c.name ? <Icon name="check" color={color.forest} /> : null}
          </Pressable>
        ))}
      </Sheet>
    </View>
  );
}

/** The assisted route, kept beside search: Paid finds a company when nothing listed fits. */
function AskPaid({ compact }: { compact: boolean }) {
  // Phones: one short secondary row (same route); wide screens keep the two-line card.
  if (compact) {
    return (
      <Pressable accessibilityRole="button" accessibilityLabel="Can’t find what you need? Ask Paid to find a company" onPress={() => router.push('/request/assisted')}
        style={({ pressed }) => [styles.askCompact, { opacity: pressed ? 0.85 : 1 }]}>
        <Icon name="sparkle" size={16} color={color.lime} strokeWidth={2} />
        <T v="label" c={color.onForest} numberOfLines={2} style={{ flex: 1 }}>Can’t find it? <T v="label" c={color.lime}>Ask Paid</T></T>
        <Icon name="chevron" size={16} color={color.lime} />
      </Pressable>
    );
  }
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="Can’t find what you need? Ask Paid to find a company" onPress={() => router.push('/request/assisted')}
      style={({ pressed }) => [styles.ask, { opacity: pressed ? 0.9 : 1 }]}>
      <View style={styles.askIcon}><Icon name="sparkle" size={18} color={color.forest} strokeWidth={2} /></View>
      <View style={{ flex: 1 }}>
        <T v="bodyStrong" c={color.forest}>Can’t find what you need?</T>
        <T v="caption" c={color.forest}>Describe it and Paid will find a suitable company.</T>
      </View>
      <Icon name="chevron" size={18} color={color.forest} />
    </Pressable>
  );
}

/**
 * Area and work-mode choices share one row while both full labels fit; when enlarged text (or a long area name)
 * makes them wider than the row, each takes its own row (the row wraps), so the names stay complete.
 */
function ContextButton({ icon, label, a11y, onPress, active }: { icon: IconName; label: string; a11y: string; onPress: () => void; active?: boolean }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={a11y} onPress={onPress}
      style={({ pressed }) => [styles.context, active && { backgroundColor: color.lime }, { opacity: pressed ? 0.8 : 1 }]}>
      <Icon name={icon} size={16} color={active ? color.forest : color.lime} />
      <T v="label" c={active ? color.forest : color.onForest} numberOfLines={1}>{label}</T>
      <Icon name="chevron" size={14} color={active ? color.forest : color.onForestMuted} />
    </Pressable>
  );
}

/**
 * Illustrated category tiles in a tidy grid; the real category names and counts come from the catalog.
 * `compact` (phones): at most two rows of shortcuts with no visible counts, so a service is still in
 * the first viewport; the "All categories" sheet lists every category.
 */
function CategoryGrid({ categories, loading, selected, onSelect, width, onLayout, compact }: { categories: Category[]; loading: boolean; selected: string | null; onSelect: (name: string) => void; width: number; onLayout: (e: LayoutChangeEvent) => void; compact: boolean }) {
  const n = categories.length || 6;
  const cols = compact ? Math.max(2, Math.floor(((width || 320) + GAP) / (TILE_MIN + GAP))) : columnsFor(width || 320, n);
  const shown = compact ? categories.slice(0, cols * 2) : categories;
  const tile = width ? Math.floor((width - GAP * (cols - 1)) / cols) : 0;
  return (
    <View onLayout={onLayout} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: GAP }}>
      {!tile ? null : loading && !categories.length
        ? Array.from({ length: compact ? cols * 2 : n }, (_, i) => <Skeleton key={i} width={tile} height={compact ? 96 : Math.round(tile * 0.95)} style={{ borderRadius: radius.lg }} />)
        : shown.map(c => <CategoryTile key={c.name} name={c.name} count={c.count} width={tile} selected={selected === c.name} onPress={() => onSelect(c.name)} compact={compact} />)}
    </View>
  );
}
/**
 * Phones: every real category in one horizontally scrolling row of illustrated tiles
 * (nothing hidden; the "All categories" sheet lists them too). Tiles stay well above 44px.
 */
function CategoryRail({ categories, loading, selected, onSelect }: { categories: Category[]; loading: boolean; selected: string | null; onSelect: (name: string) => void }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.rail} accessibilityLabel="Categories"
      contentContainerStyle={{ gap: GAP, paddingHorizontal: space.lg, paddingVertical: 4 }}>
      {loading && !categories.length
        ? Array.from({ length: 4 }, (_, i) => <Skeleton key={i} width={104} height={84} style={{ borderRadius: radius.lg }} />)
        : categories.map(c => {
          const on = selected === c.name;
          return (
            <Pressable key={c.name} onPress={() => onSelect(c.name)} accessibilityRole="button" {...pressedProps(on)}
              accessibilityLabel={`${c.name}, ${c.count} ${c.count === 1 ? 'service' : 'services'}`}
              style={({ pressed }) => [styles.railTile, { borderColor: on ? color.forest : 'transparent', transform: [{ scale: pressed ? 0.97 : 1 }] }]}>
              <Art id={artFor(c.name)} size={48} rounded={12} />
              {/* No line cap: the full name wraps at word boundaries (13/18, the caption line height, so glyphs fit the line box), and the tile widens for a long word at enlarged text. */}
              <T v="label" style={{ textAlign: 'center', fontSize: 13, lineHeight: 18, maxWidth: 182 }}>{c.name}</T>
              {on ? <View style={styles.tick}><Icon name="check" size={12} color={color.forest} strokeWidth={2.6} /></View> : null}
            </Pressable>
          );
        })}
    </ScrollView>
  );
}

function CategoryTile({ name, count, width, selected, onPress, compact }: { name: string; count: number; width: number; selected: boolean; onPress: () => void; compact: boolean }) {
  const art = Math.round(compact ? Math.min(72, Math.max(44, width * 0.48)) : Math.min(76, Math.max(52, width * 0.46)));
  return (
    // The computed column width is the tile's basis; its minimum is its own content, so at ordinary text the grid keeps
    // its columns, while at enlarged text a tile holding a long word widens and the row reflows instead of clipping.
    <Pressable onPress={onPress} accessibilityRole="button" {...pressedProps(selected)} accessibilityLabel={`${name}, ${count} ${count === 1 ? 'service' : 'services'}`}
      style={({ pressed }) => [styles.tile, compact && styles.tileCompact, { flexBasis: width, minWidth: 'auto', borderColor: selected ? color.forest : 'transparent', transform: [{ scale: pressed ? 0.97 : 1 }] }]}>
      <Art id={artFor(name)} size={art} rounded={compact ? 12 : 14} />
      <T v="label" style={{ textAlign: 'center', fontSize: 13, lineHeight: 18 }}>{name}</T>
      {compact ? null : <T v="tiny" c={color.muted}>{`${count} ${count === 1 ? 'service' : 'services'}`}</T>}
      {selected ? <View style={styles.tick}><Icon name="check" size={12} color={color.forest} strokeWidth={2.6} /></View> : null}
    </Pressable>
  );
}

function Sheet({ visible, title, note, onClose, children }: React.PropsWithChildren<{ visible: boolean; title: string; note?: string; onClose: () => void }>) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.scrim} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" />
      <View style={[styles.sheet, { paddingBottom: insets.bottom + space.lg }]}>
        <T v="heading" accessibilityRole="header">{title}</T>
        {note ? <T v="caption" c={color.muted}>{note}</T> : null}
        <ScrollView style={{ maxHeight: 420 }} contentContainerStyle={{ gap: space.sm, paddingVertical: space.md }}>{children}</ScrollView>
        <Button title="Done" kind="secondary" onPress={onClose} />
      </View>
    </Modal>
  );
}
function Option({ icon, label, help, selected, onPress }: { icon: IconName; label: string; help?: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="radio" {...checkedProps(selected)} accessibilityLabel={help ? `${label}. ${help}` : label} onPress={onPress} style={[styles.option, selected && styles.optionOn]}>
      <Icon name={icon} size={20} color={color.forest} />
      <View style={{ flex: 1 }}><T v="bodyStrong">{label}</T>{help ? <T v="caption" c={color.muted}>{help}</T> : null}</View>
      {selected ? <Icon name="check" color={color.forest} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  header: { backgroundColor: color.header, paddingHorizontal: space.lg, paddingBottom: space.lg, borderBottomLeftRadius: radius.xl, borderBottomRightRadius: radius.xl },
  // Wide: a full-bleed band with search on the left and the category grid on the right.
  headerWide: { paddingHorizontal: space.xxl, paddingBottom: space.xxxl, borderBottomLeftRadius: 0, borderBottomRightRadius: 0 },
  headerInner: { width: '100%', maxWidth: CONTENT_MAX - space.lg * 2, alignSelf: 'center' },
  headerRow: { maxWidth: WIDE_MAX - space.xxl * 2, flexDirection: 'row', gap: 48, alignItems: 'flex-start' },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 44 },
  signIn: { minHeight: 44, paddingHorizontal: 16, borderRadius: radius.pill, backgroundColor: color.lime, justifyContent: 'center' },
  // A real 44×44 target inside the 56px search pill; the negative margin keeps the icon where it sat.
  clearSearch: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginRight: -10 },
  search: { flexDirection: 'row', alignItems: 'center', gap: space.sm, backgroundColor: color.surface, borderRadius: radius.pill, paddingHorizontal: space.lg, minHeight: 56, ...shadow.raised },
  searchInput: { ...type.body, flex: 1, color: color.ink, paddingVertical: 12, outlineStyle: 'none' } as any,
  contextRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  // Equal halves while both fit (basis 0); never narrower than the full label (minWidth auto), so the row wraps instead of truncating.
  context: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 'auto', flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, paddingHorizontal: 12, borderRadius: radius.pill, backgroundColor: 'rgba(255,255,255,0.12)' },
  ask: { flexDirection: 'row', alignItems: 'center', gap: space.md, backgroundColor: color.lime, borderRadius: radius.lg, paddingVertical: 12, paddingHorizontal: space.md },
  askCompact: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 44, paddingHorizontal: 12, borderRadius: radius.pill, borderWidth: 1, borderColor: 'rgba(209,244,91,0.45)' },
  rail: { marginHorizontal: -space.lg },
  railTile: { minWidth: 104, backgroundColor: color.surface, borderRadius: radius.lg, paddingVertical: 8, paddingHorizontal: 6, gap: 4, alignItems: 'center', borderWidth: 2, ...shadow.card },
  askIcon: { width: 36, height: 36, borderRadius: 18, backgroundColor: color.surface, alignItems: 'center', justifyContent: 'center' },
  body: { width: '100%', maxWidth: CONTENT_MAX, alignSelf: 'center', padding: space.lg, gap: space.lg },
  bodyWide: { maxWidth: WIDE_MAX, paddingHorizontal: space.xxl, paddingTop: space.xxl, gap: space.xxl },
  results: { flexDirection: 'row', flexWrap: 'wrap', gap: space.lg },
  tile: { backgroundColor: color.surface, borderRadius: radius.lg, paddingVertical: 12, paddingHorizontal: 6, gap: 6, alignItems: 'center', borderWidth: 2, ...shadow.card },
  tileCompact: { paddingVertical: 8, paddingHorizontal: 6, gap: 4 },
  tick: { position: 'absolute', top: 8, right: 8, width: 20, height: 20, borderRadius: 10, backgroundColor: color.lime, alignItems: 'center', justifyContent: 'center' },
  scrim: { flex: 1, backgroundColor: 'rgba(16,55,47,0.35)' },
  sheet: { backgroundColor: color.surface, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, padding: space.xl, gap: space.sm, width: '100%', maxWidth: CONTENT_MAX, alignSelf: 'center' },
  option: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 56, paddingHorizontal: space.md, paddingVertical: space.sm, borderRadius: radius.md, borderWidth: 1.5, borderColor: color.line },
  optionOn: { borderColor: color.forest, backgroundColor: color.limeSoft },
});
