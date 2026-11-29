import { Image } from 'expo-image';
import { useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, type ScrollViewInstance, StyleSheet, View } from 'react-native';

import { C, F, R, S } from '@/constants/theme';
import { photoUri } from '@/lib/format';

import { T } from './ui';
import { t } from '@/lib/i18n';

/** Swipeable photos with a counter; arrows on web where there is no swipe. */
export function PhotoGallery({ photos, height = 300 }: { photos: string[]; height?: number }) {
  const [w, setW] = useState(0);
  const [i, setI] = useState(0);
  const ref = useRef<ScrollViewInstance>(null);
  const go = (n: number) => {
    const k = Math.max(0, Math.min(photos.length - 1, n));
    ref.current?.scrollTo({ x: k * w, animated: true });
    setI(k);
  };
  if (!photos.length) return null;
  return (
    <View style={[styles.box, { height }]} onLayout={(e) => setW(e.nativeEvent.layout.width)}>
      {w > 0 && (
        <ScrollView ref={ref} horizontal pagingEnabled showsHorizontalScrollIndicator={false} scrollEventThrottle={50}
          onScroll={(e) => setI(Math.round(e.nativeEvent.contentOffset.x / w))}
          style={StyleSheet.flatten([StyleSheet.absoluteFill, Platform.OS === 'web' && ({ scrollSnapType: 'x mandatory' } as any)])}>
          {photos.map((p, k) => (
            <View key={p} style={StyleSheet.flatten([{ width: w, height }, Platform.OS === 'web' && ({ scrollSnapAlign: 'start' } as any)])}>
              {/* court photos are often small or portrait: show the whole photo, over a blurred fill of itself */}
              <Image source={photoUri(p)} style={StyleSheet.absoluteFill} contentFit="cover" blurRadius={24} priority="low" />
              <Image source={photoUri(p)} style={StyleSheet.absoluteFill} contentFit="contain" transition={150} priority={k === 0 ? 'high' : 'low'} />
            </View>
          ))}
        </ScrollView>
      )}
      {photos.length > 1 && (
        <>
          <View style={styles.count}><T style={styles.countText}>{i + 1} / {photos.length}</T></View>
          {Platform.OS === 'web' && i > 0 && (
            <Pressable onPress={() => go(i - 1)} style={[styles.arrow, { left: S.sm }]} accessibilityLabel={t('Previous photo')}><T style={styles.arrowText}>‹</T></Pressable>
          )}
          {Platform.OS === 'web' && i < photos.length - 1 && (
            <Pressable onPress={() => go(i + 1)} style={[styles.arrow, { right: S.sm }]} accessibilityLabel={t('Next photo')}><T style={styles.arrowText}>›</T></Pressable>
          )}
          <View style={styles.dots} pointerEvents="none">
            {photos.map((p, k) => <View key={p} style={[styles.dot, k === i && styles.dotOn]} />)}
          </View>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderRadius: R.lg, overflow: 'hidden', backgroundColor: C.paperDeep },
  count: { position: 'absolute', top: S.sm, right: S.sm, backgroundColor: 'rgba(22,24,29,0.78)', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 4 },
  countText: { fontFamily: F.mono, fontSize: 12, color: C.paper },
  arrow: { position: 'absolute', top: '50%', marginTop: -20, width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(243,239,230,0.9)', alignItems: 'center', justifyContent: 'center' },
  arrowText: { fontFamily: F.display, fontSize: 28, lineHeight: 30, color: C.ink },
  dots: { position: 'absolute', bottom: S.sm, left: 0, right: 0, flexDirection: 'row', justifyContent: 'center', gap: 5 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: 'rgba(243,239,230,0.6)' },
  dotOn: { backgroundColor: C.paper, width: 14 },
});
