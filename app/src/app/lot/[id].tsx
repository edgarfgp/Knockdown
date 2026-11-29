import { Link, router, Stack, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useMemo, useState } from 'react';
import { Platform, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { LotMiniMap } from '@/components/lot-mini-map';
import { PhotoGallery } from '@/components/photo-gallery';
import { SaveButton } from '@/components/save-button';
import { Button, Card, Chip, Empty, ErrorBox, Eyebrow, Field, Figure, Loading, Row, Rule, Screen, Stamp, T } from '@/components/ui';
import { C, F, R, S } from '@/constants/theme';
import { api, useApi } from '@/lib/api';
import { calcBid, rentalView } from '@/lib/bid';
import { readInvestor } from '@/lib/investor';
import { BORDER_LABEL, compactUsd, daysUntil, FLAG_LABEL, inDays, roundLabel, shortDate, sourceLabel, title, typeLabel, usd, vehicleFacts, vehicleName } from '@/lib/format';
import type { Lot } from '@/lib/types';

export default function LotScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, error, loading, refetch } = useApi(() => api.lot(id), id);
  const { width } = useWindowDimensions();
  const wide = width >= 900;

  if (error && /not found/i.test(error.message)) return (
    <Screen>
      <Empty title="This lot is no longer listed" body="It has been auctioned, withdrawn or moved past its deadline. If you saved it, it stays in My lots with its last known details." />
      <View style={{ alignItems: 'center' }}><Button label="Back to the board" onPress={() => router.replace('/')} /></View>
    </Screen>
  );
  if (error) return <Screen><ErrorBox error={error} onRetry={refetch} /></Screen>;
  if (loading || !data) return <Screen><Loading /></Screen>;
  const { lot, comparables, area_stats, application } = data;
  const flags = lot.flags ? lot.flags.split(', ').filter(Boolean) : [];
  const positives = lot.positives ? lot.positives.split(', ').filter(Boolean) : [];

  const photos = <PhotoGallery photos={lot.photos?.length ? lot.photos : lot.photo_url ? [lot.photo_url] : []} />;
  const numbers = (
    <Card style={{ gap: S.lg }}>
      <Row wrap gap={S.lg}>
        <Figure big label="Minimum bid" value={usd(lot.base_value)} sub={lot.base_pct != null ? `${lot.base_pct}% of ${usd(lot.appraisal)} appraisal` : undefined} />
        <Figure big label="Suggested offer" value={usd(lot.suggested_bid)} tone={C.bid} sub={lot.max_bid != null ? `walk away above ${usd(lot.max_bid)}` : undefined} />
      </Row>
      <Rule style={{ marginVertical: 0 }} />
      <Row wrap gap={S.lg}>
        <Figure label="Deposit 10%" value={usd(lot.deposit)} sub={lot.deposit_instalments ? `${usd(lot.deposit_instalments)} if paying in instalments` : undefined} />
        <Figure label="Est. market value" value={compactUsd(lot.market_value_est)} sub={lot.market_basis ?? undefined} />
        <Figure label="Est. upside" value={compactUsd(lot.est_profit)} tone={(lot.est_profit ?? 0) > 0 ? C.bid : C.alert} sub={lot.est_total_cost ? `all-in cost ${compactUsd(lot.est_total_cost)}` : undefined} />
      </Row>
    </Card>
  );
  const plan = <ApplyCard lot={lot} application={application} onChange={refetch} />;
  const border = lot.border_zone ? <BorderCard zone={lot.border_zone} canton={lot.canton} /> : null;
  const why = (
    <Card style={{ gap: S.md }}>
      <Eyebrow>Why this score</Eyebrow>
      {lot.why ? lot.why.split('; ').map((w) => <Line key={w} tone={C.bid} text={w} />) : <T variant="small">No standout signals.</T>}
      {positives.map((p) => <Line key={p} tone={C.bid} text={p.replace(/_/g, ' ')} />)}
      {flags.length > 0 && <Eyebrow color={C.alert}>Risks</Eyebrow>}
      {flags.map((f) => <Line key={f} tone={C.alert} text={FLAG_LABEL[f] ?? f} />)}
      {!!lot.needs_lawyer && <T variant="small" style={{ color: C.alert }}>Get a lawyer to review title and possession before bidding.</T>}
      {(lot.times_listed ?? 1) > 1 && <T variant="small">Listed {lot.times_listed} times: it went unsold before, so expect little competition.</T>}
    </Card>
  );
  const area = lot.type_group === 'vehicle' ? null : (
    <Card style={{ gap: S.md }}>
      <Eyebrow>Area check · {title(lot.canton)}</Eyebrow>
      {area_stats?.n ? (
        <Row wrap gap={S.lg}>
          <Figure label="This lot $/m²" value={lot.ppm2 ? usd(lot.ppm2) : '—'} />
          <Figure label="Local avg $/m²" value={area_stats.avg_ppm2 ? usd(area_stats.avg_ppm2) : '—'} sub={`${area_stats.n} similar lots`} />
        </Row>
      ) : <T variant="small">Not enough similar lots with a known area here yet.</T>}
      <Eyebrow>Comparable lots</Eyebrow>
      {comparables.length ? comparables.map((c) => <CompRow key={c.id} lot={c} />) : <T variant="small">None nearby.</T>}
    </Card>
  );
  const appraisal = <Appraisal lot={lot} />;

  return (
    <Screen>
      <Stack.Screen options={{ title: lot.code, headerShown: Platform.OS !== 'web' }} />
      {Platform.OS === 'web' && (
        <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}>
          <T style={{ fontFamily: F.bodySemi, color: C.accent }}>← Back to the board</T>
        </Pressable>
      )}
      {/* headline */}
      <View style={styles.head}>
        <View style={{ flex: 1, minWidth: 260, gap: 6 }}>
          <Row gap={8} wrap style={{ alignItems: 'center' }}>
            <View style={styles.src}><T style={styles.srcText}>{sourceLabel(lot.source, lot.institution)}</T></View>
            <T variant="eyebrow">{lot.code}{lot.round ? ` · ${roundLabel(lot.round)}` : ''}</T>
          </Row>
          <T variant="h1">{lot.type_group === 'vehicle' && vehicleName(lot) ? vehicleName(lot) : typeLabel(lot.type)}{lot.built_m2 ? ` · ${Math.round(lot.built_m2)} m² built` : ''}{lot.land_m2 ? ` · ${Math.round(lot.land_m2).toLocaleString('en-US')} m² land` : ''}</T>
          {lot.type_group === 'vehicle' && <T variant="h3" style={{ color: C.inkSoft }}>{typeLabel(lot.type)} · {vehicleFacts(lot)}</T>}
          <T variant="bodyMed" style={{ color: C.inkSoft }}>{[lot.parish, lot.canton, lot.province].filter(Boolean).map(title).join(' · ')}</T>
          {lot.address ? <T variant="small">{lot.address}</T> : null}
        </View>
        <View style={wide ? { alignItems: 'flex-end', gap: S.sm } : { flexDirection: 'row', alignItems: 'center', gap: S.md, width: '100%' }}>
          <Stamp verdict={lot.verdict} size={wide ? 'lg' : 'md'} />
          {lot.score != null && <T style={{ fontFamily: F.monoBold, fontSize: 14, color: C.inkSoft }}>SCORE {Math.round(lot.score)}/100</T>}
          {!wide && <View style={{ flex: 1 }} />}
          {!application && <SaveButton lotId={lot.id} saved={!!lot.watched} />}
        </View>
      </View>

      {wide ? (
        <View style={styles.cols}>
          <View style={{ flex: 1.35, gap: S.lg }}>
            {photos}{numbers}<Timeline lot={lot} /><Calculator lot={lot} />{appraisal}
          </View>
          <View style={{ flex: 1, gap: S.lg }}>
            {plan}{border}<LotMiniMap lot={lot} />{why}{area}
          </View>
        </View>
      ) : (
        // phone: what decides the bid first, the long court text last
        <View style={{ gap: S.lg }}>
          {photos}{numbers}{why}{plan}{border}<Timeline lot={lot} /><LotMiniMap lot={lot} /><Calculator lot={lot} />{area}{appraisal}
        </View>
      )}
    </Screen>
  );
}

