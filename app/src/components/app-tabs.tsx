import { NativeTabs } from 'expo-router/native-tabs';

import { C } from '@/constants/theme';
import { t } from '@/lib/i18n';

export function WebNavBar() {
  return null;
}

export default function AppTabs() {
  return (
    <NativeTabs backgroundColor={C.paper} indicatorColor={C.paperDeep} labelStyle={{ selected: { color: C.ink } }} tintColor={C.ink}>
      <NativeTabs.Trigger name="index">
        <NativeTabs.Trigger.Label>{t('Board')}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: 'square.grid.2x2', selected: 'square.grid.2x2.fill' }} md="grid_view" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="scenarios">
        <NativeTabs.Trigger.Label>{t('Scenarios')}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="slider.horizontal.3" md="tune" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="applications">
        <NativeTabs.Trigger.Label>{t('My lots')}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: 'checklist', selected: 'checklist.checked' }} md="checklist" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="settings">
        <NativeTabs.Trigger.Label>{t('Settings')}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="gearshape" md="settings" />
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
