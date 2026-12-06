import { useEffect, useState } from 'react';
import { Platform, Pressable, useWindowDimensions, View } from 'react-native';

import { InvestorCard } from '@/components/investor-card';
import { Button, Card, Chip, Eyebrow, Field, Row, Screen, T } from '@/components/ui';
import { C, F, R, S } from '@/constants/theme';
import { api, getConfig, invalidateAll, loadConfig, MODE, saveConfig, useApi } from '@/lib/api';
import { exportPersonalData, importPersonalData, reloadSnapshot } from '@/lib/static-backend';
import { shortDate } from '@/lib/format';
import { setLang, t, useLang } from '@/lib/i18n';
import type { BuyerProfile } from '@/lib/types';

const PROFILE_FIELDS: [keyof BuyerProfile, string, string][] = [
  ['foreigner', 'I’m buying as a foreigner', 'Adds ID and border-zone steps, and shows which lots you can legally buy.'],
  ['abroad', 'I’ll be outside Ecuador during the process', 'Adds a power-of-attorney step so a representative can bid and sign for you.'],
  ['has_cedula', 'I have an Ecuadorian cédula', 'Skips the ID step.'],
  ['has_ec_bank', 'I have an Ecuadorian bank account', 'Skips the bank-account step. Deposits must be paid locally.'],
];

