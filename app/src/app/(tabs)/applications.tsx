import { Link } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { LotCard } from '@/components/lot-card';

import { Button, Card, Chip, Empty, ErrorBox, Eyebrow, Field, Figure, Loading, Row, Screen, T } from '@/components/ui';
import { C, F, MaxWidth, R, S } from '@/constants/theme';
import { api, useApi } from '@/lib/api';
import { daysUntil, inDays, roundLabel, shortDate, sourceLabel, title, typeLabel, usd } from '@/lib/format';
import { stepTexts } from '@/lib/checklists';
import { readInvestor } from '@/lib/investor';
import type { Application, WatchEntry } from '@/lib/types';
import { t } from '@/lib/i18n';

const STATUSES = [
  ['preparing', 'Preparing'], ['docs_submitted', 'Docs in'], ['deposit_ready', 'Deposit ready'],
  ['bid_placed', 'Bid placed'], ['won', 'Won'], ['lost', 'Lost'], ['withdrawn', 'Withdrawn'],
] as const;
const ACTIVE = new Set(['watching', 'preparing', 'docs_submitted', 'deposit_ready', 'bid_placed']);
type Seg = 'watching' | 'bidding' | 'closed';

export default function MyLots() {
  const { data, error, loading, refetch, setData } = useApi(() => api.applications(), 'applications');
  const watch = useApi(() => api.watchlist(), 'watchlist');
  const investor = useApi(() => readInvestor(), 'investor');
  const budget = investor.data?.budget ?? null;
  const [seg, setSeg] = useState<Seg>('watching');
  const { width } = useWindowDimensions();

  const patch = async (id: string, body: Record<string, unknown>) => {
    const updated = await api.updateApplication(id, body);
    setData((cur) => cur?.map((a) => (a.id === id ? { ...a, ...updated } : a)) ?? null);
  };

  const apps = data ?? [];
  const bidding = apps.filter((a) => ACTIVE.has(a.status));
  const closed = apps.filter((a) => !ACTIVE.has(a.status));
  const list = (seg === 'bidding' ? bidding : closed).sort((a, b) => (a.lot_snapshot.auction_date ?? '').localeCompare(b.lot_snapshot.auction_date ?? ''));
  const committed = bidding.reduce((s, a) => s + (a.bid_amount ?? 0), 0);
  const deposits = bidding.reduce((s, a) => s + (a.bid_amount ?? 0) * (a.payment === 'plazo' ? 0.15 : 0.1), 0);
  const saved = watch.data ?? [];
  const changed = saved.filter((w) => Object.keys(w.changes).length).length;

  const cols = width >= 1100 ? 3 : width >= 700 ? 2 : 1;
  const inner = Math.min(width, MaxWidth) - S.lg * 2;
  const cardW = cols === 1 ? inner : (inner - S.md * (cols - 1)) / cols;

  return (
    <Screen>
      <View style={styles.mast}>
        <View style={{ gap: 6, flex: 1, minWidth: 240 }}>
          <Eyebrow>{t('Private to this device')}</Eyebrow>
          <T variant="display">{t('My lots')}</T>
        </View>
        {seg === 'watching' ? (
          <Row gap={S.xl} wrap style={{ alignItems: 'flex-start' }}>
            <Figure label={t('Saved')} value={String(saved.length)} />
            <Figure label={t('Changed since saved')} value={String(changed)} tone={changed ? C.accent : undefined} />
          </Row>
        ) : (
          <Row gap={S.xl} wrap style={{ alignItems: 'flex-start' }}>
            <Figure style={{ minWidth: 145, flexBasis: 145 }} label={t('Planned bids')} value={usd(committed)} tone={budget != null && committed > budget ? C.alert : undefined}
              sub={budget != null ? t(committed > budget ? 'over your {b} budget' : 'of your {b} budget', { b: usd(budget) }) : undefined} />
            <Figure style={{ minWidth: 145, flexBasis: 145 }} label={t('Deposits needed')} value={usd(deposits)} tone={C.accent} />
          </Row>
        )}
      </View>
      <Row gap={6} wrap>
        <Chip role="tab" label={t('Watching')} active={seg === 'watching'} onPress={() => setSeg('watching')} count={saved.length} />
        <Chip role="tab" label={t('Bidding')} active={seg === 'bidding'} onPress={() => setSeg('bidding')} count={bidding.length} />
        <Chip role="tab" label={t('Closed')} active={seg === 'closed'} onPress={() => setSeg('closed')} count={closed.length} />
      </Row>

      {seg === 'watching' ? (
        watch.error ? <ErrorBox error={watch.error} onRetry={watch.refetch} />
          : watch.loading && !watch.data ? <Loading />
          : !saved.length ? <Empty title={t('Nothing saved yet')} body={t('Tap Save on any lot to keep an eye on it. You’ll see here when its price drops, its date moves or it leaves the portal. When you’re ready, open it and tap Plan a bid.')} />
          : (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: S.md }}>
              {saved.map((w) => <WatchItem key={w.lot_id} w={w} width={cardW} onRemoved={watch.refetch} />)}
            </View>
          )
      ) : error ? <ErrorBox error={error} onRetry={refetch} />
        : loading && !data ? <Loading />
        : !list.length ? <Empty title={t(seg === 'bidding' ? 'No bids planned' : 'Nothing closed yet')} body={t('Open any lot and tap Plan a bid to get its step-by-step plan with due dates. Nothing is sent to the court or the bank.')} />
        : list.map((a) => <AppCard key={a.id} a={a} patch={patch} onDelete={async () => { await api.deleteApplication(a.id); refetch(); }} />)}
    </Screen>
  );
}

