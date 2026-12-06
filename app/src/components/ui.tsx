import { ReactNode, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, TextInputProps, TextProps, View, ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { C, F, MaxWidth, R, S } from '@/constants/theme';
import { MODE, refreshData } from '@/lib/api';
import { t } from '@/lib/i18n';

const PULL = 70;  // px to pull down at the top before releasing refreshes

export function Screen({ children, scroll = true, onEndReached }: { children: ReactNode; scroll?: boolean; onEndReached?: () => void }) {
  const insets = useSafeAreaInsets();
  const [refreshing, setRefreshing] = useState(false);
  const [pull, setPull] = useState(0);
  const top = useRef(0);
  const scroller = useRef<any>(null);
  const refresh = async () => {
    setRefreshing(true);
    try { await refreshData(); } finally { setRefreshing(false); setPull(0); }
  };
  const refreshRef = useRef(refresh);
  useEffect(() => { refreshRef.current = refresh; });
  // web: listen on the scroll element itself (RN-web's touch props don't see gestures that start a scroll)
  useEffect(() => {
    if (Platform.OS !== 'web' || !scroll) return;
    const el: HTMLElement | undefined = scroller.current?.getScrollableNode?.();
    if (!el) return;
    let start: number | null = null;
    let dist = 0;
    const onStart = (e: TouchEvent) => { start = el.scrollTop <= 0 ? e.touches[0].clientY : null; dist = 0; };
    const onMove = (e: TouchEvent) => {
      if (start == null) return;
      dist = Math.max(0, Math.min(PULL * 1.5, e.touches[0].clientY - start));
      setPull(dist);
    };
    const onEnd = () => { if (start != null && dist >= PULL) refreshRef.current(); else setPull(0); start = null; };
    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: true });
    el.addEventListener('touchend', onEnd);
    return () => { el.removeEventListener('touchstart', onStart); el.removeEventListener('touchmove', onMove); el.removeEventListener('touchend', onEnd); };
  }, [scroll]);
  const inner = <View style={[styles.inner, { paddingTop: insets.top + S.lg, paddingBottom: insets.bottom + 110 }]}>{children}</View>;
  if (!scroll) return <View style={styles.screen}>{inner}</View>;
  // web has no RefreshControl, and the page itself is pinned (see _layout), so pull-to-refresh is done by hand
  const web = Platform.OS === 'web';
  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={{ alignItems: 'center' }}
      refreshControl={web ? undefined : <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={C.ink} />}
      onScroll={({ nativeEvent: e }) => {
        top.current = e.contentOffset.y;
        if (onEndReached && e.layoutMeasurement.height + e.contentOffset.y >= e.contentSize.height - 400) onEndReached();
      }}
      ref={scroller}
      scrollEventThrottle={50}>
      {web && (pull > 10 || refreshing) && (
        <View style={styles.pull}>
          {refreshing ? <ActivityIndicator color={C.ink} /> : <T variant="small">{pull >= PULL ? t('Release to refresh') : t('Pull to refresh')}</T>}
        </View>
      )}
      {inner}
    </ScrollView>
  );
}

export function T({ style, variant = 'body', ...p }: TextProps & { variant?: keyof typeof textStyles }) {
  return <Text {...p} style={[textStyles[variant], style]} />;
}

export function Eyebrow({ children, color = C.inkFaint }: { children: ReactNode; color?: string }) {
  return <T variant="eyebrow" style={{ color }}>{children}</T>;
}

export function Rule({ style }: { style?: ViewStyle }) {
  return <View style={[{ height: 1, backgroundColor: C.rule, marginVertical: S.lg }, style]} />;
}

export function Chip({ label, active, onPress, count, tone = 'ink', role = 'button' }: {
  label: string; active?: boolean; onPress?: () => void; count?: number; tone?: 'ink' | 'bid'; role?: 'button' | 'tab';
}) {
  const on = tone === 'bid' ? C.bid : C.ink;
  const webAria = role === 'tab' ? { 'aria-selected': !!active } : { 'aria-pressed': !!active };
  return (
    <Pressable onPress={onPress} accessibilityRole={role} accessibilityState={{ selected: !!active }} {...(webAria as any)}
      style={({ pressed }) => [styles.chip, active && { backgroundColor: on, borderColor: on }, pressed && { opacity: 0.7 }]}>
      <T variant="chip" style={{ color: active ? C.paper : C.ink }}>{label}</T>
      {count != null && <T variant="chipCount" style={{ color: active ? C.paperDeep : C.inkFaint }}>{count}</T>}
    </Pressable>
  );
}