function BorderCard({ zone, canton }: { zone: string; canton: string | null }) {
  return (
    <Card style={{ gap: S.sm, borderColor: C.thin, backgroundColor: C.thinSoft }}>
      <Eyebrow color={C.thin}>{BORDER_LABEL[zone]}</Eyebrow>
      <T>
        {title(canton)} reaches into the 20 km border security zone. Ecuadorians can buy normally.
        {zone === 'rural'
          ? ' This lot looks rural, and foreigners are barred from rural land in the zone.'
          : ' Foreigners can only buy urban property there, with prior authorization from the security ministry after a Ministry of Defence report.'}
      </T>
      <T variant="small">This is a canton-level flag. The Registro de la Propiedad confirms whether this parcel is inside the strip.</T>
    </Card>
  );
}

function Meta({ label, value }: { label: string; value: string }) {
  return <View style={{ gap: 2, flexShrink: 1, maxWidth: '100%' }}><Eyebrow>{label}</Eyebrow><T variant="small" style={{ color: C.ink, flexShrink: 1 }}>{title(value)}</T></View>;
}

/** The court's own text (Spanish), folded to a few lines: it can run to several screens. */
function Appraisal({ lot }: { lot: Lot }) {
  const [open, setOpen] = useState(false);
  const text = lot.description || 'No description published.';
  const long = text.length > 420;
  return (
    <Card style={{ gap: S.sm }}>
      <Eyebrow>Appraisal text · from the court, in Spanish</Eyebrow>
      <T style={{ color: C.inkSoft }} numberOfLines={long && !open ? 7 : undefined}>{text}</T>
      {long && (
        <Pressable onPress={() => setOpen(!open)} hitSlop={8}>
          <T style={{ fontFamily: F.bodySemi, color: C.accent }}>{open ? 'Show less' : 'Read the full text'}</T>
        </Pressable>
      )}
      <Rule style={{ marginVertical: S.sm }} />
      <Row wrap gap={S.lg}>
        {lot.office && <Meta label="Court / office" value={lot.office} />}
        {lot.case_number && <Meta label="Case" value={lot.case_number} />}
        {lot.instalments_ok != null && <Meta label="Instalments" value={lot.instalments_ok ? 'Accepted' : 'Cash only'} />}
      </Row>
      {lot.source_url && (
        <View style={{ alignSelf: 'flex-start', marginTop: S.sm }}>
          <Button kind="ghost" label="Open on the official portal ↗" onPress={() => WebBrowser.openBrowserAsync(lot.source_url!)} />
        </View>
      )}
    </Card>
  );
}