function WatchItem({ w, width, onRemoved }: { w: WatchEntry; width: number; onRemoved: () => void }) {
  const c = w.changes;
  const notes: { text: string; good?: boolean }[] = [];
  if (c.gone) notes.push({ text: t('No longer listed: auctioned, withdrawn or past its deadline') });
  if (c.price_from !== undefined && w.lot) {
    const down = (w.lot.base_value ?? 0) < (c.price_from ?? 0);
    notes.push({ text: t(down ? 'Min bid down: {a} → {b}' : 'Min bid up: {a} → {b}', { a: usd(c.price_from), b: usd(w.lot.base_value) }), good: down });
  }
  if (c.round_from !== undefined && w.lot) notes.push({ text: t('New round: {r}', { r: roundLabel(w.lot.round) ?? t('relisted') }), good: true });
  if (c.date_from && w.lot) notes.push({ text: t('Date moved: {a} → {b}', { a: shortDate(c.date_from), b: shortDate(w.lot.auction_date) }) });

  if (!w.lot) {
    const l = w.saved;
    return (
      <Card style={{ width, gap: S.sm, opacity: 0.85 }}>
        <T variant="eyebrow">{sourceLabel(l.source, l.institution)} · {l.code}</T>
        <T variant="h3">{typeLabel(l.type)} · {title(l.canton)}</T>
        <T variant="small">{title(l.province)} · {t('was {p} on {d}', { p: usd(l.base_value), d: shortDate(l.auction_date) })}</T>
        <T style={{ color: C.alert }}>{notes[0].text}</T>
        <Row><Button kind="ghost" label={t('Remove')} onPress={async () => { await api.unwatch(w.lot_id); onRemoved(); }} /></Row>
      </Card>
    );
  }
  return (
    <View style={{ width, gap: 6 }}>
      {notes.map((n) => (
        <View key={n.text} style={[styles.note, n.good && { backgroundColor: C.bidSoft, borderColor: C.bid }]}>
          <T style={[styles.noteText, n.good && { color: C.bid }]}>{n.text}</T>
        </View>
      ))}
      <LotCard lot={w.lot} width="100%" onSaveChange={(on) => { if (!on) onRemoved(); }} />
    </View>
  );
}

