import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';

import { Button, Card, Eyebrow, Field, Row, Screen, T } from '@/components/ui';
import { C, F, R, S } from '@/constants/theme';
import { api, getConfig, loadConfig, saveConfig, useApi } from '@/lib/api';
import { shortDate } from '@/lib/format';
import type { BuyerProfile } from '@/lib/types';

const PROFILE_FIELDS: [keyof BuyerProfile, string, string][] = [
  ['foreigner', 'I’m buying as a foreigner', 'Adds ID and border-zone steps, and shows which lots you can legally buy.'],
  ['abroad', 'I’ll be outside Ecuador during the process', 'Adds a power-of-attorney step so a representative can bid and sign for you.'],
  ['has_cedula', 'I have an Ecuadorian cédula', 'Skips the ID step.'],
  ['has_ec_bank', 'I have an Ecuadorian bank account', 'Skips the bank-account step. Deposits must be paid locally.'],
];

export default function Settings() {
  const [url, setUrl] = useState(getConfig().url);
  const [token, setToken] = useState(getConfig().token);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const profile = useApi(() => api.profile(), 'profile');

  useEffect(() => { loadConfig().then((c) => { setUrl(c.url); setToken(c.token); }); }, []);

  const save = async () => {
    setBusy(true); setStatus(null);
    try {
      await saveConfig({ url, token });
      const f = await api.facets();
      setStatus(`Connected. ${f.sources.reduce((a, s) => a + s.n, 0)} lots, last sync ${f.last_sync ? shortDate(f.last_sync.updated_at) : 'never'}.`);
    } catch (e) {
      setStatus(`Failed: ${(e as Error).message}`);
    } finally { setBusy(false); }
  };

  const toggle = async (k: keyof BuyerProfile) => {
    if (!profile.data) return;
    profile.setData({ ...profile.data, [k]: !profile.data[k] });
    profile.setData(await api.saveProfile({ [k]: !profile.data[k] }));
  };

  return (
    <Screen>
      <View style={{ gap: 6, borderBottomWidth: 3, borderBottomColor: C.ink, paddingBottom: S.lg }}>
        <Eyebrow>Account</Eyebrow>
        <T variant="display">Settings</T>
      </View>

      <Card style={{ gap: S.md, maxWidth: 640 }}>
        <Eyebrow>Buyer profile</Eyebrow>
        <T variant="small">Shapes the step-by-step plan for new bids. Existing bids update when you change cash/instalments.</T>
        {PROFILE_FIELDS.map(([k, label, help]) => {
          const on = !!profile.data?.[k];
          return (
            <Pressable key={k} onPress={() => toggle(k)} style={{ flexDirection: 'row', gap: S.md, alignItems: 'flex-start', paddingVertical: 6 }}>
              <View style={{ width: 40, height: 24, borderRadius: 12, backgroundColor: on ? C.bid : C.rule, padding: 2, marginTop: 1 }}>
                <View style={{ width: 20, height: 20, borderRadius: 10, backgroundColor: C.card, marginLeft: on ? 16 : 0 }} />
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <T variant="bodyMed">{label}</T>
                <T variant="small">{help}</T>
              </View>
            </Pressable>
          );
        })}
      </Card>

      <Card style={{ gap: S.md, maxWidth: 640 }}>
        <Eyebrow>Connection</Eyebrow>
        <Field label="API address" value={url} onChangeText={setUrl} autoCapitalize="none" autoCorrect={false} placeholder="https://knockdown-api.<you>.workers.dev" />
        <Field label="API token" value={token} onChangeText={setToken} autoCapitalize="none" autoCorrect={false} secureTextEntry />
        <Row><Button label="Save & test" onPress={save} loading={busy} /></Row>
        {status && <T style={{ color: status.startsWith('Failed') ? C.alert : C.bid }}>{status}</T>}
      </Card>

      <Card style={{ gap: S.sm, maxWidth: 640, borderRadius: R.lg }}>
        <Eyebrow>About the numbers</Eyebrow>
        <T variant="small">Lots are scraped daily from the Función Judicial, BIESS and CFN (Banco del Pacífico, BanEcuador) portals. Scores, market values and suggested bids are estimates from the published appraisals and comparable auction lots, not market listings. Border-zone flags are per canton. Check the title, the parcel and real asking prices before you commit a deposit.</T>
        <T style={{ fontFamily: F.mono, fontSize: 11, color: C.inkFaint }}>KNOCKDOWN · ECUADOR</T>
      </Card>
    </Screen>
  );
}
