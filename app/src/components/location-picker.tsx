import { ReactNode, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';

import { C, F, R, S } from '@/constants/theme';
import { api, useApi } from '@/lib/api';
import { title } from '@/lib/format';
import type { Place } from '@/lib/types';

import { Chip, Row, T } from './ui';
import { t } from '@/lib/i18n';

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** One search box for everything: typing a province or canton offers it as a place (accent-insensitive);
 *  anything else searches code, parish, address and description. `right` sits beside the input (Filters). */
export function SearchBox({ q, onQ, province, canton, onPlace, right }: {
  q: string; onQ: (q: string) => void; province?: string; canton?: string;
  onPlace: (province?: string, canton?: string) => void; right?: ReactNode;
}) {
  const { width } = useWindowDimensions();
  const places = useApi(() => api.places(), 'places');
  const [focused, setFocused] = useState(false);
  const blurTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const all = useMemo(() => places.data ?? [], [places.data]);

  const provinces = useMemo(() => all.filter((p) => !p.canton).sort((a, b) => a.province.localeCompare(b.province)), [all]);
  const cantons = useMemo(() => all.filter((p) => p.canton && p.province === province).sort((a, b) => b.n - a.n), [all, province]);
  const hits = useMemo(() => {
    const k = fold(q.trim());
    if (k.length < 2) return [];
    const score = (p: Place) => { const n = fold(p.canton ?? p.province); return n.startsWith(k) ? 0 : n.includes(k) ? 1 : 2; };
    return all.filter((p) => score(p) < 2)
      .sort((a, b) => score(a) - score(b) || Number(!!a.canton) - Number(!!b.canton) || b.n - a.n)
      .slice(0, 5);
  }, [all, q]);

  const pick = (p?: string, c?: string) => { onPlace(p, c); onQ(''); setFocused(false); };
  const n = province ? (all.find((p) => p.province === province && (canton ? p.canton === canton : !p.canton))?.n ?? 0) : 0;
  const browsing = focused && !q.trim() && !province;  // empty box: offer the provinces

  return (
    <View style={{ gap: S.sm }}>
      <Row gap={S.sm}>
        <TextInput value={q} onChangeText={onQ}
          placeholder={width < 460 ? t('Place, code, address…') : t('Search a place, code, address…')}
          accessibilityLabel={t('Search a place, code, address…')}
          placeholderTextColor={C.inkFaint}
          onFocus={() => { if (blurTimer.current) clearTimeout(blurTimer.current); setFocused(true); }}
          onBlur={() => { blurTimer.current = setTimeout(() => setFocused(false), 200); }}
          onSubmitEditing={() => { const h = hits[0]; if (h && fold(h.canton ?? h.province) === fold(q.trim())) pick(h.province, h.canton ?? undefined); }}
          style={[styles.input, focused && styles.inputFocus]} autoCorrect={false} returnKeyType="search" />
        {right}
      </Row>

      {focused && hits.length > 0 && (
        <View style={styles.list}>
          {hits.map((h) => (
            <Pressable key={`${h.province}|${h.canton ?? ''}`} accessibilityRole="button"
              onPress={() => pick(h.province, h.canton ?? undefined)}
              style={({ hovered }: any) => StyleSheet.flatten([styles.hit, hovered && { backgroundColor: C.paperDeep }])}>
              <View style={{ flex: 1 }}>
                <T variant="bodyMed">{title(h.canton ?? h.province)}</T>
                <T variant="small">{h.canton ? t('Canton in {p}', { p: title(h.province) }) : t('Whole province')}</T>
              </View>
              <T style={styles.count}>{h.n}</T>
            </Pressable>
          ))}
        </View>
      )}

      {browsing && (
        <Row wrap gap={6}>
          {provinces.map((p) => <Chip key={p.province} label={title(p.province)} count={p.n} onPress={() => pick(p.province)} />)}
        </Row>
      )}

      {province && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, alignItems: 'center' }}>
          <Pressable onPress={() => pick(undefined, undefined)} accessibilityRole="button" style={styles.current} accessibilityLabel={t('Clear location')}>
            <T style={styles.currentText}>{canton ? `${title(canton)}, ${title(province)}` : title(province)} · {t('{n} upcoming', { n })}  ✕</T>
          </Pressable>
          {cantons.length > 1 && <Chip label={t('All of {p}', { p: title(province) })} active={!canton} onPress={() => onPlace(province, undefined)} />}
          {cantons.length > 1 && cantons.map((c) => <Chip key={c.canton!} label={title(c.canton!)} count={c.n} active={canton === c.canton} onPress={() => onPlace(province, c.canton!)} />)}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  current: { flexDirection: 'row', backgroundColor: C.ink, paddingHorizontal: 12, paddingVertical: 6, borderRadius: R.sm },
  currentText: { fontFamily: F.bodySemi, fontSize: 14, color: C.paper },
  input: { flex: 1, minWidth: 0, fontFamily: F.body, fontSize: 16, color: C.ink, borderWidth: 1.5, borderColor: C.rule, borderRadius: R.md, paddingHorizontal: 14, paddingVertical: 11, backgroundColor: C.card, outlineStyle: 'none' } as any,
  inputFocus: { borderColor: C.accent },
  list: { borderWidth: 1, borderColor: C.rule, borderRadius: R.md, overflow: 'hidden', backgroundColor: C.card },
  hit: { flexDirection: 'row', alignItems: 'center', gap: S.md, paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: C.rule, backgroundColor: C.card },
  count: { fontFamily: F.monoBold, fontSize: 14, color: C.inkSoft },
});