function AppCard({ a, patch, onDelete }: { a: Application; patch: (id: string, b: Record<string, unknown>) => Promise<void>; onDelete: () => void }) {
  const [open, setOpen] = useState(false);
  const [bid, setBid] = useState(String(a.bid_amount ?? ''));
  const lot = a.lot_snapshot;
  const done = a.checklist.filter((s) => s.done).length;
  const next = a.checklist.find((s) => !s.done);
  const d = daysUntil(lot.auction_date);
  const pct = a.payment === 'plazo' ? 0.15 : 0.1;
  const overBudget = a.bid_amount != null && a.max_bid != null && a.bid_amount > a.max_bid;
  // step texts in the current language (stored plans keep the language they were created in)
  const texts = useMemo(() => stepTexts(lot as any, a.payment, t), [lot, a.payment]);
  const text = (s: { key: string; title: string; detail: string }) => texts[s.key] ?? s;

  return (
    <Card style={{ gap: S.md, padding: 0, overflow: 'hidden' }}>
      <Pressable onPress={() => setOpen((x) => !x)} accessibilityRole="button" aria-expanded={open} accessibilityState={{ expanded: open }} style={{ padding: S.lg, gap: S.sm }}>
        <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }} wrap>
          <View style={{ flex: 1, minWidth: 220, gap: 2 }}>
            <T variant="eyebrow">{sourceLabel(lot.source, lot.institution)} · {lot.code}</T>
            <T variant="h2">{typeLabel(lot.type)} · {title(lot.canton)}</T>
            <T variant="small">{title(lot.province)} · {t('auction')} {shortDate(lot.auction_date)} ({inDays(d)})</T>
          </View>
          <View style={{ alignItems: 'flex-end', gap: 4 }}>
            <T style={{ fontFamily: F.monoBold, fontSize: 22 }}>{usd(a.bid_amount)}</T>
            <T variant="small">{t('deposit')} {usd((a.bid_amount ?? 0) * pct)} ({a.payment === 'plazo' ? '15%' : '10%'})</T>
          </View>
        </Row>
        <View style={styles.progress}><View style={[styles.bar, { width: `${(100 * done) / Math.max(1, a.checklist.length)}%` }]} /></View>
        <Row style={{ justifyContent: 'space-between' }} wrap>
          <T variant="small">{t('{done}/{n} steps', { done, n: a.checklist.length })}{next ? ` · ${t('next')}: ${text(next).title}` : ` · ${t('all done')}`}{next?.due ? ` (${inDays(daysUntil(next.due))})` : ''}</T>
          <T style={styles.status}>{t(a.status.replace('_', ' '))}</T>
        </Row>
      </Pressable>

      {open && (
        <View style={{ paddingHorizontal: S.lg, paddingBottom: S.lg, gap: S.md }}>
          <Row wrap gap={6}>
            {STATUSES.map(([k, l]) => <Chip key={k} label={t(l)} active={a.status === k} onPress={() => patch(a.id, { status: k })} />)}
          </Row>
          <Row wrap gap={S.md} style={{ alignItems: 'flex-end' }}>
            <Field label={t('Your bid')} prefix="$" value={bid} onChangeText={setBid} keyboardType="numeric" onBlur={() => patch(a.id, { bid_amount: Number(bid) || null })} />
            <Row gap={6}>
              <Chip label={t('Cash 10%')} active={a.payment === 'contado'} onPress={() => patch(a.id, { payment: 'contado' })} />
              <Chip label={t('Instalments 15%')} active={a.payment === 'plazo'} onPress={() => patch(a.id, { payment: 'plazo' })} />
            </Row>
          </Row>
          {overBudget && <T style={{ color: C.alert }}>{t('Above your max bid of {m} for your target margin.', { m: usd(a.max_bid) })}</T>}

          <View style={{ gap: 2 }}>
            {a.checklist.map((s) => {
              const n = daysUntil(s.due);
              const late = !s.done && n != null && n < 0;
              return (
                <Pressable key={s.key} onPress={() => patch(a.id, { toggle: s.key })}
                  accessibilityRole="checkbox" aria-checked={s.done} accessibilityState={{ checked: s.done }}
                  style={({ hovered }: any) => [styles.step, hovered && { backgroundColor: C.paper }]}>
                  <View style={[styles.box, s.done && { backgroundColor: C.bid, borderColor: C.bid }]}>{s.done && <T style={{ color: C.paper, fontFamily: F.monoBold, fontSize: 12 }}>✓</T>}</View>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Row style={{ justifyContent: 'space-between' }} wrap>
                      <T variant="bodyMed" style={s.done ? { color: C.inkFaint, textDecorationLine: 'line-through' } : undefined}>{text(s).title}</T>
                      {s.due && <T style={[styles.due, late && { color: C.alert }]}>{shortDate(s.due)} · {inDays(n)}</T>}
                    </Row>
                    {!s.done && <T variant="small">{text(s).detail}</T>}
                    {!s.done && s.url && (
                      <Pressable onPress={() => WebBrowser.openBrowserAsync(s.url!)}><T style={{ fontFamily: F.bodySemi, fontSize: 13, color: C.accent }}>{t('Open portal ↗')}</T></Pressable>
                    )}
                  </View>
                </Pressable>
              );
            })}
          </View>
          <Row gap={S.sm} wrap>
            <Link href={{ pathname: '/lot/[id]', params: { id: a.lot_id } }} asChild><Pressable><T style={{ fontFamily: F.bodySemi, color: C.accent }}>{t('Open lot analysis →')}</T></Pressable></Link>
            <View style={{ flex: 1 }} />
            <Button kind="ghost" label={t('Remove')} onPress={onDelete} />
          </Row>
        </View>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  mast: { flexDirection: 'row', flexWrap: 'wrap', gap: S.lg, justifyContent: 'space-between', alignItems: 'flex-end', borderBottomWidth: 3, borderBottomColor: C.ink, paddingBottom: S.lg },
  progress: { height: 6, backgroundColor: C.paperDeep, borderRadius: 3, overflow: 'hidden' },
  bar: { height: 6, backgroundColor: C.bid },
  status: { fontFamily: F.mono, fontSize: 12, color: C.accent, textTransform: 'uppercase', letterSpacing: 0.8 },
  step: { flexDirection: 'row', gap: S.md, paddingVertical: 10, paddingHorizontal: 6, borderRadius: R.sm, borderBottomWidth: 1, borderBottomColor: C.rule },
  box: { width: 22, height: 22, borderRadius: 4, borderWidth: 1.5, borderColor: C.ink, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  note: { borderWidth: 1, borderColor: C.accent, backgroundColor: C.paper, borderRadius: R.sm, paddingHorizontal: 10, paddingVertical: 6 },
  noteText: { fontFamily: F.bodySemi, fontSize: 13, color: C.accent },
  due: { fontFamily: F.mono, fontSize: 12, color: C.inkSoft },
});
