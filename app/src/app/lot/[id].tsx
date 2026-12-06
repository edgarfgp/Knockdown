import { Link, router, Stack, useLocalSearchParams } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useMemo, useState } from 'react';
import { Platform, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { WebNavBar } from '@/components/app-tabs';
import { LotMiniMap } from '@/components/lot-mini-map';
import { PhotoGallery } from '@/components/photo-gallery';
import { SaveButton } from '@/components/save-button';
import { Button, Card, Chip, Empty, ErrorBox, Eyebrow, Field, Figure, Loading, Row, Rule, Screen, Stamp, T } from '@/components/ui';
import { C, F, R, S } from '@/constants/theme';
import { api, useApi } from '@/lib/api';
import { calcBid, explainVerdict, rentalView } from '@/lib/bid';
import { stepTexts } from '@/lib/checklists';
import { DEFAULT_INVESTOR, type Investor, readInvestor } from '@/lib/investor';
import { BORDER_LABEL, CASE_SEARCH_URL, caseNumberDashed, compactUsd, daysUntil, FLAG_LABEL, inDays, POSITIVE_LABEL, roundLabel, serverText, shortDate, sourceLabel, title, TYPE_LABEL, typeLabel, usd, vehicleFacts, vehicleName } from '@/lib/format';
import type { Lot, Market } from '@/lib/types';
import { t } from '@/lib/i18n';

export default function LotScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, error, loading, refetch } = useApi(() => api.lot(id), id);
  const { width } = useWindowDimensions();
  const wide = width >= 900;

  const shell = (children: React.ReactNode) => (
    <View style={{ flex: 1, backgroundColor: C.paper }}>
      {Platform.OS === 'web' && <WebNavBar />}
      <Screen>{children}</Screen>
    </View>
  );

  if (error && /not found/i.test(error.message)) return shell(
    <>
      <Empty title={t('This lot is no longer listed')} body={t('It has been auctioned, withdrawn or moved past its deadline. If you saved it, it stays in My lots with its last known details.')} />
      <View style={{ alignItems: 'center' }}><Button label={t('Back to the board')} onPress={() => router.replace('/')} /></View>
    </>,
  );
  if (error) return shell(<ErrorBox error={error} onRetry={refetch} />);
  if (loading || !data) return shell(<Loading />);
  const { lot, comparables, area_stats, application, market } = data;
  const flags = lot.flags ? lot.flags.split(', ').filter(Boolean) : [];
  const positives = lot.positives ? lot.positives.split(', ').filter(Boolean) : [];

  const photos = <PhotoGallery photos={lot.photos?.length ? lot.photos : lot.photo_url ? [lot.photo_url] : []} />;
  const numbers = (
    <Card style={{ gap: S.lg }}>
      <Row wrap gap={S.lg} style={{ alignItems: 'flex-start' }}>
        <Figure big label={t('Minimum bid')} value={usd(lot.base_value)} sub={lot.base_pct != null ? t('{p}% of {a} appraisal', { p: lot.base_pct, a: usd(lot.appraisal) }) : undefined} />
        <Figure big label={t('Suggested offer')} value={lot.suggested_bid != null ? usd(lot.suggested_bid) : t('Pass')} tone={lot.suggested_bid != null ? C.bid : C.alert} sub={lot.max_bid != null ? t('walk away above {m}', { m: usd(lot.max_bid) }) : undefined} />
      </Row>
      {lot.verdict !== 'BID' && <VerdictWhyBox lot={lot} />}
      <Rule style={{ marginVertical: 0 }} />
      <Row wrap gap={S.lg} style={{ alignItems: 'flex-start' }}>
        <Figure label={t('Deposit 10%')} value={usd(lot.deposit)} sub={lot.deposit_instalments ? t('{d} if paying in instalments', { d: usd(lot.deposit_instalments) }) : undefined} />
        <Figure label={t('Est. market value')} value={compactUsd(lot.market_value_est)} sub={lot.market_basis ? serverText(lot.market_basis) : undefined} />
        <Figure label={t('Est. upside')} value={compactUsd(lot.est_profit)} tone={(lot.est_profit ?? 0) > 0 ? C.bid : C.alert} sub={lot.est_total_cost ? t('all-in cost {c}', { c: compactUsd(lot.est_total_cost) }) : undefined} />
      </Row>
    </Card>
  );
  const plan = <ApplyCard lot={lot} application={application} onChange={refetch} />;
  const border = lot.border_zone ? <BorderCard zone={lot.border_zone} canton={lot.canton} /> : null;
  const why = (
    <Card style={{ gap: S.md }}>
      <Eyebrow>{t('Why this score')}</Eyebrow>
      {lot.why ? lot.why.split('; ').map((w) => <Line key={w} tone={C.bid} text={serverText(w)} />) : <T variant="small">{t('No standout signals.')}</T>}
      {positives.map((p) => <Line key={p} tone={C.bid} text={POSITIVE_LABEL[p] ?? p.replace(/_/g, ' ')} />)}
      {flags.length > 0 && <Eyebrow color={C.alert}>{t('Risks')}</Eyebrow>}
      {flags.map((f) => <Line key={f} tone={C.alert} text={FLAG_LABEL[f] ?? f} />)}
      {!!lot.needs_lawyer && <T variant="small" style={{ color: C.alert }}>{t('Get a lawyer to review title and possession before bidding.')}</T>}
      {(lot.times_listed ?? 1) > 1 && <T variant="small">{t('Listed {n} times: it went unsold before, so expect little competition.', { n: lot.times_listed })}</T>}
    </Card>
  );
  const area = lot.type_group === 'vehicle' ? null : (
    <Card style={{ gap: S.md }}>
      <Eyebrow>{t('Area check')} · {title(lot.canton)}</Eyebrow>
      {area_stats?.n ? (
        <Row wrap gap={S.lg} style={{ alignItems: 'flex-start' }}>
          <Figure label={t('This lot $/m²')} value={lot.ppm2 ? usd(lot.ppm2) : '—'} />
          <Figure label={t('Local avg $/m²')} value={area_stats.avg_ppm2 ? usd(area_stats.avg_ppm2) : '—'} sub={t('{n} similar lots', { n: area_stats.n })} />
        </Row>
      ) : <T variant="small">{t('Not enough similar lots with a known area here yet.')}</T>}
      <Eyebrow>{t('Comparable lots')}</Eyebrow>
      {comparables.length ? comparables.map((c) => <CompRow key={c.id} lot={c} />) : <T variant="small">{t('None nearby.')}</T>}
    </Card>
  );
  const competition = <Competition lot={lot} market={market ?? null} />;
  const appraisal = <Appraisal lot={lot} />;

  return shell(
    <>
      <Stack.Screen options={{ title: lot.code, headerShown: Platform.OS !== 'web' }} />
      {Platform.OS === 'web' && (
        <Pressable accessibilityRole="button" hitSlop={8} style={{ alignSelf: 'flex-start' }}
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}>
          <T style={{ fontFamily: F.bodySemi, color: C.accent }}>← {t('Back to the board')}</T>
        </Pressable>
      )}
      {/* headline */}
      <View style={styles.head}>
        <View style={{ flex: 1, minWidth: 260, gap: 6 }}>
          <Row gap={8} wrap style={{ alignItems: 'center' }}>
            <View style={styles.src}><T style={styles.srcText}>{sourceLabel(lot.source, lot.institution)}</T></View>
            {lot.is_new && <View style={[styles.src, { backgroundColor: C.accent }]}><T style={styles.srcText}>{t('NEW')}</T></View>}
            <T variant="eyebrow">{lot.code}{lot.round ? ` · ${roundLabel(lot.round)}` : ''}</T>
          </Row>
          <T variant="h1">{lot.type_group === 'vehicle' && vehicleName(lot) ? vehicleName(lot) : typeLabel(lot.type)}{lot.built_m2 ? ` · ${t('{n} m² built', { n: Math.round(lot.built_m2) })}` : ''}{lot.land_m2 ? ` · ${t('{n} m² land', { n: Math.round(lot.land_m2).toLocaleString('en-US') })}` : ''}</T>
          {lot.type_group === 'vehicle' && <T variant="h3" style={{ color: C.inkSoft }}>{typeLabel(lot.type)} · {vehicleFacts(lot)}</T>}
          <T variant="bodyMed" style={{ color: C.inkSoft }}>{[lot.parish, lot.canton, lot.province].filter(Boolean).map(title).join(' · ')}</T>
          {lot.address ? <T variant="small">{lot.address}</T> : null}
        </View>
        <View style={wide ? { alignItems: 'flex-end', gap: S.sm } : { flexDirection: 'row', alignItems: 'center', gap: S.md, width: '100%' }}>
          <Stamp verdict={lot.verdict} size={wide ? 'lg' : 'md'} />
          {lot.score != null && <T style={{ fontFamily: F.monoBold, fontSize: 14, color: C.inkSoft }}>{t('SCORE')} {Math.round(lot.score)}/100</T>}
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
            {plan}{border}<LotMiniMap lot={lot} />{why}{competition}{area}
          </View>
        </View>
      ) : (
        // phone: price, key dates and action first, long court text last
        <View style={{ gap: S.lg }}>
          {photos}{numbers}<Timeline lot={lot} />{plan}{border}{why}{competition}<LotMiniMap lot={lot} /><Calculator lot={lot} />{area}{appraisal}
        </View>
      )}
    </>,
  );
}

