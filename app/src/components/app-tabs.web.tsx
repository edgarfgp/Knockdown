import { usePathname } from 'expo-router';
import { Tabs, TabList, TabSlot, TabTrigger, TabTriggerSlotProps } from 'expo-router/ui';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { C, F, MaxWidth, S } from '@/constants/theme';

import { T } from './ui';

export default function AppTabs() {
  return (
    <Tabs>
      <TabList asChild>
        <View style={styles.bar}>
          <View style={styles.inner}>
            <View style={styles.brand}>
              <T style={styles.brandMark}>K</T>
              <View>
                <T style={styles.brandText}>Knockdown.</T>
                <T style={styles.brandSub}>ECUADOR · PROPERTY AUCTIONS</T>
              </View>
            </View>
            <View style={styles.links}>
              <TabTrigger name="index" href="/" asChild><TabButton path="/">Board</TabButton></TabTrigger>
              <TabTrigger name="scenarios" href="/scenarios" asChild><TabButton path="/scenarios">Scenarios</TabButton></TabTrigger>
              <TabTrigger name="applications" href="/applications" asChild><TabButton path="/applications">Bids</TabButton></TabTrigger>
              <TabTrigger name="settings" href="/settings" asChild><TabButton path="/settings">Settings</TabButton></TabTrigger>
            </View>
          </View>
        </View>
      </TabList>
      <TabSlot style={{ flex: 1 }} />
    </Tabs>
  );
}

function TabButton({ children, isFocused: _f, ref: _ref, path, ...props }: TabTriggerSlotProps & { path: string }) {
  const [hover, setHover] = useState(false);
  const isFocused = usePathname() === path;
  return (
    <Pressable {...(props as any)} onHoverIn={() => setHover(true)} onHoverOut={() => setHover(false)}
      style={StyleSheet.flatten([styles.tab, isFocused && styles.tabOn, hover && !isFocused && { backgroundColor: C.paperDeep }])}>
      <T style={[styles.tabText, isFocused && { color: C.paper }]}>{children}</T>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: { backgroundColor: C.paper, borderBottomWidth: 1, borderBottomColor: C.ink, alignItems: 'center' },
  inner: { width: '100%', maxWidth: MaxWidth, paddingHorizontal: S.lg, paddingVertical: S.md, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: S.md },
  brand: { flexDirection: 'row', alignItems: 'center', gap: S.sm },
  brandMark: { fontFamily: F.display, fontSize: 22, color: C.paper, backgroundColor: C.ink, width: 36, height: 36, lineHeight: 36, textAlign: 'center', borderRadius: 4 },
  brandText: { fontFamily: F.display, fontSize: 20, color: C.ink, letterSpacing: -0.6, lineHeight: 21 },
  brandSub: { fontFamily: F.mono, fontSize: 9, color: C.inkFaint, letterSpacing: 1.6 },
  links: { flexDirection: 'row', gap: 4 },
  tab: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 6 },
  tabOn: { backgroundColor: C.ink },
  tabText: { fontFamily: F.bodySemi, fontSize: 14, color: C.ink },
});
