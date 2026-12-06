import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { C, S } from '@/constants/theme';
import { api, invalidateAll } from '@/lib/api';
import { usd } from '@/lib/format';
import { DEFAULT_INVESTOR, type Investor, readInvestor, writeInvestor } from '@/lib/investor';
import { hiddenByBudget, reloadSnapshot } from '@/lib/static-backend';

import { Button, Card, Eyebrow, Field, Row, T } from './ui';
import { t } from '@/lib/i18n';

const n = (s: string, fallback = 0) => { const t = s.replace(/[^\d.]/g, ''); const v = Number(t); return t && Number.isFinite(v) ? v : fallback; };
const opt = (s: string) => (s.trim() ? n(s) || null : null);

/** Your margin, costs and budget. Saving re-runs every lot's max bid and BID/PASS verdict on this device. */
export function InvestorCard() {
  const [f, setF] = useState<Record<keyof Investor, string> | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const summarise = async () => {
    const [bid, hidden] = await Promise.all([api.lots({ verdict: 'BID', limit: 0 }), hiddenByBudget()]);
    setMsg(t('{n} lots worth bidding with these numbers', { n: bid.total }) + (hidden ? t('; {n} above your max price are hidden', { n: hidden }) : '') + '.');
  };

  // loading saved settings from storage (external state)
  useEffect(() => {
    readInvestor().then((i) => setF({
      margin: String(i.margin), risky_add: String(i.risky_add), closing: String(i.closing), vehicle_closing: String(i.vehicle_closing),
      max_price: i.max_price ? String(i.max_price) : '', budget: i.budget ? String(i.budget) : '',
    }));
    // eslint-disable-next-line react-hooks/set-state-in-effect
    summarise();
  }, []);

  if (!f) return null;
  const set = (k: keyof Investor) => (v: string) => setF({ ...f, [k]: v });
  const save = async (values = f) => {
    setBusy(true);
    try {
      await writeInvestor({
        // an emptied field means "back to the default", not 0%
        margin: n(values.margin, DEFAULT_INVESTOR.margin), risky_add: n(values.risky_add, DEFAULT_INVESTOR.risky_add), closing: n(values.closing, DEFAULT_INVESTOR.closing),
        vehicle_closing: n(values.vehicle_closing, DEFAULT_INVESTOR.vehicle_closing),
        max_price: opt(values.max_price), budget: opt(values.budget),
      });
      reloadSnapshot(); invalidateAll();
      await summarise();
    } finally { setBusy(false); }
  };
  const reset = () => {
    const d = { margin: String(DEFAULT_INVESTOR.margin), risky_add: String(DEFAULT_INVESTOR.risky_add), closing: String(DEFAULT_INVESTOR.closing), vehicle_closing: String(DEFAULT_INVESTOR.vehicle_closing), max_price: '', budget: '' };
    setF(d); save(d);
  };

  return (
    <Card style={{ gap: S.md }}>
      <Eyebrow>{t('Your numbers')}</Eyebrow>
      <T variant="small">
        {t('Max bid = resale value × (1 − margin) − repairs − eviction costs, then less closing costs. A lot is worth bidding when its minimum bid plus a normal winning premium fits under that. Change these and every lot on the board is re-checked.')}
      </T>
      <Row gap={S.md} wrap>
        <Field containerStyle={{ flexBasis: '45%' }} label={t('Target margin')} suffix="%" value={f.margin} onChangeText={set('margin')} keyboardType="numeric" />
        <Field containerStyle={{ flexBasis: '45%' }} label={t('Extra for risky lots')} suffix="%" value={f.risky_add} onChangeText={set('risky_add')} keyboardType="numeric" />
      </Row>
      <Row gap={S.md} wrap>
        <Field containerStyle={{ flexBasis: '45%' }} label={t('Closing costs')} suffix="%" value={f.closing} onChangeText={set('closing')} keyboardType="numeric" />
        <Field containerStyle={{ flexBasis: '45%' }} label={t('Vehicle closing')} suffix="%" value={f.vehicle_closing} onChangeText={set('vehicle_closing')} keyboardType="numeric" />
      </Row>
      <Row gap={S.md} wrap>
        <Field containerStyle={{ flexBasis: '45%' }} label={t('Max price per lot')} prefix="$" value={f.max_price} onChangeText={set('max_price')} keyboardType="numeric" placeholder={t('No limit')} />
        <Field containerStyle={{ flexBasis: '45%' }} label={t('Total budget')} prefix="$" value={f.budget} onChangeText={set('budget')} keyboardType="numeric" placeholder={t('No limit')} />
      </Row>
      <T variant="small">
        {t('Risky lots are ones with shared ownership, squatters or legal disputes. Vehicles also carry a reconditioning reserve that grows with age and mileage (1% under 5 years up to 10% over 15, plus 4 to 8% above 200,000 km). Max price hides lots whose minimum bid is above it. Total budget is checked against your planned bids in My lots')}{f.budget ? ` (${usd(n(f.budget))})` : ''}.
      </T>
      <Row gap={S.sm} wrap>
        <Button label={t('Save and re-check lots')} onPress={() => save()} loading={busy} />
        <Button kind="ghost" label={t('Reset to defaults')} onPress={reset} />
      </Row>
      {msg && <View><T style={{ color: C.bid }}>{msg}</T></View>}
    </Card>
  );
}