function BorderCard({ zone, canton }: { zone: string; canton: string | null }) {
  return (
    <Card style={{ gap: S.sm, borderColor: C.thin, backgroundColor: C.thinSoft }}>
      <Eyebrow color={C.thin}>{BORDER_LABEL[zone]}</Eyebrow>
      <T>
        {t('{c} reaches into the 20 km border security zone. Ecuadorians can buy normally.', { c: title(canton) })}{' '}
        {zone === 'rural'
          ? t('This lot looks rural, and foreigners are barred from rural land in the zone.')
          : t('Foreigners can only buy urban property there, with prior authorization from the security ministry after a Ministry of Defence report.')}
      </T>
      <T variant="small">{t('This is a canton-level flag. The Registro de la Propiedad confirms whether this parcel is inside the strip.')}</T>
    </Card>
  );
}

/** How contested lots like this are: from our own refresh history, plus the court file for this case. */
function Competition({ lot, market }: { lot: Lot; market: Market | null }) {
  const [copied, setCopied] = useState(false);
  const dashed = lot.source === 'judicial' ? caseNumberDashed(lot.case_number) : null;
  if (!market && !dashed) return null;
  const kind = (TYPE_LABEL[lot.type_group ?? 'other'] ?? '').toLowerCase();
  const where = market?.scope === 'province' ? title(lot.province) : t('Ecuador');
  const openCase = async () => {
    try { await Clipboard.setStringAsync(dashed!); setCopied(true); } catch { /* still open the search */ }
    WebBrowser.openBrowserAsync(CASE_SEARCH_URL);
  };
  return (
    <Card style={{ gap: S.md }}>
      <Eyebrow>{t('Competition')}</Eyebrow>
      <T variant="small">{t('Bids are sealed until the hearing, so nobody can see how many people are interested in a lot beforehand.')}</T>
      {market && market.listed > 0 && (
        <Row wrap gap={S.lg} style={{ alignItems: 'flex-start' }}>
          <Figure style={{ minWidth: 155, flexBasis: 155 }} label={t('Already failed a round')} value={`${Math.round((100 * market.repeat) / market.listed)}%`}
            sub={t('{n} of {m} {kind} listed in {where}', { n: market.repeat, m: market.listed, kind, where })} />
          {market.ready
            ? <Figure style={{ minWidth: 155, flexBasis: 155 }} label={t('Came back unsold')} value={`${Math.round((100 * market.unsold) / market.outcomes)}%`}
                sub={t('{n} past hearings in {where}', { n: market.outcomes, where: market.outcome_scope === 'province' ? title(lot.province) : t('Ecuador') })} />
            : <Figure style={{ minWidth: 155, flexBasis: 155 }} label={t('Came back unsold')} value="—"
                sub={t('Tracking since {d}: {n} of {m} results so far', { d: shortDate(market.since), n: market.outcomes, m: market.min })} />}
        </Row>
      )}
      {dashed && (
        <>
          <T variant="small">{t('The case file lists every bid from earlier rounds (look for the "calificación de posturas" filing). The court search asks you to tick a captcha.')}</T>
          <View style={{ alignSelf: 'flex-start' }}>
            <Button kind="ghost" label={t('Open the case file ↗')} onPress={openCase} />
          </View>
          <T variant="small">{copied ? t('Case number {c} copied: paste it into "Número de causa".', { c: dashed }) : t('Case number: {c}', { c: dashed })}</T>
        </>
      )}
    </Card>
  );
}

