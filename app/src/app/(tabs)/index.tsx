import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';

import { BoardMap } from '@/components/board-map';
import { SearchBox } from '@/components/location-picker';
import { LotCard } from '@/components/lot-card';
import { Button, Chip, Empty, ErrorBox, Eyebrow, Loading, Row, Screen, T } from '@/components/ui';
import { C, F, MaxWidth, R, S } from '@/constants/theme';
import { api, useApi } from '@/lib/api';
import { shortDate, TYPE_LABEL } from '@/lib/format';
import type { Filters, Lot } from '@/lib/types';
import { t } from '@/lib/i18n';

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
  const counts = useApi(() => api.counts(filters), JSON.stringify(filters));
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
  const activeCount = Object.entries(filters).filter(([k, v]) => !['q', 'province', 'canton', 'institution'].includes(k) && v !== undefined && v !== false && v !== '').length;
  const totals = useMemo(() => facets.data?.sources.reduce((a, s) => a + s.n, 0) ?? 0, [facets.data]);

  const saveScenario = async () => {
    const name = globalThis.prompt?.(t('Name this scenario')) ?? `${t('Scenario')} ${new Date().toLocaleDateString()}`;
    if (!name) return;
    await api.createScenario({ name, filters, sort });
    scenarios.refetch();
  };

  return (
    <Screen onEndReached={view === 'list' ? loadMore : undefined}>
      {/* masthead */}
      <View style={styles.mast}>
        <Eyebrow>{t('Live board')} · {sync ? t('synced {d}', { d: shortDate(sync.updated_at) }) : t('not synced yet')}</Eyebrow>
        <T variant="display">{total.toLocaleString('en-US')} <T variant="display" style={{ color: C.inkFaint }}>{t('lots')}</T></T>
        <T variant="small">{t('of {n} upcoming auctions from the courts, BIESS and CFN', { n: totals.toLocaleString('en-US') })}</T>
        {(facets.data?.new_lots ?? 0) > 0 && (
          <Pressable onPress={() => set({ fresh: !filters.fresh })} hitSlop={6} style={styles.freshRow}>
            <View style={styles.freshDot} />
            <T variant="small" style={{ color: C.ink }}>
              {filters.fresh
                ? t('Showing new lots only · show all')
                : t('{n} new since the previous refresh · show only these', { n: facets.data!.new_lots })}
            </T>
          </Pressable>
        )}
      </View>

      {/* scenario strip */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
        {scenarios.data?.map((s) => (
          <Chip key={s.id} label={t(s.name)} count={s.count} tone="bid" active={activeScenario === s.id}
            onPress={() => { setFilters(s.filters); setSort(s.sort); setActiveScenario(s.id); router.setParams({ scenario: s.id }); }} />
        ))}
      </ScrollView>

      {/* one box: places, codes, addresses; then filters */}
      <View style={styles.panel}>
        <SearchBox q={q} onQ={setQ} province={filters.province} canton={filters.canton}
          onPlace={(province, canton) => set({ province, canton })}
          right={(
            <Pressable onPress={() => setShowFilters((x) => !x)} style={styles.filterBtn}>
              <T style={{ fontFamily: F.bodySemi, color: C.ink }}>{showFilters ? t('Hide filters') : `${t('Filters')}${activeCount ? ` · ${activeCount}` : ''}`}</T>
            </Pressable>
          )} />
        {showFilters && (
          <View style={{ gap: S.md }}>
            <FilterRow label={t('Sort by')}>
              {SORTS.map(([k, l]) => <Chip key={k} label={t(l)} active={sort === k} onPress={() => setSort(k)} />)}
            </FilterRow>
            <FilterRow label={t('Verdict')}>
              <Chip label={t('Worth bidding')} active={filters.verdict === 'BID'} onPress={() => toggle('verdict', 'BID')} />
              <Chip label={t('Pass')} active={filters.verdict === 'PASS'} onPress={() => toggle('verdict', 'PASS')} />
              <Chip label={t('No red flags')} active={!!filters.no_flags} onPress={() => set({ no_flags: !filters.no_flags })} />
              <Chip label={t('Instalments OK')} active={!!filters.instalments} onPress={() => set({ instalments: !filters.instalments })} />
              <Chip label={t('Foreigner can buy')} active={!!filters.foreign_ok} onPress={() => set({ foreign_ok: !filters.foreign_ok })} />
              <Chip label={t('Size known')} active={!!filters.size_known} onPress={() => set({ size_known: !filters.size_known })} />
              <Chip label={t('New only')} active={!!filters.fresh} onPress={() => set({ fresh: !filters.fresh })} />
            </FilterRow>
            <FilterRow label={t('Type')}>
              {facets.data?.types.map((t) => (
                <Chip key={t.type_group} label={TYPE_LABEL[t.type_group] ?? t.type_group} count={counts.data?.types.get(t.type_group) ?? 0}
                  active={filters.type_group === t.type_group} onPress={() => toggle('type_group', t.type_group)} />
              ))}
            </FilterRow>
            <FilterRow label={t('Price and timing')}>
              {[15000, 30000, 50000, 100000].map((p) => (
                <Chip key={p} label={`≤ $${p / 1000}k`} active={filters.max_price === p} onPress={() => toggle('max_price', p)} />
              ))}
              <Chip label={t('Discounted only')} active={filters.max_base_pct === 99} onPress={() => toggle('max_base_pct', 99)} />
              <Chip label={t('Next 14 days')} active={filters.days === 14} onPress={() => toggle('days', 14)} />
            </FilterRow>
            <FilterRow label={t('Source')}>
              {facets.data?.sources.map((src) => {
                const on = filters.source === src.source && filters.institution === (src.institution ?? undefined);
                return (
                  <Chip key={src.source + src.institution} label={src.institution ?? src.source} count={counts.data?.sources.get(`${src.source}|${src.institution ?? ''}`) ?? 0} active={on}
                    onPress={() => set(on ? { source: undefined, institution: undefined } : { source: src.source, institution: src.institution ?? undefined })} />
                );
              })}
            </FilterRow>
            <Row gap={6} wrap>
              <Button kind="ghost" label={t('Reset')} onPress={() => { setFilters({}); setQ(''); setSort('score'); setActiveScenario(null); }} />
              <Button kind="ghost" label={t('Save as scenario')} onPress={saveScenario} />
            </Row>
          </View>
        )}
      </View>

      <Row gap={6} style={{ alignItems: 'center' }}>
        <Chip label={t('List')} active={view === 'list'} onPress={() => setView('list')} />
        <Chip label={t('Map')} active={view === 'map'} onPress={() => setView('map')} />
        <View style={{ flex: 1 }} />
        {view === 'list' && (
          <Pressable onPress={() => setShowFilters(true)} hitSlop={8}>
            <T variant="small">{t('Sorted by')} <T variant="small" style={{ color: C.ink, fontFamily: F.bodySemi }}>{t(SORTS.find(([k]) => k === sort)?.[1] ?? '')}</T></T>
          </Pressable>
        )}
      </Row>

      {view === 'map' ? <BoardMap filters={filters} />
        : lots.error ? <ErrorBox error={lots.error} onRetry={lots.refetch} />
        : lots.loading && !items.length ? <Loading />
        : !items.length ? (
          <View style={{ alignItems: 'center', gap: S.sm }}>
            <Empty title={t('Nothing matches')} body={filters.verdict === 'BID'
              ? t('No lot here passes the “Worth bidding” check with your numbers. Lots marked Pass are still there.')
              : t('Loosen a filter or reset the view.')} />
            {filters.verdict === 'BID' && <Button kind="ghost" label={t('Show Pass lots too')} onPress={() => set({ verdict: undefined })} />}
          </View>
        )
        : (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap }}>
            {items.map((l) => <LotCard key={l.id} lot={l} width={cardW} />)}
          </View>
        )}
      {view === 'list' && items.length > 0 && items.length < total && (
        <View style={{ alignItems: 'center' }}>
          <Button kind="ghost" label={more ? t('Loading…') : t('Load more ({n} left)', { n: total - items.length })} onPress={loadMore} />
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
  freshRow: { flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'flex-start' },
  freshDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: C.accent },
  mast: { gap: 6, borderBottomWidth: 3, borderBottomColor: C.ink, paddingBottom: S.lg },
  panel: { gap: S.md, backgroundColor: C.card, borderWidth: 1, borderColor: C.rule, borderRadius: R.lg, padding: S.md },
  filterBtn: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: R.sm, borderWidth: 1, borderColor: C.ink },
});
