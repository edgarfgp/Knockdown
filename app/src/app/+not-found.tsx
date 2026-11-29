import { router, Stack } from 'expo-router';
import { View } from 'react-native';

import { Button, Empty, Screen } from '@/components/ui';

export default function NotFound() {
  return (
    <Screen>
      <Stack.Screen options={{ title: 'Not found' }} />
      <Empty title="This page doesn’t exist" body="The link may be old, or the lot it pointed to has already been auctioned." />
      <View style={{ alignItems: 'center' }}><Button label="Go to the board" onPress={() => router.replace('/')} /></View>
    </Screen>
  );
}
