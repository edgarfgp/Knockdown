import { Link } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Button, Card, Chip, Empty, ErrorBox, Eyebrow, Field, Figure, Loading, Row, Screen, T } from '@/components/ui';
import { C, F, R, S } from '@/constants/theme';
import { api, useApi } from '@/lib/api';
import { daysUntil, inDays, shortDate, sourceLabel, title, usd } from '@/lib/format';
import type { Application } from '@/lib/types';

const STATUSES = [
  ['watching', 'Watching'], ['preparing', 'Preparing'], ['docs_submitted', 'Docs in'], ['deposit_ready', 'Deposit ready'],
  ['bid_placed', 'Bid placed'], ['won', 'Won'], ['lost', 'Lost'], ['withdrawn', 'Withdrawn'],
] as const;
const ACTIVE = new Set(['watching', 'preparing', 'docs_submitted', 'deposit_ready', 'bid_placed']);

export default function Applications() {
  const { data, error, loading, refetch, setData } = useApi(() => api.applications(), 'applications');
  const [tab, setTab] = useState<'active' | 'closed'>('active');

  const patch = async (id: string, body: Record<string, unknown>) => {
    const updated = await api.updateApplication(id, body);
    setData((cur) => cur?.map((a) => (a.id === id ? { ...a, ...updated } : a)) ?? null);
  };

  const list = (data ?? []).filter((a) => (tab === 'active' ? ACTIVE.has(a.status) : !ACTIVE.has(a.status)))
    .sort((a, b) => (a.lot_snapshot.auction_date ?? '').localeCompare(b.lot_snapshot.auction_date ?? ''));
  const committed = (data ?? []).filter((a) => ACTIVE.has(a.status)).reduce((s, a) => s + (a.bid_amount ?? 0), 0);
  const deposits = (data ?? []).filter((a) => ACTIVE.has(a.status)).reduce((s, a) => s + (a.bid_amount ?? 0) * (a.payment === 'plazo' ? 0.15 : 0.1), 0);

  return (
    <Screen>
      <View style={styles.mast}>
        <View style={{ gap: 6, flex: 1, minWidth: 240 }}>
          <Eyebrow>Your bids</Eyebrow>
          <T variant="display">Applications</T>
        </View>
        <Row gap={S.xl} wrap>
          <Figure label="Planned bids" value={usd(committed)} />
          <Figure label="Deposits needed" value={usd(deposits)} tone={C.accent} />
        </Row>
      </View>
      <Row gap={6}>
        <Chip label="Active" active={tab === 'active'} onPress={() => setTab('active')} count={(data ?? []).filter((a) => ACTIVE.has(a.status)).length} />
        <Chip label="Closed" active={tab === 'closed'} onPress={() => setTab('closed')} count={(data ?? []).filter((a) => !ACTIVE.has(a.status)).length} />
      </Row>
      {error ? <ErrorBox error={error} onRetry={refetch} />
        : loading && !data ? <Loading />
        : !list.length ? <Empty title={tab === 'active' ? 'No bids in progress' : 'Nothing closed yet'} body="Open a lot on the board and tap Track this lot to build its step-by-step plan. Tracking is private to this device; nothing is sent to the court or the bank." />
        : list.map((a) => <AppCard key={a.id} a={a} patch={patch} onDelete={async () => { await api.deleteApplication(a.id); refetch(); }} />)}
    </Screen>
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

  return (
    <Card style={{ gap: S.md, padding: 0, overflow: 'hidden' }}>
      <Pressable onPress={() => setOpen((x) => !x)} style={{ padding: S.lg, gap: S.sm }}>
        <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }} wrap>
          <View style={{ flex: 1, minWidth: 220, gap: 2 }}>
            <T variant="eyebrow">{sourceLabel(lot.source, lot.institution)} · {lot.code}</T>
            <T variant="h2">{lot.type} · {title(lot.canton)}</T>
            <T variant="small">{title(lot.province)} · auction {shortDate(lot.auction_date)} ({inDays(d)})</T>
          </View>
          <View style={{ alignItems: 'flex-end', gap: 4 }}>
            <T style={{ fontFamily: F.monoBold, fontSize: 22 }}>{usd(a.bid_amount)}</T>
            <T variant="small">deposit {usd((a.bid_amount ?? 0) * pct)} ({a.payment === 'plazo' ? '15%' : '10%'})</T>
          </View>
        </Row>
        <View style={styles.progress}><View style={[styles.bar, { width: `${(100 * done) / Math.max(1, a.checklist.length)}%` }]} /></View>
        <Row style={{ justifyContent: 'space-between' }} wrap>
          <T variant="small">{done}/{a.checklist.length} steps{next ? ` · next: ${next.title}` : ' · all done'}{next?.due ? ` (${inDays(daysUntil(next.due))})` : ''}</T>
          <T style={styles.status}>{a.status.replace('_', ' ')}</T>
        </Row>
      </Pressable>

      {open && (
        <View style={{ paddingHorizontal: S.lg, paddingBottom: S.lg, gap: S.md }}>
          <Row wrap gap={6}>
            {STATUSES.map(([k, l]) => <Chip key={k} label={l} active={a.status === k} onPress={() => patch(a.id, { status: k })} />)}
          </Row>
          <Row wrap gap={S.md} style={{ alignItems: 'flex-end' }}>
            <Field label="Your bid" prefix="$" value={bid} onChangeText={setBid} keyboardType="numeric" onBlur={() => patch(a.id, { bid_amount: Number(bid) || null })} />
            <Row gap={6}>
              <Chip label="Cash 10%" active={a.payment === 'contado'} onPress={() => patch(a.id, { payment: 'contado' })} />
              <Chip label="Instalments 15%" active={a.payment === 'plazo'} onPress={() => patch(a.id, { payment: 'plazo' })} />
            </Row>
          </Row>
          {overBudget && <T style={{ color: C.alert }}>Above your max bid of {usd(a.max_bid)} for a 20% margin.</T>}

          <View style={{ gap: 2 }}>
            {a.checklist.map((s) => {
              const n = daysUntil(s.due);
              const late = !s.done && n != null && n < 0;
              return (
                <Pressable key={s.key} onPress={() => patch(a.id, { toggle: s.key })} style={({ hovered }: any) => [styles.step, hovered && { backgroundColor: C.paper }]}>
                  <View style={[styles.box, s.done && { backgroundColor: C.bid, borderColor: C.bid }]}>{s.done && <T style={{ color: C.paper, fontFamily: F.monoBold, fontSize: 12 }}>✓</T>}</View>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Row style={{ justifyContent: 'space-between' }} wrap>
                      <T variant="bodyMed" style={s.done ? { color: C.inkFaint, textDecorationLine: 'line-through' } : undefined}>{s.title}</T>
                      {s.due && <T style={[styles.due, late && { color: C.alert }]}>{shortDate(s.due)} · {inDays(n)}</T>}
                    </Row>
                    {!s.done && <T variant="small">{s.detail}</T>}
                    {!s.done && s.url && (
                      <Pressable onPress={() => WebBrowser.openBrowserAsync(s.url!)}><T style={{ fontFamily: F.bodySemi, fontSize: 13, color: C.accent }}>Open portal ↗</T></Pressable>
                    )}
                  </View>
                </Pressable>
              );
            })}
          </View>
          <Row gap={S.sm} wrap>
            <Link href={{ pathname: '/lot/[id]', params: { id: a.lot_id } }} asChild><Pressable><T style={{ fontFamily: F.bodySemi, color: C.accent }}>Open lot analysis →</T></Pressable></Link>
            <View style={{ flex: 1 }} />
            <Button kind="ghost" label="Remove" onPress={onDelete} />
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
  status: { fontFamily: F.mono, fontSize: 11, color: C.accent, textTransform: 'uppercase', letterSpacing: 1 },
  step: { flexDirection: 'row', gap: S.md, paddingVertical: 10, paddingHorizontal: 6, borderRadius: R.sm, borderBottomWidth: 1, borderBottomColor: C.rule },
  box: { width: 22, height: 22, borderRadius: 4, borderWidth: 1.5, borderColor: C.ink, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  due: { fontFamily: F.mono, fontSize: 12, color: C.inkSoft },
});
