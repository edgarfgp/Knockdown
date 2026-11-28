// Guided application steps per source. Due dates come from the lot's own calendar where the portal publishes one.

export type Step = { key: string; title: string; detail: string; due: string | null; done: boolean; url?: string };

type Lot = {
  source: string; auction_date: string | null; doc_deadline: string | null; visit_date: string | null;
  hearing_date: string | null; bids_end: string | null; source_url: string | null; code: string;
  border_zone?: string | null;
};

export type BuyerProfile = { foreigner: boolean; abroad: boolean; has_cedula: boolean; has_ec_bank: boolean };

const minus = (iso: string | null, days: number) => {
  if (!iso) return null;
  const d = new Date(iso + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
};

const JUDICIAL_PORTAL = "https://remates.funcionjudicial.gob.ec/rematesjudiciales-web/pages/public/portal.jsf";
const BIESS_PORTAL = "https://rematevirtual.biess.fin.ec/remates_web/web/portal_view.jsf";
const CFN_PORTAL = "https://remates.cfn.fin.ec/cfn-application-portal-remate-web/";

/** Steps a foreign or overseas buyer needs before the normal flow. Placed first: they take the longest. */
function buyerSteps(lot: Lot, p: BuyerProfile): Step[] {
  const out: Step[] = [];
  if (p.abroad) {
    out.push({ key: "poa", title: "Give a local representative power of attorney", detail: "If you won't be in Ecuador for the deposit, auction day and deed signing, grant a poder especial to a lawyer or relative. Sign it at an Ecuadorian consulate, or before a notary with an apostille, and name the lot or allow auction purchases explicitly.", due: minus(lot.auction_date, 30), done: false });
  }
  if (p.foreigner && !p.has_cedula) {
    out.push({ key: "id", title: "Sort out your ID for the deed", detail: "Registries and notaries usually ask for an Ecuadorian cédula; a passport works in some offices. Check with a lawyer which one this court or institution will accept for the adjudication and the deed.", due: minus(lot.auction_date, 30), done: false });
  }
  if (!p.has_ec_bank) {
    out.push({ key: "bank", title: "Open or line up an Ecuadorian bank account", detail: "Deposits are paid by local transfer or at a bank window, and on the judicial portal every transfer for a bid must come from the same account. A foreign card or wire usually won't work in time.", due: minus(lot.auction_date, 21), done: false });
  }
  if (p.foreigner && lot.border_zone) {
    out.push(lot.border_zone === "rural"
      ? { key: "border", title: "Border zone: foreigners usually can't buy this", detail: "This canton reaches into the 20 km border security zone and the lot looks rural. Foreigners are barred there except inside urban areas. Confirm with the Registro de la Propiedad before spending anything, or buy through an Ecuadorian partner or company with legal advice.", due: minus(lot.auction_date, 25), done: false }
      : { key: "border", title: "Border zone: request the purchase authorization", detail: "This canton reaches into the 20 km border security zone. A foreigner can only buy urban property there, with prior authorization from the security ministry after a Ministry of Defence report. Ask the Registro de la Propiedad whether the parcel is inside the zone and start the request early.", due: minus(lot.auction_date, 25), done: false });
  }
  return out;
}

export function buildChecklist(lot: Lot, payment: "contado" | "plazo", profile?: BuyerProfile): Step[] {
  const pre = profile ? buyerSteps(lot, profile) : [];
  return [...pre, ...sourceSteps(lot, payment)];
}

function sourceSteps(lot: Lot, payment: "contado" | "plazo"): Step[] {
  const pct = payment === "plazo" ? "15%" : "10%";
  const common: Step[] = [
    { key: "report", title: "Read the appraisal report", detail: "Download the informe pericial / extracto and check area, boundaries and condition against the listing.", due: minus(lot.auction_date, 14), done: false, url: lot.source_url ?? undefined },
    { key: "title", title: "Check the title and liens", detail: "Request a certificado de gravámenes from the Registro de la Propiedad: owner, mortgages, prohibitions, other embargoes.", due: minus(lot.auction_date, 10), done: false },
    { key: "visit", title: "Visit the property", detail: "Confirm access, occupation (who lives there?), state of the building and the neighbourhood. Take photos.", due: lot.visit_date ?? minus(lot.auction_date, 7), done: false },
    { key: "taxes", title: "Check pending municipal taxes", detail: "Ask the municipality for impuesto predial arrears and any fines; they usually pass to the buyer.", due: minus(lot.auction_date, 7), done: false },
    { key: "funds", title: `Have the ${pct} deposit ready`, detail: `Deposit = ${pct} of your bid (${payment === "plazo" ? "instalment bid" : "cash bid"}). Keep the balance available for the payment term after you win.`, due: minus(lot.auction_date, 2), done: false },
  ];

  if (lot.source === "judicial") {
    return [
      { key: "account", title: "Create your portal account", detail: "Register on Remates Judiciales en Línea and accept the platform rules.", due: minus(lot.auction_date, 15), done: false, url: JUDICIAL_PORTAL },
      ...common,
      { key: "bid", title: "Place the bid on auction day", detail: `Between 00:00 and 23:59 on ${lot.auction_date}: enter your bid for lot ${lot.code}, transfer the ${pct} to the BanEcuador control account shown on the lot, and register the transfer in the portal. Keep the security code from the confirmation email to improve your bid.`, due: lot.auction_date, done: false, url: JUDICIAL_PORTAL },
      { key: "hearing", title: "Attend the bid qualification", detail: "The judge qualifies the bids and awards the lot. Watch the case for the auto de calificación.", due: lot.hearing_date, done: false },
      { key: "pay", title: "Pay the balance and register", detail: "Pay the balance within the term the judge sets, then protocolize the adjudication and register it at the Registro de la Propiedad.", due: null, done: false },
    ];
  }
  if (lot.source === "biess") {
    return [
      { key: "account", title: "Register as cliente rematista", detail: "Create a BIESS remates account and upload your documents. Qualification can take days, so do this first.", due: minus(lot.auction_date, 20), done: false, url: BIESS_PORTAL },
      { key: "qualified", title: "Get qualified", detail: "Wait for BIESS to approve you as rematista (direccion.coactivas@biess.fin.ec if it stalls).", due: minus(lot.auction_date, 10), done: false },
      ...common,
      { key: "bid", title: "Submit your postulación", detail: `Upload the lot requirements and submit your bid with the anticipo before ${lot.bids_end ?? lot.auction_date}.`, due: lot.auction_date, done: false, url: BIESS_PORTAL },
      { key: "pay", title: "Pay the balance and register", detail: "After the award, pay the balance in the term BIESS sets and register the deed.", due: null, done: false },
    ];
  }
  // CFN / Banco del Pacífico / BanEcuador portal
  return [
    { key: "account", title: "Register on the CFN remates portal", detail: "Create your user on remates.cfn.fin.ec.", due: minus(lot.doc_deadline ?? lot.auction_date, 5), done: false, url: CFN_PORTAL },
    { key: "forms", title: "Upload the mandatory forms", detail: "Download Anexo 1 and 2 (persona natural), fill in, sign, scan to PDF and upload them for this lot.", due: lot.doc_deadline, done: false, url: CFN_PORTAL },
    ...common,
    { key: "bid", title: "Bid and pay on auction day", detail: `On ${lot.auction_date}: use "Realizar postura" to generate the reference number, then pay the ${pct} at a Banco del Pacífico window the same day. The bid only counts once the deposit is paid.`, due: lot.auction_date, done: false, url: CFN_PORTAL },
    { key: "hearing", title: "Bid qualification hearing", detail: "Check the result on the portal (Visualizar posturas).", due: lot.hearing_date, done: false },
    { key: "pay", title: "Pay the balance and register", detail: "Pay the balance in the term set and register the deed.", due: null, done: false },
  ];
}
