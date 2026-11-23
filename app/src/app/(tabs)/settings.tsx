import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { Button, Card, Eyebrow, Field, Row, Screen, T } from '@/components/ui';
import { C, S } from '@/constants/theme';
import { api, getConfig, loadConfig, saveConfig } from '@/lib/api';
import { shortDate } from '@/lib/format';

export default function Settings() {
  const [url, setUrl] = useState(getConfig().url);
  const [token, setToken] = useState(getConfig().token);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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

  return (
    <Screen>
      <View style={{ gap: 6, borderBottomWidth: 3, borderBottomColor: C.ink, paddingBottom: S.lg }}>
        <Eyebrow>Connection</Eyebrow>
        <T variant="display">Settings</T>
      </View>
      <Card style={{ gap: S.md, maxWidth: 640 }}>
        <Field label="API address" value={url} onChangeText={setUrl} autoCapitalize="none" autoCorrect={false} placeholder="https://remates-api.<you>.workers.dev" />
        <Field label="API token" value={token} onChangeText={setToken} autoCapitalize="none" autoCorrect={false} secureTextEntry />
        <Row><Button label="Save & test" onPress={save} loading={busy} /></Row>
        {status && <T style={{ color: status.startsWith('Failed') ? C.alert : C.bid }}>{status}</T>}
      </Card>
      <Card style={{ gap: S.sm, maxWidth: 640 }}>
        <Eyebrow>About the numbers</Eyebrow>
        <T variant="small">Lots are scraped daily from the Función Judicial, BIESS and CFN (Banco del Pacífico, BanEcuador) portals. Scores, market values and suggested bids are estimates from the published appraisals and comparable auction lots, not market listings. Check the title, the property and real asking prices before you commit a deposit.</T>
      </Card>
    </Screen>
  );
}