function Meta({ label, value }: { label: string; value: string }) {
  return <View style={{ gap: 2, flexShrink: 1, maxWidth: '100%' }}><Eyebrow>{label}</Eyebrow><T variant="small" style={{ color: C.ink, flexShrink: 1 }}>{title(value)}</T></View>;
}

/** The court's own text (Spanish), folded to a few lines: it can run to several screens. */
function Appraisal({ lot }: { lot: Lot }) {
  const [open, setOpen] = useState(false);
  const raw = lot.description || t('No description published.');
  // Break inline bullet markers onto clean lines without altering the source text
  const text = raw.replace(/\s*•\s*/g, '\n• ').replace(/^\n/, '');
  const long = text.length > 420;
  const formattedCase = caseNumberDashed(lot.case_number) ?? lot.case_number;
  return (
    <Card style={{ gap: S.sm }}>
      <Eyebrow>{t('Appraisal text · from the court, in Spanish')}</Eyebrow>
      <T style={{ color: C.inkSoft }} numberOfLines={long && !open ? 7 : undefined}>{text}</T>
      {long && (
        <Pressable onPress={() => setOpen(!open)} accessibilityRole="button" aria-expanded={open} accessibilityState={{ expanded: open }} hitSlop={8}>
          <T style={{ fontFamily: F.bodySemi, color: C.accent }}>{open ? t('Show less') : t('Read the full text')}</T>
        </Pressable>
      )}
      <Rule style={{ marginVertical: S.sm }} />
      <Row wrap gap={S.lg}>
        {lot.office && <Meta label={t('Court / office')} value={lot.office} />}
        {formattedCase && <Meta label={t('Case')} value={formattedCase} />}
        {lot.instalments_ok != null && <Meta label={t('Instalments')} value={lot.instalments_ok ? t('Accepted') : t('Cash only')} />}
      </Row>
      {lot.source_url && (
        <View style={{ alignSelf: 'flex-start', marginTop: S.sm }}>
          <Button kind="ghost" label={t('Open on the official portal ↗')} onPress={() => WebBrowser.openBrowserAsync(lot.source_url!)} />
        </View>
      )}
    </Card>
  );
}