function Line({ text, tone }: { text: string; tone: string }) {
  return (
    <Row gap={8} style={{ alignItems: 'flex-start' }}>
      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: tone, marginTop: 8 }} />
      <T style={{ flex: 1 }}>{text.charAt(0).toUpperCase() + text.slice(1)}</T>
    </Row>
  );
}

function Timeline({ lot }: { lot: Lot }) {
  const steps = [
    ['Documents due', lot.doc_deadline], ['Property visit', lot.visit_date], ['Auction day', lot.auction_date], ['Qualification hearing', lot.hearing_date],
  ].filter(([, d]) => d) as [string, string][];
  return (
    <Card style={{ gap: S.md }}>
      <Eyebrow>Calendar</Eyebrow>
      <Row wrap gap={0} style={{ alignItems: 'stretch' }}>
        {steps.map(([label, d], i) => {
          const n = daysUntil(d);
          const past = n != null && n < 0;
          return (
            <View key={label} style={[styles.tl, i > 0 && { borderLeftWidth: 1, borderLeftColor: C.rule }]}>
              <T variant="eyebrow" style={{ color: past ? C.inkFaint : n != null && n <= 7 ? C.alert : C.inkFaint }}>{label}</T>
              <T style={{ fontFamily: F.monoBold, fontSize: 16, color: past ? C.inkFaint : C.ink, textDecorationLine: past ? 'line-through' : 'none' }}>{shortDate(d)}</T>
              <T variant="small">{inDays(n)}</T>
            </View>
          );
        })}
      </Row>
    </Card>
  );
}

function num(s: string) { const v = parseFloat(s.replace(/[^\d.]/g, '')); return Number.isFinite(v) ? v : 0; }

