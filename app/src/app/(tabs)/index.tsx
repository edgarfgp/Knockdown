import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';

import { BoardMap } from '@/components/board-map';
import { LocationPicker } from '@/components/location-picker';
import { LotCard } from '@/components/lot-card';
import { Button, Chip, Empty, ErrorBox, Eyebrow, Loading, Row, Screen, T } from '@/components/ui';
import { C, F, MaxWidth, R, S } from '@/constants/theme';
import { api, useApi } from '@/lib/api';
import { shortDate, TYPE_LABEL } from '@/lib/format';
import type { Filters, Lot } from '@/lib/types';

const SORTS = [
  ['score', 'Best score'], ['profit', 'Upside'], ['discount', 'Discount'], ['price', 'Cheapest'], ['date', 'Soonest'], ['newest', 'Newest'],
] as const;
const PAGE = 36;

export default function Board() {
  const params = useLocalSearchParams<{ scenario?: string }>();
  const { width } = useWindowDimensions();
  const [filters, setFilters] = useState<Filters>({ verdict: 'BID' });
  const [sort, setSort] = useState('score');
  const [q, setQ] = useState('');
  const [items, setItems] = useState<Lot[]>([]);
  const [total, setTotal] = useState(0);
  const [more, setMore] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [activeScenario, setActiveScenario] = useState<string | null>(null);
  const [view, setView] = useState<'list' | 'map'>('list');

  const facets = useApi(() => api.facets(), 'facets');
  const scenarios = useApi(() => api.scenarios(), 'scenarios');

  // apply ?scenario=id from the Scenarios tab
  useEffect(() => {
    const s = scenarios.data?.find((x) => x.id === params.scenario);
    // syncing from the URL param (external state), not deriving: an effect is the right place
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (s) { setFilters(s.filters); setSort(s.sort); setActiveScenario(s.id); }
  }, [params.scenario, scenarios.data]);

  // debounce search text into filters
  useEffect(() => {
    const t = setTimeout(() => setFilters((f) => (f.q === (q || undefined) ? f : { ...f, q: q || undefined })), 300);
    return () => clearTimeout(t);
  }, [q]);

  const lots = useApi(async () => {
    const r = await api.lots({ ...filters, sort, limit: PAGE, offset: 0 });
    setItems(r.items); setTotal(r.total);
    return r;
  }, JSON.stringify([filters, sort]));

  const loadMore = async () => {
    if (more || items.length >= total) return;
    setMore(true);
    try {
      const r = await api.lots({ ...filters, sort, limit: PAGE, offset: items.length });
      setItems((cur) => [...cur, ...r.items]);
    } finally { setMore(false); }
  };

  const set = (patch: Partial<Filters>) => { setActiveScenario(null); setFilters((f) => ({ ...f, ...patch })); };
  const toggle = (k: keyof Filters, v: any) => set({ [k]: filters[k] === v ? undefined : v } as Partial<Filters>);

  const cols = width >= 1100 ? 3 : width >= 700 ? 2 : 1;
  const gap = S.md;
  const inner = Math.min(width, MaxWidth) - S.lg * 2;
  const cardW = cols === 1 ? inner : (inner - gap * (cols - 1)) / cols;

  const sync = facets.data?.last_sync;
  const activeCount = Object.entries(filters).filter(([k, v]) => !['q', 'province', 'canton'].includes(k) && v !== undefined && v !== false && v !== '').length;
  const totals = useMemo(() => facets.data?.sources.reduce((a, s) => a + s.n, 0) ?? 0, [facets.data]);

  const saveScenario = async () => {
    const name = globalThis.prompt?.('Name this scenario') ?? `Scenario ${new Date().toLocaleDateString()}`;
    if (!name) return;
    await api.createScenario({ name, filters, sort });
    scenarios.refetch();
  };

  return (
    <Screen onEndReached={view === 'list' ? loadMore : undefined}>
      {/* masthead */}
      <View style={styles.mast}>
        <View style={{ flex: 1, minWidth: 260, gap: 6 }}>
          <Eyebrow>Live board · {sync ? `synced ${shortDate(sync.updated_at)}` : 'not synced yet'}</Eyebrow>
          <T variant="display">{total.toLocaleString('en-US')} <T variant="display" style={{ color: C.inkFaint }}>lots</T></T>
          <T variant="small">{totals.toLocaleString('en-US')} upcoming auctions across {facets.data?.sources.length ?? 0} sources. Filtered by your current view.</T>
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ alignSelf: 'flex-end', maxWidth: '100%' }} contentContainerStyle={{ gap: 6 }}>
          {facets.data?.sources.map((s) => {
            const on = filters.source === s.source && filters.institution === (s.institution ?? undefined);
            return (
              <Chip key={s.source + s.institution} label={s.institution ?? s.source} count={s.n} active={on}
                onPress={() => set(on ? { source: undefined, institution: undefined } : { source: s.source, institution: s.institution ?? undefined })} />
            );
          })}
        </ScrollView>
      </View>

      {/* scenario strip */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
        {scenarios.data?.map((s) => (
          <Chip key={s.id} label={s.name} count={s.count} tone="bid" active={activeScenario === s.id}
            onPress={() => { setFilters(s.filters); setSort(s.sort); setActiveScenario(s.id); router.setParams({ scenario: s.id }); }} />
        ))}
      </ScrollView>

      <LocationPicker province={filters.province} canton={filters.canton} onChange={(province, canton) => set({ province, canton })} />

      {/* search + filters */}
      <View style={styles.panel}>
        <Row gap={S.sm}>
          <TextInput value={q} onChangeText={setQ} placeholder="Search code, parish, address, description…" placeholderTextColor={C.inkFaint} style={styles.search} />
          <Pressable onPress={() => setShowFilters((x) => !x)} style={styles.filterBtn}>
            <T style={{ fontFamily: F.bodySemi, color: C.ink }}>{showFilters ? 'Hide filters' : `Filters${activeCount ? ` · ${activeCount}` : ''}`}</T>
          </Pressable>
        </Row>
        {showFilters && (
          <View style={{ gap: S.md }}>
            <FilterRow label="Verdict">
              <Chip label="Worth bidding" active={filters.verdict === 'BID'} onPress={() => toggle('verdict', 'BID')} />
              <Chip label="Pass" active={filters.verdict === 'PASS'} onPress={() => toggle('verdict', 'PASS')} />
              <Chip label="No red flags" active={!!filters.no_flags} onPress={() => set({ no_flags: !filters.no_flags })} />
              <Chip label="Instalments OK" active={!!filters.instalments} onPress={() => set({ instalments: !filters.instalments })} />
              <Chip label="Foreigner can buy" active={!!filters.foreign_ok} onPress={() => set({ foreign_ok: !filters.foreign_ok })} />
              <Chip label="Size known" active={!!filters.size_known} onPress={() => set({ size_known: !filters.size_known })} />
            </FilterRow>
            <FilterRow label="Type">
              {facets.data?.types.map((t) => (
                <Chip key={t.type_group} label={TYPE_LABEL[t.type_group] ?? t.type_group} count={t.n}
                  active={filters.type_group === t.type_group} onPress={() => toggle('type_group', t.type_group)} />
              ))}
            </FilterRow>
            <FilterRow label="Max price">
              {[15000, 30000, 50000, 100000].map((p) => (
                <Chip key={p} label={`≤ $${p / 1000}k`} active={filters.max_price === p} onPress={() => toggle('max_price', p)} />
              ))}
              <Chip label="Discounted only" active={filters.max_base_pct === 99} onPress={() => toggle('max_base_pct', 99)} />
              <Chip label="Next 14 days" active={filters.days === 14} onPress={() => toggle('days', 14)} />
            </FilterRow>
          </View>
        )}
        <Row wrap gap={6} style={{ justifyContent: 'space-between' }}>
          <Row wrap gap={6} style={{ flexShrink: 1 }}>
            <Eyebrow>Sort</Eyebrow>
            {SORTS.map(([k, l]) => <Chip key={k} label={l} active={sort === k} onPress={() => setSort(k)} />)}
          </Row>
          <Row gap={6}>
            <Button kind="ghost" label="Reset" onPress={() => { setFilters({}); setQ(''); setActiveScenario(null); }} />
            <Button kind="ghost" label="Save as scenario" onPress={saveScenario} />
          </Row>
        </Row>
      </View>

      <Row gap={6} style={{ alignItems: 'center' }}>
        <Chip label="List" active={view === 'list'} onPress={() => setView('list')} />
        <Chip label="Map" active={view === 'map'} onPress={() => setView('map')} />
      </Row>

      {view === 'map' ? <BoardMap filters={filters} />
        : lots.error ? <ErrorBox error={lots.error} onRetry={lots.refetch} />
        : lots.loading && !items.length ? <Loading />
        : !items.length ? <Empty title="Nothing matches" body="Loosen a filter or reset the view." />
        : (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap }}>
            {items.map((l) => <LotCard key={l.id} lot={l} width={cardW} />)}
          </View>
        )}
      {view === 'list' && items.length > 0 && items.length < total && (
        <View style={{ alignItems: 'center' }}>
          <Button kind="ghost" label={more ? 'Loading…' : `Load more (${total - items.length} left)`} onPress={loadMore} />
        </View>
      )}
    </Screen>
  );
}

function FilterRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View style={{ gap: 6 }}>
      <Eyebrow>{label}</Eyebrow>
      <Row wrap gap={6}>{children}</Row>
    </View>
  );
}

const styles = StyleSheet.create({
  mast: { flexDirection: 'row', flexWrap: 'wrap', gap: S.lg, justifyContent: 'space-between', borderBottomWidth: 3, borderBottomColor: C.ink, paddingBottom: S.lg },
  panel: { gap: S.md, backgroundColor: C.card, borderWidth: 1, borderColor: C.rule, borderRadius: R.lg, padding: S.md },
  search: { flex: 1, fontFamily: F.body, fontSize: 16, color: C.ink, borderWidth: 1, borderColor: C.rule, borderRadius: R.sm, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: C.paper, outlineStyle: 'none' } as any,
  filterBtn: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: R.sm, borderWidth: 1, borderColor: C.ink },
});
