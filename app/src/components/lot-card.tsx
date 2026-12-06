import { Image } from 'expo-image';
import { Link } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { C, F, R, S } from '@/constants/theme';
import { BORDER_LABEL, compactUsd, daysUntil, FLAG_LABEL, inDays, photoUri, shortDate, sourceLabel, title, typeLabel, usd, vehicleFacts, vehicleName } from '@/lib/format';
import type { Lot } from '@/lib/types';

import { SaveButton } from './save-button';
import { Eyebrow, Row, Stamp, T } from './ui';
import { t } from '@/lib/i18n';

export function LotCard({ lot, width, onSaveChange }: { lot: Lot; width: number | `${number}%`; onSaveChange?: (saved: boolean) => void }) {
  const days = daysUntil(lot.auction_date);
  const urgent = days != null && days <= 7;
  const flags = lot.flags ? lot.flags.split(', ').filter(Boolean) : [];
  const discount = lot.base_pct != null && lot.base_pct < 100 ? 100 - lot.base_pct : 0;
  const [hover, setHover] = useState(false);
  return (
    <View style={{ width, position: 'relative' }}>
    <Link href={{ pathname: '/lot/[id]', params: { id: lot.id } }} asChild>
      <Pressable onHoverIn={() => setHover(true)} onHoverOut={() => setHover(false)} style={StyleSheet.flatten([styles.card, hover && styles.hover])}>
        <View style={styles.media}>
          {lot.photo_url
            ? <Image source={photoUri(lot.photo_url)} style={StyleSheet.absoluteFill} contentFit="cover" transition={200} />
            : <View style={styles.placeholder}><T style={styles.placeholderText}>{typeLabel(lot.type).slice(0, 2).toUpperCase()}</T></View>}
          <View style={styles.mediaTop}>
            <View style={{ flexDirection: 'row', gap: 6 }}>
              <View style={styles.sourcePill}><T style={styles.sourceText}>{sourceLabel(lot.source, lot.institution)}</T></View>
              {lot.is_new && <View style={styles.newPill}><T style={styles.newText}>{t('NEW')}</T></View>}
            </View>
            {lot.score != null && <View style={styles.score}><T style={styles.scoreText}>{Math.round(lot.score)}</T></View>}
          </View>
          {discount > 0 && <View style={styles.discount}><T style={styles.discountText}>−{discount}%</T></View>}
        </View>

        <View style={{ padding: S.md, gap: S.sm, flex: 1 }}>
          <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <View style={{ flex: 1, gap: 2 }}>
              <T variant="h3" numberOfLines={1}>{lot.type_group === 'vehicle' && vehicleName(lot) ? vehicleName(lot) : typeLabel(lot.type)}{lot.built_m2 ? ` · ${Math.round(lot.built_m2)} m²` : lot.land_m2 ? ` · ${Math.round(lot.land_m2).toLocaleString('en-US')} m²` : ''}</T>
              <T variant="small" numberOfLines={1}>{title(lot.canton)}, {title(lot.province)}</T>
              {lot.type_group === 'vehicle' && <T variant="small" numberOfLines={1} style={{ color: C.ink }}>{vehicleFacts(lot)}</T>}
              {!lot.built_m2 && !lot.land_m2 && lot.type_group !== 'vehicle' && <T variant="small" style={{ color: C.inkFaint, fontStyle: 'italic' }}>{t('Size not stated')}</T>}
            </View>
            <Stamp verdict={lot.verdict} size="sm" />
          </Row>

          <Row gap={S.lg} style={{ alignItems: 'flex-end' }}>
            <View>
              <Eyebrow>{t('Min bid')}</Eyebrow>
              <T style={styles.price}>{usd(lot.base_value)}</T>
            </View>
            {lot.suggested_bid != null && (
              <View>
                <Eyebrow color={C.bid}>{t('Offer')}</Eyebrow>
                <T style={[styles.priceSm, { color: C.bid }]}>{compactUsd(lot.suggested_bid)}</T>
              </View>
            )}
            {lot.verdict === 'PASS' && lot.max_bid != null && (
              <View>
                <Eyebrow color={C.alert}>{t('Your max')}</Eyebrow>
                <T style={[styles.priceSm, { color: C.alert }]}>{lot.max_bid > 0 ? compactUsd(lot.max_bid) : '$0'}</T>
              </View>
            )}
            {lot.est_profit != null && lot.est_profit > 0 && (
              <View>
                <Eyebrow>{t('Upside')}</Eyebrow>
                <T style={styles.priceSm}>{compactUsd(lot.est_profit)}</T>
              </View>
            )}
          </Row>

          <Row style={{ justifyContent: 'space-between' }}>
            <T style={[styles.date, urgent && { color: C.alert }]}>{shortDate(lot.auction_date)} · {inDays(days)}</T>
            {lot.application_status && <T style={styles.tracking}>● {t(lot.application_status.replace('_', ' '))}</T>}
          </Row>
          {(flags.length > 0 || lot.border_zone) && (
            <Row wrap gap={4}>
              {lot.border_zone && <View style={styles.border}><T style={styles.borderText}>{BORDER_LABEL[lot.border_zone]}</T></View>}
              {flags.slice(0, lot.border_zone ? 1 : 2).map((f) => <View key={f} style={styles.flag}><T style={styles.flagText}>{FLAG_LABEL[f] ?? f}</T></View>)}
            </Row>
          )}
        </View>
      </Pressable>
    </Link>
    {/* outside the Link so tapping it never opens the lot */}
    <View style={styles.save}><SaveButton lotId={lot.id} saved={!!lot.watched} onChange={onSaveChange} /></View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { flex: 1, backgroundColor: C.card, borderRadius: R.lg, borderWidth: 1, borderColor: C.rule, overflow: 'hidden' },
  hover: { borderColor: C.ink, transform: [{ translateY: -2 }] },
  media: { height: 150, backgroundColor: C.paperDeep },
  placeholder: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: C.paperDeep },
  placeholderText: { fontFamily: F.display, fontSize: 64, color: C.rule, letterSpacing: -3 },
  mediaTop: { position: 'absolute', top: S.sm, left: S.sm, right: S.sm, flexDirection: 'row', justifyContent: 'space-between' },
  sourcePill: { backgroundColor: 'rgba(22,24,29,0.82)', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 4 },
  newPill: { backgroundColor: C.accent, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 4 },
  newText: { fontFamily: F.monoBold, fontSize: 11.5, letterSpacing: 1, color: C.paper },
  sourceText: { fontFamily: F.mono, fontSize: 11, color: C.paper, letterSpacing: 0.6, textTransform: 'uppercase' },
  score: { backgroundColor: C.paper, width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: C.ink },
  scoreText: { fontFamily: F.monoBold, fontSize: 13, color: C.ink },
  save: { position: 'absolute', top: 150 - 8 - 36, right: S.sm },
  discount: { position: 'absolute', bottom: S.sm, left: S.sm, backgroundColor: C.alert, paddingHorizontal: 7, paddingVertical: 2, borderRadius: 3 },
  discountText: { fontFamily: F.monoBold, fontSize: 12, color: C.paper },
  price: { fontFamily: F.monoBold, fontSize: 22, color: C.ink, letterSpacing: -0.6 },
  priceSm: { fontFamily: F.monoBold, fontSize: 15, color: C.ink },
  date: { fontFamily: F.mono, fontSize: 12, color: C.inkSoft },
  tracking: { fontFamily: F.mono, fontSize: 12, color: C.accent, textTransform: 'uppercase' },
  flag: { backgroundColor: C.alertSoft, paddingHorizontal: 7, paddingVertical: 3, borderRadius: 4, maxWidth: '100%', flexShrink: 1 },
  flagText: { fontFamily: F.bodyMed, fontSize: 12, color: C.alert },
  border: { backgroundColor: C.thinSoft, paddingHorizontal: 7, paddingVertical: 3, borderRadius: 4, maxWidth: '100%', flexShrink: 1 },
  borderText: { fontFamily: F.bodyMed, fontSize: 12, color: C.thin },
});