function Calculator({ lot }: { lot: Lot }) {
  const [mv, setMv] = useState(String(Math.round(lot.market_value_est ?? lot.appraisal ?? 0)));
  const [margin, setMargin] = useState('20');
  const [closing, setClosing] = useState('4');
  const [repairs, setRepairs] = useState(String(Math.round(lot.repairs ?? 0)));
  const [possession, setPossession] = useState(String(Math.round(lot.possession_cost ?? 0)));
  const [premium, setPremium] = useState(lot.premium_pct != null ? String(lot.premium_pct) : lot.base_pct != null && lot.base_pct < 100 ? '1.5' : '5');
  useEffect(() => {  // start from your saved numbers
    readInvestor().then((i) => { setMargin(String(i.margin + (lot.needs_lawyer ? i.risky_add : 0))); setClosing(String(lot.type_group === 'vehicle' ? i.vehicle_closing : i.closing)); });
  }, [lot.needs_lawyer, lot.type_group]);
  const [payment, setPayment] = useState<'contado' | 'plazo'>('contado');
  const [rent, setRent] = useState('');

  const r = useMemo(() => calcBid({
    legalMin: lot.base_value ?? 0, marketValue: num(mv), marginPct: num(margin), closingPct: num(closing),
    repairs: num(repairs), possession: num(possession), premiumPct: num(premium), payment,
  }), [lot.base_value, mv, margin, closing, repairs, possession, premium, payment]);
  const rental = r.totalCost && num(rent) ? rentalView(r.totalCost, num(rent)) : null;

  return (
    <Card style={{ gap: S.md }}>
      <Row style={{ justifyContent: 'space-between' }}>
        <Eyebrow>Bid calculator · your assumptions</Eyebrow>
        <Stamp verdict={r.verdict} size="sm" />
      </Row>
      <Row wrap gap={S.md}>
        <Field label="Resale value" prefix="$" value={mv} onChangeText={setMv} keyboardType="numeric" />
        <Field label="Target margin" suffix="%" value={margin} onChangeText={setMargin} keyboardType="numeric" />
        <Field label="Closing costs" suffix="%" value={closing} onChangeText={setClosing} keyboardType="numeric" />
      </Row>
      <Row wrap gap={S.md}>
        <Field label={lot.type_group === 'vehicle' ? 'Reconditioning' : 'Repairs'} prefix="$" value={repairs} onChangeText={setRepairs} keyboardType="numeric" />
        <Field label="Eviction / holding" prefix="$" value={possession} onChangeText={setPossession} keyboardType="numeric" />
        <Field label="Premium over min" suffix="%" value={premium} onChangeText={setPremium} keyboardType="numeric" />
      </Row>
      <Row gap={6}>
        <Chip label="Cash (10%)" active={payment === 'contado'} onPress={() => setPayment('contado')} />
        <Chip label="Instalments (15%)" active={payment === 'plazo'} onPress={() => setPayment('plazo')} />
      </Row>
      <View style={styles.result}>
        <Figure label="Bid" value={r.suggested != null ? usd(r.suggested) : 'Pass'} tone={r.suggested != null ? C.bid : C.alert} />
        <Figure label="Max bid" value={usd(r.maxBid)} />
        <Figure label="Deposit" value={usd(r.deposit)} />
        <Figure label="Profit" value={compactUsd(r.profit)} tone={(r.profit ?? 0) > 0 ? C.bid : C.alert} sub={r.roiPct != null ? `${r.roiPct.toFixed(0)}% on cost` : undefined} />
      </View>
      <Row wrap gap={S.md} style={{ alignItems: 'flex-end' }}>
        <Field label="Or rent it out: monthly rent" prefix="$" value={rent} onChangeText={setRent} keyboardType="numeric" placeholder="e.g. 350" />
        {rental && (
          <Row gap={S.lg}>
            <Figure label="Net yield" value={`${rental.netYieldPct.toFixed(1)}%`} sub="after 8% vacancy, 15% costs" />
            <Figure label="Payback" value={rental.paybackYears ? `${rental.paybackYears.toFixed(1)} yrs` : '—'} />
          </Row>
        )}
      </Row>
      <T variant="small" style={{ color: C.inkFaint }}>
        Max bid = (resale × (1 − margin) − repairs − holding) ÷ (1 + closing). Resale value starts from the appraisal blended with nearby comparables. Replace it with a real asking-price check before bidding.{lot.needs_lawyer ? ' The margin includes your extra margin for risky lots, because this one has legal risks.' : ''} Your defaults live in Settings › Your numbers.
      </T>
    </Card>
  );
}

