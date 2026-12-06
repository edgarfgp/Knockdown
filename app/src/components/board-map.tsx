import { lazy, Suspense, useMemo, useState } from 'react';
import { Image } from 'expo-image';
import { Link } from 'expo-router';
import { Linking, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { C, F, R, S } from '@/constants/theme';
import { photoUri, title, typeLabel, usd, vehicleName } from '@/lib/format';
import { api, useApi } from '@/lib/api';
import { googleMapsUrl, type Precision, toPoints } from '@/lib/map';
import { DATA_URL } from '@/lib/static-backend';
import type { Filters, Lot } from '@/lib/types';

import { Chip, ErrorBox, Loading, Row, Stamp, T } from './ui';
import { t } from '@/lib/i18n';

const LotMap = lazy(() => import('./lot-map'));  // MapLibre is ~1 MB: only load it when the map is opened

export const MAP_COLORS = { bid: C.bid, thin: C.thin, pass: C.pass, ink: C.ink, paper: C.paper, alert: C.alert };

/** Board as a map: same filters as the list, every matching lot pinned, tap a pin for its card. */
export function BoardMap({ filters }: { filters: Filters }) {
  const { width, height } = useWindowDimensions();
  const key = JSON.stringify(filters);
  const data = useApi(() => api.mapLots(filters), key);
  const [selected, setSelected] = useState<string | null>(null);
  const [border, setBorder] = useState(false);
  const items = data.data?.items;
  const points = useMemo(() => toPoints(items ?? []), [items]);
  const byId = useMemo(() => new Map((items ?? []).map((l) => [l.id, l])), [items]);
  const lot = selected ? byId.get(selected) : undefined;
  const exact = points.filter((p) => p.exact).length;
  // re-fit whenever the set of lots changes (not on the filter key: results arrive a moment after it changes)
  const fitKey = useMemo(() => {
    let h = 0;
    for (const p of points) for (let i = 0; i < p.id.length; i++) h = (h * 31 + p.id.charCodeAt(i)) | 0;
    return `${points.length}:${h}`;
  }, [points]);
  const mapH = Math.max(360, Math.min(620, Math.round(height * (width < 700 ? 0.58 : 0.62))));

  if (data.error) return <ErrorBox error={data.error} onRetry={data.refetch} />;
  if (!data.data) return <Loading />;
  const missing = data.data.total - points.length;

  return (
    <View style={{ gap: S.sm }}>
      <Row wrap gap={S.md} style={{ alignItems: 'center' }}>
        <Legend color={C.bid} label={t('Worth bidding')} />
        <Legend color={C.thin} label={t('Thin')} />
        <Legend color={C.pass} label={t('Pass')} />
        <Legend color={C.ink} label={t('Exact')} solid />
        <Legend color={C.ink} label={t('Approximate')} ring />
        <Chip label={t('Border zone')} active={border} onPress={() => setBorder(!border)} />
      </Row>

      <View style={[styles.mapBox, { height: mapH }]}>
        <Suspense fallback={<Loading />}>
          <LotMap points={points} selected={selected} fitKey={fitKey} colors={MAP_COLORS}
            borderUrl={border ? `${DATA_URL}/border.geojson` : null}
            onSelect={async (id) => setSelected(id)} dom={{ style: { flex: 1 }, scrollEnabled: false }} />
        </Suspense>
        {lot && <SelectedLot lot={lot} onClose={() => setSelected(null)} />}
      </View>

      <T variant="small">
        {t('{n} lots on the map, {exact} at an exact spot (vehicles aren’t mapped). The rest are placed by street, neighbourhood, parish or canton, so hollow rings show the area, not the plot.', { n: points.length.toLocaleString('en-US'), exact })}
        {missing > 0 ? ' ' + t('{n} not placed yet.', { n: missing }) : ''} {t('Pinch or scroll to zoom; tap a number to zoom into a group.')}
      </T>
    </View>
  );
}

/** Compact card over the bottom of the map, so the pin and its lot stay on screen together. */
function SelectedLot({ lot, onClose }: { lot: Lot; onClose: () => void }) {
  const photo = lot.photos?.[0] ?? lot.photo_url;
  return (
    <View style={styles.sheet}>
      <Link href={{ pathname: '/lot/[id]', params: { id: lot.id } }} asChild>
        <Pressable style={{ flexDirection: 'row', gap: S.sm, flex: 1 }}>
          {photo ? <Image source={photoUri(photo)} style={styles.thumb} contentFit="cover" /> : <View style={[styles.thumb, { backgroundColor: C.paperDeep }]} />}
          <View style={{ flex: 1, gap: 2 }}>
            <T variant="bodyMed" numberOfLines={1}>{lot.type_group === 'vehicle' && vehicleName(lot) ? vehicleName(lot) : typeLabel(lot.type)} · {title(lot.canton)}</T>
            <T variant="small" numberOfLines={1}>{PRECISION_SHORT[(lot.geo ?? 'canton') as Precision]}</T>
            <Row gap={S.sm} style={{ alignItems: 'center' }}>
              <T style={styles.price}>{usd(lot.base_value)}</T>
              <Stamp verdict={lot.verdict} size="sm" />
            </Row>
            <T style={styles.link}>{t('Open lot →')}</T>
          </View>
        </Pressable>
      </Link>
      <View style={{ justifyContent: 'space-between', alignItems: 'flex-end' }}>
        <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel={t('Close')} hitSlop={10}><T style={styles.close}>✕</T></Pressable>
        {lot.lat != null && <Pressable onPress={() => Linking.openURL(googleMapsUrl(lot.lat!, lot.lon!))} accessibilityRole="link" hitSlop={6}><T style={styles.link}>{t('Maps ↗')}</T></Pressable>}
      </View>
    </View>
  );
}

const PRECISION_SHORT: Record<Precision, string> = new Proxy({
  exact: 'Exact location', street: 'Street (approx.)', neighbourhood: 'Neighbourhood (approx.)', parish: 'Parish centre (approx.)', canton: 'Canton centre (approx.)',
} as Record<Precision, string>, { get: (o, k) => t(o[k as Precision]) });

function Legend({ color, label, solid, ring }: { color: string; label: string; solid?: boolean; ring?: boolean }) {
  return (
    <Row gap={6} style={{ alignItems: 'center' }}>
      <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: ring ? 'transparent' : solid ? color : color, borderWidth: ring ? 2 : 0, borderColor: color }} />
      <T variant="small">{label}</T>
    </Row>
  );
}

const styles = StyleSheet.create({
  mapBox: { borderRadius: R.lg, overflow: 'hidden', borderWidth: 1, borderColor: C.rule, backgroundColor: C.paperDeep },
  link: { fontFamily: F.bodySemi, color: C.accent, fontSize: 14 },
  sheet: { position: 'absolute', left: S.sm, right: S.sm, bottom: S.sm, maxWidth: 460, flexDirection: 'row', gap: S.sm, padding: S.sm,
    backgroundColor: C.card, borderRadius: R.md, borderWidth: 1, borderColor: C.rule, shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 6 },
  thumb: { width: 84, height: 84, borderRadius: R.sm },
  price: { fontFamily: F.monoBold, fontSize: 17, color: C.ink },
  close: { fontFamily: F.bodySemi, fontSize: 18, color: C.inkSoft },
});
