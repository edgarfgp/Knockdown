import { Link, usePathname } from 'expo-router';
import { Tabs, TabList, TabSlot, TabTrigger, TabTriggerSlotProps } from 'expo-router/ui';
import { useState } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { C, F, MaxWidth, S } from '@/constants/theme';

import { t as tr } from '@/lib/i18n';

import { T } from './ui';

const TABS = [
  { name: 'index', href: '/', label: 'Board' },
  { name: 'scenarios', href: '/scenarios', label: 'Scenarios' },
  { name: 'applications', href: '/applications', label: 'My lots' },
  { name: 'settings', href: '/settings', label: 'Settings' },
] as const;

export default function AppTabs() {
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const phone = width < 700;
  // Tabs only discovers TabTriggers that are direct children of the TabList's view, so each bar is one flat
  // row: centring to MaxWidth is done with padding instead of wrapper Views.
  const pad = Math.max(S.lg, (width - MaxWidth) / 2 + S.lg);
  const brand = (
    <View style={styles.brand}>
      <T style={styles.brandMark}>K</T>
      <View>
        <T style={styles.brandText}>Knockdown.</T>
        <T style={styles.brandSub}>{tr('ECUADOR · PROPERTY AUCTIONS')}</T>
      </View>
    </View>
  );
  if (phone) {
    // phones: slim brand strip on top, thumb-reachable tab bar at the bottom
    return (
      <Tabs>
        <View style={[styles.top, { paddingHorizontal: S.lg }]}>{brand}</View>
        <TabSlot style={{ flex: 1 }} />
        <TabList asChild>
          <View style={StyleSheet.flatten([styles.bottom, { paddingBottom: Math.max(insets.bottom, 6) }])}>
            {TABS.map((t) => (
              <TabTrigger key={t.name} name={t.name} href={t.href} asChild><BottomButton path={t.href}>{tr(t.label)}</BottomButton></TabTrigger>
            ))}
          </View>
        </TabList>
      </Tabs>
    );
  }
  return (
    <Tabs>
      <TabList asChild>
        <View style={StyleSheet.flatten([styles.bar, { paddingHorizontal: pad }])}>
          {brand}
          <View style={{ flexGrow: 1 }} />
          {TABS.map((t) => (
            <TabTrigger key={t.name} name={t.name} href={t.href} asChild><TabButton path={t.href}>{tr(t.label)}</TabButton></TabTrigger>
          ))}
        </View>
      </TabList>
      <TabSlot style={{ flex: 1 }} />
    </Tabs>
  );
}

/** Standalone top nav bar for non-tab web pages (e.g. lot detail), keeping global navigation reachable. */
export function WebNavBar() {
  const { width } = useWindowDimensions();
  const pathname = usePathname();
  const pad = Math.max(S.lg, (width - MaxWidth) / 2 + S.lg);
  if (width < 700) {
    return (
      <View style={[styles.top, { paddingHorizontal: S.lg }]}>
        <Link href="/" asChild>
          <Pressable accessibilityRole="link" style={styles.brand}>
            <T style={styles.brandMark}>K</T>
            <View>
              <T style={styles.brandText}>Knockdown.</T>
              <T style={styles.brandSub}>{tr('ECUADOR · PROPERTY AUCTIONS')}</T>
            </View>
          </Pressable>
        </Link>
      </View>
    );
  }
  return (
    <View style={[styles.bar, { paddingHorizontal: pad }]}>
      <Link href="/" asChild>
        <Pressable accessibilityRole="link" style={styles.brand}>
          <T style={styles.brandMark}>K</T>
          <View>
            <T style={styles.brandText}>Knockdown.</T>
            <T style={styles.brandSub}>{tr('ECUADOR · PROPERTY AUCTIONS')}</T>
          </View>
        </Pressable>
      </Link>
      <View style={{ flexGrow: 1 }} />
      {TABS.map((t) => (
        <Link key={t.name} href={t.href} asChild>
          <NavLinkButton active={pathname === t.href}>{tr(t.label)}</NavLinkButton>
        </Link>
      ))}
    </View>
  );
}

function NavLinkButton({ children, active, ...props }: any) {
  const [hover, setHover] = useState(false);
  return (
    <Pressable {...props} accessibilityRole="link" {...({ 'aria-current': active ? 'page' : undefined } as any)}
      onHoverIn={() => setHover(true)} onHoverOut={() => setHover(false)}
      style={StyleSheet.flatten([styles.tab, active && styles.tabOn, hover && !active && { backgroundColor: C.paperDeep }])}>
      <T style={[styles.tabText, active && { color: C.paper }]}>{children}</T>
    </Pressable>
  );
}

function BottomButton({ children, isFocused: _f, ref: _ref, path, ...props }: TabTriggerSlotProps & { path: string }) {
  const isFocused = usePathname() === path;
  return (
    <Pressable {...(props as any)} accessibilityRole="tab" aria-selected={isFocused} accessibilityState={{ selected: isFocused }} style={styles.bottomTab}>
      <View style={[styles.dot, isFocused && { backgroundColor: C.ink }]} />
      <T style={[styles.bottomText, isFocused && { color: C.ink, fontFamily: F.bodySemi }]}>{children}</T>
    </Pressable>
  );
}

function TabButton({ children, isFocused: _f, ref: _ref, path, ...props }: TabTriggerSlotProps & { path: string }) {
  const [hover, setHover] = useState(false);
  const isFocused = usePathname() === path;
  return (
    <Pressable {...(props as any)} accessibilityRole="tab" aria-selected={isFocused} accessibilityState={{ selected: isFocused }}
      onHoverIn={() => setHover(true)} onHoverOut={() => setHover(false)}
      style={StyleSheet.flatten([styles.tab, isFocused && styles.tabOn, hover && !isFocused && { backgroundColor: C.paperDeep }])}>
      <T style={[styles.tabText, isFocused && { color: C.paper }]}>{children}</T>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  top: { backgroundColor: C.paper, borderBottomWidth: 1, borderBottomColor: C.ink, paddingVertical: S.sm },
  bottom: { flexDirection: 'row', backgroundColor: C.paper, borderTopWidth: 1, borderTopColor: C.ink, paddingTop: 6 },
  bottomTab: { flex: 1, alignItems: 'center', gap: 4, paddingVertical: 6 },
  bottomText: { fontFamily: F.bodyMed, fontSize: 13, color: C.inkFaint },
  dot: { width: 18, height: 3, borderRadius: 2, backgroundColor: 'transparent' },
  bar: { backgroundColor: C.paper, borderBottomWidth: 1, borderBottomColor: C.ink, paddingVertical: S.md, flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 4, rowGap: S.sm },
  brand: { flexDirection: 'row', alignItems: 'center', gap: S.sm },
  brandMark: { fontFamily: F.display, fontSize: 22, color: C.paper, backgroundColor: C.ink, width: 36, height: 36, lineHeight: 36, textAlign: 'center', borderRadius: 4 },
  brandText: { fontFamily: F.display, fontSize: 20, color: C.ink, letterSpacing: -0.6, lineHeight: 21 },
  brandSub: { fontFamily: F.mono, fontSize: 10.5, color: C.inkFaint, letterSpacing: 1.2 },
  tab: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 6 },
  tabOn: { backgroundColor: C.ink },
  tabText: { fontFamily: F.bodySemi, fontSize: 14, color: C.ink },
});