export default function Settings() {
  const lang = useLang();
  const [url, setUrl] = useState(getConfig().url);
  const [token, setToken] = useState(getConfig().token);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const profile = useApi(() => api.profile(), 'profile');
  const facets = useApi(() => api.facets(), 'facets');
  const [backupMsg, setBackupMsg] = useState<{ text: string; error?: boolean } | null>(null);

  const doExport = async () => {
    const data = await exportPersonalData();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `knockdown-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setBackupMsg({ text: t('Exported {n} bids.', { n: data.applications.length }) });
  };
  const doImport = () => {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = 'application/json';
    input.onchange = async () => {
      try {
        const file = input.files?.[0]; if (!file) return;
        await importPersonalData(JSON.parse(await file.text()));
        invalidateAll();
        setBackupMsg({ text: t('Backup restored.') });
      } catch (e) { setBackupMsg({ text: t('Import failed: {e}', { e: (e as Error).message }), error: true }); }
    };
    input.click();
  };

  useEffect(() => { loadConfig().then((c) => { setUrl(c.url); setToken(c.token); }); }, []);

  const save = async () => {
    setBusy(true); setStatus(null);
    try {
      await saveConfig({ url, token });
      const f = await api.facets();
      setStatus(t('Connected. {n} lots, last sync {d}.', { n: f.sources.reduce((a, s) => a + s.n, 0), d: f.last_sync ? shortDate(f.last_sync.updated_at) : t('never') }));
    } catch (e) {
      setStatus(`${t("Failed")}: ${(e as Error).message}`);
    } finally { setBusy(false); }
  };

  const toggle = async (k: keyof BuyerProfile) => {
    if (!profile.data) return;
    profile.setData({ ...profile.data, [k]: !profile.data[k] });
    profile.setData(await api.saveProfile({ [k]: !profile.data[k] }));
  };

  const { width } = useWindowDimensions();
  const wide = width >= 900;
  const openCount = facets.data?.sources.reduce((a, s) => a + s.n, 0) ?? 0;

  const langCard = (
    <Card style={{ gap: S.sm }}>
      <Eyebrow>{t('Language')}</Eyebrow>
      <Row gap={6}>
        <Chip label="English" active={lang === 'en'} onPress={() => setLang('en')} />
        <Chip label="Español" active={lang === 'es'} onPress={() => setLang('es')} />
      </Row>
      <T variant="small">{t('Court and bank texts stay in Spanish, as published.')}</T>
    </Card>
  );

  const profileCard = (
    <Card style={{ gap: S.md }}>
      <Eyebrow>{t('Buyer profile')}</Eyebrow>
      <T variant="small">{t('Shapes the step-by-step plan for new bids. Existing bids update when you change cash/instalments.')}</T>
      {PROFILE_FIELDS.map(([k, label, help]) => {
        const on = !!profile.data?.[k];
        return (
          <Pressable key={k} onPress={() => toggle(k)} accessibilityRole="switch" aria-checked={on} accessibilityState={{ checked: on }}
            accessibilityLabel={t(label)} style={{ flexDirection: 'row', gap: S.md, alignItems: 'flex-start', paddingVertical: 6 }}>
            <View style={{ width: 40, height: 24, borderRadius: 12, backgroundColor: on ? C.bid : C.rule, padding: 2, marginTop: 1 }}>
              <View style={{ width: 20, height: 20, borderRadius: 10, backgroundColor: C.card, marginLeft: on ? 16 : 0 }} />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <T variant="bodyMed">{t(label)}</T>
              <T variant="small">{t(help)}</T>
            </View>
          </Pressable>
        );
      })}
    </Card>
  );

  const dataCard = MODE === 'static' ? (
    <Card style={{ gap: S.md }}>
      <Eyebrow>{t('Data')}</Eyebrow>
      <T>
        {facets.data?.last_sync
          ? t('{n} upcoming lots, updated {d}.', { n: openCount.toLocaleString('en-US'), d: shortDate(facets.data.last_sync.updated_at) })
          : t('Loading…')}{' '}
        {t('The board refreshes every morning from the court, BIESS and CFN portals.')}
      </T>
      <Row><Button kind="ghost" label={t('Reload data')} onPress={() => { reloadSnapshot(); invalidateAll(); }} /></Row>
    </Card>
  ) : null;

  const backupCard = MODE === 'static' ? (
    <Card style={{ gap: S.md }}>
      <Eyebrow>{t('Your bids are stored on this device')}</Eyebrow>
      <T variant="small">{t('Saved lots, bid plans, saved scenarios, your numbers and buyer profile stay in this browser. Export a backup now and then, or to move them to another device.')}</T>
      {Platform.OS === 'web' ? (
        <Row gap={S.sm} wrap>
          <Button kind="ghost" label={t('Export backup')} onPress={doExport} />
          <Button kind="ghost" label={t('Import backup')} onPress={doImport} />
        </Row>
      ) : <T variant="small">{t('Backup export is available on the web version.')}</T>}
      {backupMsg && <T style={{ color: backupMsg.error ? C.alert : C.bid }}>{backupMsg.text}</T>}
    </Card>
  ) : null;

  const connectionCard = MODE === 'remote' ? (
    <Card style={{ gap: S.md }}>
      <Eyebrow>{t('Connection')}</Eyebrow>
      <Field label={t('API address')} value={url} onChangeText={setUrl} autoCapitalize="none" autoCorrect={false} placeholder="https://knockdown-api.<you>.workers.dev" />
      <Field label={t('API token')} value={token} onChangeText={setToken} autoCapitalize="none" autoCorrect={false} secureTextEntry />
      <Row><Button label={t('Save & test')} onPress={save} loading={busy} /></Row>
      {status && <T style={{ color: status.startsWith(t('Failed')) ? C.alert : C.bid }}>{status}</T>}
    </Card>
  ) : null;

  const aboutCard = (
    <Card style={{ gap: S.sm, borderRadius: R.lg }}>
      <Eyebrow>{t('About the numbers')}</Eyebrow>
      <T variant="small">{t('Lots are scraped daily from the Función Judicial, BIESS and CFN (Banco del Pacífico, BanEcuador) portals. Scores, market values and suggested bids are estimates from the published appraisals and comparable auction lots, not market listings. Border-zone flags are per canton. Check the title, the parcel and real asking prices before you commit a deposit.')}</T>
      <T style={{ fontFamily: F.mono, fontSize: 12, color: C.inkFaint }}>KNOCKDOWN · ECUADOR</T>
    </Card>
  );

  return (
    <Screen>
      <View style={{ gap: 6, borderBottomWidth: 3, borderBottomColor: C.ink, paddingBottom: S.lg }}>
        <Eyebrow>{t('Account')}</Eyebrow>
        <T variant="display">{t('Settings')}</T>
      </View>

      {wide ? (
        <View style={{ flexDirection: 'row', gap: S.lg, alignItems: 'flex-start' }}>
          <View style={{ flex: 1.15, gap: S.lg }}>
            {MODE === 'static' && <InvestorCard />}
            {profileCard}
          </View>
          <View style={{ flex: 1, gap: S.lg }}>
            {langCard}
            {dataCard}
            {backupCard}
            {connectionCard}
            {aboutCard}
          </View>
        </View>
      ) : (
        <View style={{ gap: S.lg }}>
          {langCard}
          {MODE === 'static' && <InvestorCard />}
          {profileCard}
          {dataCard}
          {backupCard}
          {connectionCard}
          {aboutCard}
        </View>
      )}
    </Screen>
  );
}
