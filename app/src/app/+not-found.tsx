import { router, Stack } from 'expo-router';
import { View } from 'react-native';

import { Button, Empty, Screen } from '@/components/ui';
import { t } from '@/lib/i18n';

export default function NotFound() {
  return (
    <Screen>
      <Stack.Screen options={{ title: t('Not found') }} />
      <Empty title={t('This page doesn’t exist')} body={t('The link may be old, or the lot it pointed to has already been auctioned.')} />
      <View style={{ alignItems: 'center' }}><Button label={t('Go to the board')} onPress={() => router.replace('/')} /></View>
    </Screen>
  );
}
