import { useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { C, F, R, S } from '@/constants/theme';
import { api, useApi } from '@/lib/api';
import { title } from '@/lib/format';
import type { Place } from '@/lib/types';

import { Chip, Eyebrow, Row, T } from './ui';
import { t } from '@/lib/i18n';

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** "Where" control: type a province or canton (accent-insensitive), or pick from the list. */
export function LocationPicker({ province, canton, onChange }: {
  province?: string; canton?: string; onChange: (province?: string, canton?: string) => void;
}) {
  const places = useApi(() => api.places(), 'places');
  const [text, setText] = useState('');
  const [focused, setFocused] = useState(false);
  const blurTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const all = useMemo(() => places.data ?? [], [places.data]);

  const provinces = useMemo(() => all.filter((p) => !p.canton).sort((a, b) => a.province.localeCompare(b.province)), [all]);
  const cantons = useMemo(() => all.filter((p) => p.canton && p.province === province).sort((a, b) => b.n - a.n), [all, province]);
  const hits = useMemo(() => {
    const q = fold(text.trim());
    if (!q) return [];
    const score = (p: Place) => { const n = fold(p.canton ?? p.province); return n.startsWith(q) ? 0 : n.includes(q) ? 1 : 2; };
    return all.filter((p) => score(p) < 2)
      .sort((a, b) => score(a) - score(b) || Number(!!a.canton) - Number(!!b.canton) || b.n - a.n)
      .slice(0, 8);
  }, [all, text]);

  const pick = (p?: string, c?: string) => {
    onChange(p, c); setText(''); setFocused(false);
  };
  const open = focused || text.length > 0;
  const n = province ? (all.find((p) => p.province === province && (canton ? p.canton === canton : !p.canton))?.n ?? 0) : 0;

  return (
    <View style={styles.box}>
      <Row style={{ justifyContent: 'space-between', alignItems: 'center' }} wrap gap={S.sm}>
        <Eyebrow>{t('Where')}</Eyebrow>
        {province ? (
          <Pressable onPress={() => pick(undefined, undefined)} style={styles.current} accessibilityLabel={t('Clear location')}>
            <T style={styles.currentText}>{canton ? `${title(canton)}, ${title(province)}` : title(province)} · {t('{n} upcoming', { n })}</T>
            <T style={[styles.currentText, { opacity: 0.7 }]}>  ✕</T>
          </Pressable>
        ) : <T variant="small">{t('All of Ecuador')}</T>}
      </Row>

      <TextInput value={text} onChangeText={setText} placeholder={t('Type a province or canton, e.g. Loja')} placeholderTextColor={C.inkFaint}
        onFocus={() => { if (blurTimer.current) clearTimeout(blurTimer.current); setFocused(true); }}
        onBlur={() => { blurTimer.current = setTimeout(() => setFocused(false), 200); }}
        onSubmitEditing={() => { const h = hits[0]; if (h) pick(h.province, h.canton ?? undefined); }}
        style={styles.input} autoCorrect={false} returnKeyType="search" />

      {open && (text.trim() ? (
        hits.length ? (
          <View style={styles.list}>
            {hits.map((h) => (
              <Pressable key={`${h.province}|${h.canton ?? ''}`} onPress={() => pick(h.province, h.canton ?? undefined)}
                style={({ hovered }: any) => StyleSheet.flatten([styles.hit, hovered && { backgroundColor: C.paperDeep }])}>
                <View style={{ flex: 1 }}>
                  <T variant="bodyMed">{title(h.canton ?? h.province)}</T>
                  <T variant="small">{h.canton ? t('Canton in {p}', { p: title(h.province) }) : t('Whole province')}</T>
                </View>
                <T style={styles.count}>{h.n}</T>
              </Pressable>
            ))}
          </View>
        ) : <T variant="small">{t('No upcoming lots in a place called “{q}”.', { q: text.trim() })}</T>
      ) : (
        <Row wrap gap={6}>
          {provinces.map((p) => <Chip key={p.province} label={title(p.province)} count={p.n} active={province === p.province && !canton} onPress={() => pick(p.province)} />)}
        </Row>
      ))}

      {province && !open && cantons.length > 1 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
          <Chip label={t('All of {p}', { p: title(province) })} active={!canton} onPress={() => onChange(province, undefined)} />
          {cantons.map((c) => <Chip key={c.canton!} label={title(c.canton!)} count={c.n} active={canton === c.canton} onPress={() => onChange(province, c.canton!)} />)}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: S.sm, backgroundColor: C.card, borderWidth: 1, borderColor: C.rule, borderRadius: R.lg, padding: S.md },
  current: { flexDirection: 'row', backgroundColor: C.ink, paddingHorizontal: 12, paddingVertical: 6, borderRadius: R.sm },
  currentText: { fontFamily: F.bodySemi, fontSize: 14, color: C.paper },
  input: { fontFamily: F.body, fontSize: 16, color: C.ink, borderWidth: 1, borderColor: C.rule, borderRadius: R.sm, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: C.paper, outlineStyle: 'none' } as any,
  list: { borderWidth: 1, borderColor: C.rule, borderRadius: R.sm, overflow: 'hidden' },
  hit: { flexDirection: 'row', alignItems: 'center', gap: S.md, paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: C.rule, backgroundColor: C.paper },
  count: { fontFamily: F.monoBold, fontSize: 14, color: C.inkSoft },
});
