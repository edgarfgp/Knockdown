import { router } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { Empty, ErrorBox, Eyebrow, Loading, Row, Screen, T } from '@/components/ui';
import { C, F, R, S } from '@/constants/theme';
import { api, useApi } from '@/lib/api';
import { BUILT_IN_SCENARIOS as BUILT_IN } from '@/lib/static-backend';
import { title, TYPE_LABEL } from '@/lib/format';
import type { Filters } from '@/lib/types';
import { t } from '@/lib/i18n';

const SORT_LABEL: Record<string, string> = { score: 'best score', profit: 'upside', discount: 'discount', price: 'cheapest', date: 'soonest', newest: 'newest', ppm2: '$/m²' };

const tl = (k: string) => t(SORT_LABEL[k] ?? k);

function describe(f: Filters) {
  const parts: string[] = [];
  if (f.verdict === 'BID') parts.push(t('worth bidding'));
  if (f.type_group) parts.push(TYPE_LABEL[f.type_group] ?? f.type_group);
  if (f.province) parts.push(title(f.province) + (f.canton ? `/${title(f.canton)}` : ''));
  if (f.max_price) parts.push(`≤ $${(f.max_price / 1000).toFixed(0)}k`);
  if (f.max_base_pct) parts.push(t('base ≤ {n}%', { n: f.max_base_pct }));
  if (f.days) parts.push(t('next {n} days', { n: f.days }));
  if (f.no_flags) parts.push(t('no red flags'));
  if (f.instalments) parts.push(t('instalments'));
  if (f.fresh) parts.push(t('new only'));
  if (f.source) parts.push(f.source);
  if (f.q) parts.push(`“${f.q}”`);
  return parts.join(' · ') || t('everything');
}

export default function Scenarios() {
  const { data, error, loading, refetch } = useApi(() => api.scenarios(), 'scenarios');
  return (
    <Screen>
      <View style={styles.mast}>
        <Eyebrow>{t('Saved filters')}</Eyebrow>
        <T variant="display">{t('Scenarios')}</T>
        <T variant="small">{t('Each scenario is a lens on the board. Counts update with every daily sync. Save new ones from the board with “Save as scenario”.')}</T>
      </View>
      {error ? <ErrorBox error={error} onRetry={refetch} /> : loading && !data ? <Loading /> : !data?.length ? <Empty title={t('No scenarios')} /> : (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: S.md }}>
          {data.map((s, i) => (
            <Pressable key={s.id} onPress={() => router.navigate({ pathname: '/', params: { scenario: s.id } })}
              style={({ hovered }: any) => [styles.card, hovered && { borderColor: C.ink, transform: [{ translateY: -2 }] }]}>
              <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <T style={styles.idx}>{String(i + 1).padStart(2, '0')}</T>
                <T style={styles.count}>{s.count}</T>
              </Row>
              <T variant="h2">{t(s.name)}</T>
              {s.description ? <T variant="small">{t(s.description)}</T> : null}
              <View style={{ flex: 1 }} />
              <T style={styles.filters}>{describe(s.filters)} · {t('by')} {tl(s.sort)}</T>
              {!BUILT_IN.has(s.id) && (
                <Pressable onPress={async (e) => { e.stopPropagation?.(); await api.deleteScenario(s.id); refetch(); }}>
                  <T style={{ fontFamily: F.bodySemi, fontSize: 13, color: C.alert }}>{t('Delete')}</T>
                </Pressable>
              )}
            </Pressable>
          ))}
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  mast: { gap: 6, borderBottomWidth: 3, borderBottomColor: C.ink, paddingBottom: S.lg },
  card: { flexGrow: 1, flexBasis: 300, minHeight: 190, gap: S.sm, backgroundColor: C.card, borderWidth: 1, borderColor: C.rule, borderRadius: R.lg, padding: S.lg },
  idx: { fontFamily: F.mono, fontSize: 12, color: C.inkFaint },
  count: { fontFamily: F.display, fontSize: 34, color: C.bid, letterSpacing: -1, lineHeight: 36 },
  filters: { fontFamily: F.mono, fontSize: 11.5, color: C.inkSoft },
});