/** PASS / THIN in plain numbers: value, minus what you want to keep, minus costs, against the minimum. */
function VerdictWhyBox({ lot }: { lot: Lot }) {
  const [inv, setInv] = useState<Investor>(DEFAULT_INVESTOR);
  useEffect(() => { readInvestor().then(setInv); }, []);
  if (lot.market_value_est == null || lot.base_value == null) return null;
  const pass = lot.verdict === 'PASS';
  const w = explainVerdict({
    legalMin: lot.base_value, marketValue: lot.market_value_est,
    marginPct: inv.margin + (lot.needs_lawyer ? inv.risky_add : 0),
    closingPct: lot.type_group === 'vehicle' ? inv.vehicle_closing : inv.closing,
    repairs: lot.repairs ?? 0, possession: lot.possession_cost ?? 0, premiumPct: lot.premium_pct ?? 0,
  });
  const rows: [string, string][] = [
    [t('Est. market value'), usd(w.value)],
    [t('Your {p}% margin', { p: w.marginPct }), `− ${usd(w.marginAmt)}`],
    ...(w.repairs ? [[t(lot.type_group === 'vehicle' ? 'Reconditioning' : 'Repairs'), `− ${usd(w.repairs)}`] as [string, string]] : []),
    ...(w.possession ? [[t('Eviction / holding'), `− ${usd(w.possession)}`] as [string, string]] : []),
    [t('Closing costs {p}%', { p: w.closingPct }), `− ${usd(w.closingAmt)}`],
    [t('Most you should pay'), usd(w.maxBid)],
    [t('Minimum bid'), usd(w.min)],
  ];
  const tone = pass ? C.alert : C.thin;
  return (
    <View style={[styles.whyBox, { borderLeftColor: tone }]}>
      <Eyebrow color={tone}>{pass ? t('Why pass') : t('Why thin')}</Eyebrow>
      <T>{pass
        ? t('The minimum bid is {g} above the most you should pay, so any winning bid loses your margin.', { g: usd(w.gap) })
        : t('You can bid, but there is only {g} between the minimum and the most you should pay. Expected competition would take the price to about {x}, past your limit, so offer close to the minimum.', { g: usd(w.gap), x: usd(w.target) })}</T>
      <View style={{ gap: 2 }}>
        {rows.map(([k, v], i) => (
          <Row key={k} style={{ justifyContent: 'space-between', ...(i === rows.length - 2 ? styles.whyTotal : {}) }}>
            <T variant="small" style={{ flexShrink: 1 }}>{k}</T>
            <T style={{ fontFamily: F.mono, fontSize: 13, color: i >= rows.length - 2 ? C.ink : C.inkSoft }}>{v}</T>
          </Row>
        ))}
      </View>
      {pass && <T variant="small">{w.leftPct >= 0
        ? t('Buying at the minimum leaves about {p}% margin; you want {m}%.', { p: Math.floor(w.leftPct), m: w.marginPct })
        : t('Even with no profit, buying at the minimum costs more than the estimated value.')}</T>}
      <T variant="small" style={{ color: C.inkFaint }}>{t('Value is an estimate ({b}). If you think it is worth more, try it in the calculator below. Your margin and costs are in Settings.', { b: lot.market_basis ? serverText(lot.market_basis) : '—' })}</T>
    </View>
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
      <Eyebrow>{t('Calendar')}</Eyebrow>
      <Row wrap gap={0} style={{ alignItems: 'stretch' }}>
        {steps.map(([label, d], i) => {
          const lbl = t(label);
          const n = daysUntil(d);
          const past = n != null && n < 0;
          return (
            <View key={label} style={[styles.tl, i > 0 && { borderLeftWidth: 1, borderLeftColor: C.rule }]}>
              <T variant="eyebrow" style={{ color: past ? C.inkFaint : n != null && n <= 7 ? C.alert : C.inkFaint }}>{lbl}</T>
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

  const { width } = useWindowDimensions();
  const fieldBasis = width < 560 ? '45%' : '29%';

  return (
    <Card style={{ gap: S.md }}>
      <Row style={{ justifyContent: 'space-between' }}>
        <Eyebrow>{t('Bid calculator · your assumptions')}</Eyebrow>
        <Stamp verdict={r.verdict} size="sm" />
      </Row>
      <Row wrap gap={S.md}>
        <Field containerStyle={{ flexBasis: fieldBasis }} label={t('Resale value')} prefix="$" value={mv} onChangeText={setMv} keyboardType="numeric" />
        <Field containerStyle={{ flexBasis: fieldBasis }} label={t('Target margin')} suffix="%" value={margin} onChangeText={setMargin} keyboardType="numeric" />
        <Field containerStyle={{ flexBasis: fieldBasis }} label={t('Closing costs')} suffix="%" value={closing} onChangeText={setClosing} keyboardType="numeric" />
        <Field containerStyle={{ flexBasis: fieldBasis }} label={t(lot.type_group === 'vehicle' ? 'Reconditioning' : 'Repairs')} prefix="$" value={repairs} onChangeText={setRepairs} keyboardType="numeric" />
        <Field containerStyle={{ flexBasis: fieldBasis }} label={t('Eviction / holding')} prefix="$" value={possession} onChangeText={setPossession} keyboardType="numeric" />
        <Field containerStyle={{ flexBasis: fieldBasis }} label={t('Premium over min')} suffix="%" value={premium} onChangeText={setPremium} keyboardType="numeric" />
      </Row>
      <Row gap={6}>
        <Chip label={t('Cash (10%)')} active={payment === 'contado'} onPress={() => setPayment('contado')} />
        <Chip label={t('Instalments (15%)')} active={payment === 'plazo'} onPress={() => setPayment('plazo')} />
      </Row>
      <View style={styles.result}>
        <Figure label={t('Offer')} value={r.suggested != null ? usd(r.suggested) : t('Pass')} tone={r.suggested != null ? C.bid : C.alert}
          sub={r.suggested == null ? t('minimum is above your max bid') : undefined} />
        <Figure label={t('Max bid')} value={usd(r.maxBid)} />
        <Figure label={t('Deposit')} value={usd(r.deposit)} />
        <Figure label={t('Profit')} value={compactUsd(r.profit)} tone={(r.profit ?? 0) > 0 ? C.bid : C.alert} sub={r.roiPct != null ? t('{p}% on cost', { p: r.roiPct.toFixed(0) }) : undefined} />
      </View>
      <Row wrap gap={S.md} style={{ alignItems: 'flex-end' }}>
        <Field label={t('Or rent it out: monthly rent')} prefix="$" value={rent} onChangeText={setRent} keyboardType="numeric" placeholder={t('e.g. 350')} />
        {rental && (
          <Row gap={S.lg}>
            <Figure label={t('Net yield')} value={`${rental.netYieldPct.toFixed(1)}%`} sub={t('after 8% vacancy, 15% costs')} />
            <Figure label={t('Payback')} value={rental.paybackYears ? t('{n} yrs', { n: rental.paybackYears.toFixed(1) }) : '—'} />
          </Row>
        )}
      </Row>
      <T variant="small" style={{ color: C.inkFaint }}>
        {t('Max bid = (resale × (1 − margin) − repairs − holding) ÷ (1 + closing). Resale value starts from the appraisal blended with nearby comparables. Replace it with a real asking-price check before bidding.')}{lot.needs_lawyer ? ' ' + t('The margin includes your extra margin for risky lots, because this one has legal risks.') : ''} {t('Your defaults live in Settings › Your numbers.')}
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
        <Eyebrow color={C.accent}>{t('Bidding')} · {t(application.status.replace('_', ' '))}</Eyebrow>
        <T variant="h2">{t('{done}/{n} steps done', { done, n: application.checklist.length })}</T>
        {next && <T>{t('Next')}: <T variant="bodyMed">{stepTexts(lot, application.payment, t)[next.key]?.title ?? next.title}</T>{next.due ? ` · ${shortDate(next.due)} (${inDays(daysUntil(next.due))})` : ''}</T>}
        <Link href="/applications" asChild><Pressable><T style={{ fontFamily: F.bodySemi, color: C.accent, marginTop: 4 }}>{t('Open in My lots →')}</T></Pressable></Link>
      </Card>
    );
  }
  const docClosed = !!lot.doc_deadline && (daysUntil(lot.doc_deadline) ?? 0) < 0;
  const auctionClosed = (daysUntil(lot.auction_date) ?? 0) < 0;
  if (docClosed || auctionClosed) {
    return (
      <Card style={{ gap: S.sm, borderColor: C.alert }}>
        <Eyebrow color={C.alert}>{t(auctionClosed ? 'Auction ended' : 'Registration closed')}</Eyebrow>
        <T>{auctionClosed
          ? t('The auction date ({d}) has passed. If it went unsold it usually comes back in a later round, often at a lower base.', { d: shortDate(lot.auction_date) })
          : t('The document deadline ({d}) has passed, so you can’t take part in this auction. If it goes unsold it usually comes back in a later round, often at a lower base.', { d: shortDate(lot.doc_deadline) })}</T>
      </Card>
    );
  }
  const track = async (payment: 'contado' | 'plazo') => {
    setBusy(true);
    try { await api.apply(lot.id, payment, lot.suggested_bid ?? undefined); onChange(); } finally { setBusy(false); }
  };
  const isPass = lot.verdict === 'PASS';
  return (
    <Card style={{ gap: S.sm, backgroundColor: isPass ? C.card : C.ink, borderColor: isPass ? C.rule : C.ink }}>
      <Eyebrow color={isPass ? C.inkFaint : C.paperDeep}>{t(isPass ? 'Still want to bid?' : 'Going to bid?')}</Eyebrow>
      <T style={{ color: isPass ? C.inkSoft : C.paper }}>
        {t(isPass
          ? 'This lot is marked Pass with your current numbers, but you can still build a step-by-step bid plan if you value it higher. Nothing is sent to the court or the bank.'
          : 'Plan a bid to get a step-by-step plan: account, documents, title check, visit, deposit and auction-day bid, with due dates from this lot’s calendar. Just interested? Use Save at the top instead. Nothing is sent to the court or the bank.')}
      </T>
      {!confirming ? (
        <Row gap={S.sm} wrap>
          <Button kind={isPass ? 'ghost' : 'bid'} label={t('Plan a bid')} onPress={() => setConfirming(true)} />
        </Row>
      ) : (
        <View style={{ gap: S.sm }}>
          <T variant="bodyMed" style={{ color: isPass ? C.ink : C.paper }}>
            {lot.suggested_bid ? t('Start a bid plan with a planned bid of {b}?', { b: usd(lot.suggested_bid) }) : t('Start a bid plan?')}
          </T>
          <Row gap={S.sm} wrap>
            <Button kind="bid" label={t(lot.instalments_ok ? 'Yes, paying cash' : 'Yes, plan it')} loading={busy} onPress={() => track('contado')} />
            {lot.instalments_ok ? <Button kind="bid" label={t('Yes, in instalments')} onPress={() => track('plazo')} /> : null}
            <Button kind={isPass ? 'ghost' : 'ghostLight'} label={t('Cancel')} onPress={() => setConfirming(false)} />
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
  whyBox: { gap: S.sm, borderLeftWidth: 3, paddingLeft: S.md },
  whyTotal: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.rule, paddingTop: 4, marginTop: 2 },
  head: { flexDirection: 'row', flexWrap: 'wrap', gap: S.lg, borderBottomWidth: 3, borderBottomColor: C.ink, paddingBottom: S.lg },
  src: { backgroundColor: C.ink, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 4 },
  srcText: { fontFamily: F.mono, fontSize: 11.5, color: C.paper, letterSpacing: 0.8, textTransform: 'uppercase' },
  cols: { flexDirection: 'row', gap: S.lg, alignItems: 'flex-start' },
  photo: { height: 300, borderRadius: R.lg, overflow: 'hidden', backgroundColor: C.paperDeep },
  tl: { paddingHorizontal: S.md, paddingVertical: 4, gap: 2, minWidth: 130, flexGrow: 1 },
  result: { flexDirection: 'row', flexWrap: 'wrap', gap: S.lg, backgroundColor: C.paper, borderRadius: R.md, padding: S.md, borderWidth: 1, borderColor: C.rule },
  comp: { flexDirection: 'row', alignItems: 'center', gap: S.sm, paddingVertical: 8, paddingHorizontal: 6, borderRadius: R.sm, borderBottomWidth: 1, borderBottomColor: C.rule },
});