export function Stamp({ verdict, size = 'md' }: { verdict: string | null; size?: 'sm' | 'md' | 'lg' }) {
  if (!verdict) return null;
  const tone = verdict === 'BID' ? [C.bid, C.bidSoft] : verdict.startsWith('BID') ? [C.thin, C.thinSoft] : [C.pass, C.passSoft];
  const label = t(verdict === 'BID (thin)' ? 'THIN' : verdict);
  const pad = size === 'lg' ? { paddingHorizontal: 14, paddingVertical: 6 } : size === 'sm' ? { paddingHorizontal: 6, paddingVertical: 2 } : { paddingHorizontal: 9, paddingVertical: 3 };
  return (
    <View style={[styles.stamp, pad, { borderColor: tone[0], backgroundColor: tone[1] }]}>
      <T style={{ fontFamily: F.monoBold, color: tone[0], fontSize: size === 'lg' ? 16 : size === 'sm' ? 10 : 12, letterSpacing: 2 }}>{label}</T>
    </View>
  );
}

export function Button({ label, onPress, kind = 'primary', disabled, loading, icon }: { label: string; onPress?: () => void; kind?: 'primary' | 'ghost' | 'ghostLight' | 'danger' | 'bid'; disabled?: boolean; loading?: boolean; icon?: ReactNode }) {
  const bg = { primary: C.ink, bid: C.bid, danger: C.alert, ghost: 'transparent', ghostLight: 'transparent' }[kind];
  const fg = kind === 'ghost' ? C.ink : C.paper;
  return (
    <Pressable disabled={disabled || loading} onPress={onPress}
      accessibilityRole="button" aria-disabled={!!(disabled || loading)} aria-busy={!!loading}
      accessibilityState={{ disabled: !!(disabled || loading), busy: !!loading }}
      style={({ pressed }) => [styles.button, { backgroundColor: bg }, kind === 'ghost' && { borderWidth: 1, borderColor: C.ink }, kind === 'ghostLight' && { borderWidth: 1, borderColor: C.paperDeep }, (pressed || disabled) && { opacity: 0.6 }]}>
      {loading ? <ActivityIndicator color={fg} /> : <>{icon}<T variant="button" style={{ color: fg }}>{label}</T></>}
    </Pressable>
  );
}

export function Field({ label, suffix, prefix, containerStyle, onFocus, onBlur, ...p }: TextInputProps & { label: string; suffix?: string; prefix?: string; containerStyle?: ViewStyle }) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={[{ gap: 4, flexGrow: 1, flexBasis: 140, minWidth: 120 }, containerStyle]}>
      <Eyebrow>{label}</Eyebrow>
      <View style={[styles.field, focused && styles.fieldFocus]}>
        {prefix && <T variant="mono" style={{ color: C.inkFaint }}>{prefix}</T>}
        <TextInput placeholderTextColor={C.inkFaint} accessibilityLabel={label}
          {...p}
          onFocus={(e) => { setFocused(true); onFocus?.(e); }}
          onBlur={(e) => { setFocused(false); onBlur?.(e); }}
          style={[styles.input, p.style]} />
        {suffix && <T variant="mono" style={{ color: C.inkFaint }}>{suffix}</T>}
      </View>
    </View>
  );
}

export function Figure({ label, value, sub, tone, big, style }: { label: string; value: string; sub?: string; tone?: string; big?: boolean; style?: ViewStyle }) {
  return (
    <View style={[{ gap: 2, minWidth: 130, flexGrow: 1, flexShrink: 1, flexBasis: 130, maxWidth: '100%' }, style]}>
      <Eyebrow>{label}</Eyebrow>
      <T style={{ fontFamily: F.monoBold, fontSize: big ? 30 : 20, color: tone ?? C.ink, letterSpacing: -0.5 }}>{value}</T>
      {sub ? <T variant="small" style={{ color: C.inkFaint }}>{sub}</T> : null}
    </View>
  );
}

