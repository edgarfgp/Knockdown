import { lazy, Suspense, useMemo } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';

import { C, F, R, S } from '@/constants/theme';
import { googleMapsUrl, type Precision, PRECISION_LABEL, toPoints } from '@/lib/map';
import type { Lot } from '@/lib/types';

import { MAP_COLORS } from './board-map';
import { Card, Eyebrow, Loading, Row, T } from './ui';
import { t } from '@/lib/i18n';

const LotMap = lazy(() => import('./lot-map'));
const ZOOM: Record<Precision, number> = { exact: 16, street: 15, neighbourhood: 14, parish: 12, canton: 10 };

/** Where the lot is, as precisely as we know, with a link out for directions. */
export function LotMiniMap({ lot }: { lot: Lot }) {
  const points = useMemo(() => toPoints([lot]), [lot]);
  if (lot.lat == null || lot.lon == null || lot.type_group === 'vehicle') return null;
  const prec = (lot.geo ?? 'canton') as Precision;
  return (
    <Card style={{ gap: S.sm }}>
      <Row style={{ justifyContent: 'space-between', alignItems: 'center' }} wrap gap={S.sm}>
        <Eyebrow>{t('Location')}</Eyebrow>
        <Pressable onPress={() => Linking.openURL(googleMapsUrl(lot.lat!, lot.lon!))}>
          <T style={styles.link}>{t('Open in Google Maps ↗')}</T>
        </Pressable>
      </Row>
      <View style={styles.box}>
        <Suspense fallback={<Loading />}>
          <LotMap points={points} selected={lot.id} fitKey={lot.id} colors={MAP_COLORS} minZoom={5} maxFitZoom={ZOOM[prec]}
            dom={{ style: { flex: 1 }, scrollEnabled: false }} />
        </Suspense>
      </View>
      <T variant="small" style={prec === 'exact' ? undefined : { color: C.thin }}>
        {PRECISION_LABEL[prec]}.{prec === 'exact' ? '' : ' ' + t('Confirm the plot with the court file or the registry before visiting.')}
      </T>
    </Card>
  );
}

const styles = StyleSheet.create({
  box: { height: 240, borderRadius: R.md, overflow: 'hidden', backgroundColor: C.paperDeep },
  link: { fontFamily: F.bodySemi, color: C.accent, fontSize: 14 },
});
