import { useEffect, useState } from 'react';
import { Pressable, StyleSheet } from 'react-native';

import { C, F, R } from '@/constants/theme';
import { api } from '@/lib/api';

import { T } from './ui';
import { t } from '@/lib/i18n';

/** One-tap save to the watchlist. Undoing is the same tap, so no confirmation. */
export function SaveButton({ lotId, saved, onChange, tone = 'light' }: {
  lotId: string; saved: boolean; onChange?: (saved: boolean) => void; tone?: 'light' | 'dark';
}) {
  const [on, setOn] = useState(saved);
  const [busy, setBusy] = useState(false);
  // follow the parent when it refetches
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { setOn(saved); }, [saved]);
  const toggle = async () => {
    if (busy) return;
    const next = !on;
    setOn(next); setBusy(true);
    try { await (next ? api.watch(lotId) : api.unwatch(lotId)); onChange?.(next); }
    catch { setOn(!next); }
    finally { setBusy(false); }
  };
  const dark = tone === 'dark';
  return (
    <Pressable onPress={toggle} hitSlop={6} accessibilityRole="button"
      aria-busy={busy} {...({ 'aria-pressed': on } as any)}
      accessibilityState={{ selected: on, busy }}
      accessibilityLabel={on ? t('Remove from watchlist') : t('Save to watchlist')}
      style={StyleSheet.flatten([styles.btn, dark ? styles.dark : styles.light, on && (dark ? styles.darkOn : styles.lightOn)])}>
      <T style={StyleSheet.flatten([styles.text, { color: on ? (dark ? C.ink : C.paper) : dark ? C.paper : C.ink }])}>{on ? t('✓ Saved') : t('+ Save')}</T>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  btn: { paddingHorizontal: 12, paddingVertical: 8, minHeight: 36, justifyContent: 'center', borderRadius: R.sm, borderWidth: 1 },
  light: { backgroundColor: C.paper, borderColor: C.ink },
  lightOn: { backgroundColor: C.ink },
  dark: { backgroundColor: 'transparent', borderColor: C.paperDeep },
  darkOn: { backgroundColor: C.paper, borderColor: C.paper },
  text: { fontFamily: F.bodySemi, fontSize: 13 },
});