export function Card({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

export function Loading() {
  return <View style={{ padding: S.xxl, alignItems: 'center' }}><ActivityIndicator color={C.ink} /></View>;
}

export function ErrorBox({ error, onRetry }: { error: Error; onRetry?: () => void }) {
  return (
    <Card style={{ borderColor: C.alert, gap: S.sm }}>
      <T variant="h3" style={{ color: C.alert }}>{t('Couldn’t load')}</T>
      <T>{error.message}.{MODE === 'remote' ? ' ' + t('Check the API address and token in Settings.') : ''}</T>
      {onRetry && <View style={{ alignSelf: 'flex-start' }}><Button kind="ghost" label={t('Retry')} onPress={onRetry} /></View>}
    </Card>
  );
}

export function Empty({ title, body }: { title: string; body?: string }) {
  return (
    <View style={{ padding: S.xxl, alignItems: 'center', gap: S.sm }}>
      <T variant="h3">{title}</T>
      {body && <T style={{ color: C.inkSoft, textAlign: 'center', maxWidth: 420 }}>{body}</T>}
    </View>
  );
}

export function Row({ children, gap = S.sm, wrap, style }: { children: ReactNode; gap?: number; wrap?: boolean; style?: ViewStyle }) {
  return <View style={[{ flexDirection: 'row', alignItems: 'center', gap }, wrap && { flexWrap: 'wrap' }, style]}>{children}</View>;
}

export const textStyles = StyleSheet.create({
  display: { fontFamily: F.display, fontSize: 40, lineHeight: 42, color: C.ink, letterSpacing: -1.2 },
  h1: { fontFamily: F.display, fontSize: 30, lineHeight: 34, color: C.ink, letterSpacing: -0.8 },
  h2: { fontFamily: F.heading, fontSize: 22, lineHeight: 27, color: C.ink, letterSpacing: -0.3 },
  h3: { fontFamily: F.heading, fontSize: 17, lineHeight: 22, color: C.ink },
  body: { fontFamily: F.body, fontSize: 15, lineHeight: 22, color: C.ink },
  bodyMed: { fontFamily: F.bodyMed, fontSize: 15, lineHeight: 22, color: C.ink },
  small: { fontFamily: F.body, fontSize: 13, lineHeight: 18, color: C.inkSoft },
  eyebrow: { fontFamily: F.mono, fontSize: 11.5, letterSpacing: 1.2, textTransform: 'uppercase', color: C.inkFaint },
  mono: { fontFamily: F.mono, fontSize: 14, color: C.ink },
  chip: { fontFamily: F.bodySemi, fontSize: 13.5, color: C.ink },
  chipCount: { fontFamily: F.mono, fontSize: 12 },
  button: { fontFamily: F.bodySemi, fontSize: 15 },
});

const styles = StyleSheet.create({
  pull: { height: 44, alignItems: 'center', justifyContent: 'center' },
  screen: { flex: 1, backgroundColor: C.paper },
  inner: { width: '100%', maxWidth: MaxWidth, paddingHorizontal: S.lg, gap: S.lg },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 13, paddingVertical: 8, minHeight: 38, borderRadius: 999, borderWidth: 1, borderColor: C.rule, backgroundColor: C.card },
  stamp: { borderWidth: 1.5, borderRadius: 4, transform: [{ rotate: '-3deg' }], alignSelf: 'flex-start' },
  button: { flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18, paddingVertical: 12, borderRadius: R.md, minHeight: 46 },
  field: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1.5, borderColor: C.rule, backgroundColor: C.card, borderRadius: R.sm, paddingHorizontal: 10 },
  fieldFocus: { borderColor: C.accent },
  input: { flex: 1, fontFamily: F.mono, fontSize: 16, color: C.ink, paddingVertical: 10, minWidth: 40, outlineStyle: 'none' } as any,
  card: { backgroundColor: C.card, borderWidth: 1, borderColor: C.rule, borderRadius: R.lg, padding: S.lg },
});
