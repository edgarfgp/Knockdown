import { BricolageGrotesque_400Regular } from '@expo-google-fonts/bricolage-grotesque/400Regular';
import { BricolageGrotesque_500Medium } from '@expo-google-fonts/bricolage-grotesque/500Medium';
import { BricolageGrotesque_600SemiBold } from '@expo-google-fonts/bricolage-grotesque/600SemiBold';
import { BricolageGrotesque_700Bold } from '@expo-google-fonts/bricolage-grotesque/700Bold';
import { BricolageGrotesque_800ExtraBold } from '@expo-google-fonts/bricolage-grotesque/800ExtraBold';
import { JetBrainsMono_500Medium } from '@expo-google-fonts/jetbrains-mono/500Medium';
import { JetBrainsMono_700Bold } from '@expo-google-fonts/jetbrains-mono/700Bold';
import { useFonts } from 'expo-font';
import { DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { Platform } from 'react-native';

import { C, F } from '@/constants/theme';
import { t, useLang } from '@/lib/i18n';

SplashScreen.preventAutoHideAsync();

// Web: the app scrolls inside its own ScrollView, so the page itself must never scroll. iOS Safari scrolls
// and zooms the page to show a focused input and leaves it there after the keyboard closes, which shifts the
// whole app up and shows blank page below. Pin the page and snap it back whenever an input loses focus.
if (Platform.OS === 'web' && typeof document !== 'undefined') {
  const css = document.createElement('style');
  css.textContent = `html, body { height: 100%; overflow: hidden; overscroll-behavior: none; background: ${C.paper}; }
    body { position: fixed; inset: 0; width: 100%; } #root { height: 100%; }
    :focus-visible { outline: 2px solid ${C.accent}; outline-offset: 2px; }
    input:focus-visible { outline: none; }`;
  document.head.appendChild(css);
  document.addEventListener('focusout', () => setTimeout(() => { if (!document.activeElement || document.activeElement === document.body) window.scrollTo(0, 0); }, 60));
  window.visualViewport?.addEventListener('resize', () => { if ((window.visualViewport?.height ?? 0) >= window.innerHeight - 1) window.scrollTo(0, 0); });
}

const theme = { ...DefaultTheme, colors: { ...DefaultTheme.colors, background: C.paper, card: C.paper, text: C.ink, primary: C.ink, border: C.rule } };

export default function RootLayout() {
  const [loaded] = useFonts({
    BricolageGrotesque_400Regular, BricolageGrotesque_500Medium, BricolageGrotesque_600SemiBold,
    BricolageGrotesque_700Bold, BricolageGrotesque_800ExtraBold, JetBrainsMono_500Medium, JetBrainsMono_700Bold,
  });
  const lang = useLang();
  useEffect(() => { if (loaded) SplashScreen.hideAsync(); }, [loaded]);
  useEffect(() => { if (Platform.OS === 'web') document.documentElement.lang = lang; }, [lang]);
  if (!loaded) return null;
  return (
    <ThemeProvider value={theme}>
      <StatusBar style="dark" />
      {/* keyed by language: switching remounts every screen in the new language */}
      <Stack key={lang} screenOptions={{ headerShadowVisible: false, headerTitleStyle: { fontFamily: F.heading }, headerTintColor: C.ink, contentStyle: { backgroundColor: C.paper } }}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="lot/[id]" options={{ title: t('Lot'), headerBackTitle: t('Board') }} />
      </Stack>
    </ThemeProvider>
  );
}