function ApplyCard({ lot, application, onChange }: { lot: Lot; application: any; onChange: () => void }) {
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  if (application) {
    const done = application.checklist.filter((s: any) => s.done).length;
    const next = application.checklist.find((s: any) => !s.done);
    return (
      <Card style={{ gap: S.sm, borderColor: C.accent, borderWidth: 1.5 }}>
        <Eyebrow color={C.accent}>Bidding · {application.status.replace('_', ' ')}</Eyebrow>
        <T variant="h2">{done}/{application.checklist.length} steps done</T>
        {next && <T>Next: <T variant="bodyMed">{next.title}</T>{next.due ? ` · ${shortDate(next.due)} (${inDays(daysUntil(next.due))})` : ''}</T>}
        <Link href="/applications" asChild><Pressable><T style={{ fontFamily: F.bodySemi, color: C.accent, marginTop: 4 }}>Open in My lots →</T></Pressable></Link>
      </Card>
    );
  }
  const closed = (lot.doc_deadline && (daysUntil(lot.doc_deadline) ?? 0) < 0) || (daysUntil(lot.auction_date) ?? 0) < 0;
  if (closed) {
    return (
      <Card style={{ gap: S.sm, borderColor: C.alert }}>
        <Eyebrow color={C.alert}>Registration closed</Eyebrow>
        <T>The document deadline ({shortDate(lot.doc_deadline)}) has passed, so you can’t take part in this auction. If it goes unsold it usually comes back in a later round, often at a lower base.</T>
      </Card>
    );
  }
  const track = async (payment: 'contado' | 'plazo') => {
    setBusy(true);
    try { await api.apply(lot.id, payment, lot.suggested_bid ?? undefined); onChange(); } finally { setBusy(false); }
  };
  return (
    <Card style={{ gap: S.sm, backgroundColor: C.ink, borderColor: C.ink }}>
      <Eyebrow color={C.paperDeep}>Going to bid?</Eyebrow>
      <T style={{ color: C.paper }}>Plan a bid to get a step-by-step plan: account, documents, title check, visit, deposit and auction-day bid, with due dates from this lot’s calendar. Just interested? Use Save at the top instead. Nothing is sent to the court or the bank.</T>
      {!confirming ? (
        <Row gap={S.sm} wrap>
          <Button kind="bid" label="Plan a bid" onPress={() => setConfirming(true)} />
        </Row>
      ) : (
        <View style={{ gap: S.sm }}>
          <T variant="bodyMed" style={{ color: C.paper }}>
            Start a bid plan{lot.suggested_bid ? ` with a planned bid of ${usd(lot.suggested_bid)}` : ''}?
          </T>
          <Row gap={S.sm} wrap>
            <Button kind="bid" label={lot.instalments_ok ? 'Yes, paying cash' : 'Yes, plan it'} loading={busy} onPress={() => track('contado')} />
            {lot.instalments_ok ? <Button kind="bid" label="Yes, in instalments" onPress={() => track('plazo')} /> : null}
            <Button kind="ghostLight" label="Cancel" onPress={() => setConfirming(false)} />
          </Row>
        </View>
      )}
    </Card>
  );
}

function CompRow({ lot }: { lot: Lot }) {
  const [hover, setHover] = useState(false);
  return (
    <Link href={{ pathname: '/lot/[id]', params: { id: lot.id } }} asChild>
      <Pressable onHoverIn={() => setHover(true)} onHoverOut={() => setHover(false)} style={StyleSheet.flatten([styles.comp, hover && { backgroundColor: C.paperDeep }])}>
        <View style={{ flex: 1 }}>
          <T variant="bodyMed" numberOfLines={1}>{typeLabel(lot.type)} · {title(lot.canton)}</T>
          <T variant="small">{shortDate(lot.auction_date)}{lot.ppm2 ? ` · ${usd(lot.ppm2)}/m²` : ''}</T>
        </View>
        <T style={{ fontFamily: F.monoBold, fontSize: 14 }}>{compactUsd(lot.base_value)}</T>
        <Stamp verdict={lot.verdict} size="sm" />
      </Pressable>
    </Link>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', flexWrap: 'wrap', gap: S.lg, borderBottomWidth: 3, borderBottomColor: C.ink, paddingBottom: S.lg },
  src: { backgroundColor: C.ink, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 4 },
  srcText: { fontFamily: F.mono, fontSize: 10.5, color: C.paper, letterSpacing: 1, textTransform: 'uppercase' },
  cols: { flexDirection: 'row', gap: S.lg, alignItems: 'flex-start' },
  photo: { height: 300, borderRadius: R.lg, overflow: 'hidden', backgroundColor: C.paperDeep },
  tl: { paddingHorizontal: S.md, paddingVertical: 4, gap: 2, minWidth: 130, flexGrow: 1 },
  result: { flexDirection: 'row', flexWrap: 'wrap', gap: S.lg, backgroundColor: C.paper, borderRadius: R.md, padding: S.md, borderWidth: 1, borderColor: C.rule },
  comp: { flexDirection: 'row', alignItems: 'center', gap: S.sm, paddingVertical: 8, paddingHorizontal: 6, borderRadius: R.sm, borderBottomWidth: 1, borderBottomColor: C.rule },
});
