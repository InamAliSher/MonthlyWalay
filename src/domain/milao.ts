import { computeBill, isScheduled, rateAt, type Bill } from "./bill";
import { eachDate, monthEnd, monthStart } from "./dates";
import { entryAmountPaisa, formatRs } from "./money";
import type { AppState, Lang, Wala } from "./types";
import { t, type StrKey } from "../i18n";

export type MilaoPartKind = "nagha" | "khali" | "advance" | "payment" | "katauti" | "pichla" | "oldRate" | "newRate" | "bonus";
export interface MilaoPart {
  kind: MilaoPartKind;
  amountPaisa: number; // signed contribution to (claimed - app baqi)
  days?: number;
}
export interface MilaoResult {
  claimedPaisa: number;
  appBaqiPaisa: number;
  farqPaisa: number;
  parts: MilaoPart[]; // exact-match subset, or all candidates when unexplained
  candidates: MilaoPart[];
  residualPaisa: number; // farq - sum(parts); 0 when exact
  exact: boolean;
}

/**
 * Wala ki copy se milao: the wala's copy shows a different kul.
 * Why? Each candidate is a signed amount by which the wala's kul
 * would be higher if that one thing were counted their way:
 * nagha/khali days charged, advance or katauti not counted,
 * pichla baqi added again, whole month at old/new rate, bonus
 * left out (negative). We look for a subset that sums EXACTLY to
 * the farq; if none does, the residual is named honestly instead
 * of forcing a story. Invariant: sum(parts) + residual = farq.
 */
export function milao(state: AppState, walaId: string, month: string, today: string, claimedPaisa: number): MilaoResult | null {
  const wala = state.walay.find((w) => w.id === walaId);
  const bill = computeBill(state, walaId, month, today);
  if (!wala || !bill) return null;
  const candidates = candidatesFor(state, wala, bill, month, today);
  const farq = claimedPaisa - bill.baqiPaisa;
  if (farq === 0) return { claimedPaisa, appBaqiPaisa: bill.baqiPaisa, farqPaisa: 0, parts: [], candidates, residualPaisa: 0, exact: true };
  // subset-sum over at most 8 candidates; prefer fewest parts
  let best: MilaoPart[] | null = null;
  for (let mask = 1; mask < 1 << candidates.length; mask++) {
    const subset = candidates.filter((_, i) => mask & (1 << i));
    if (subset.reduce((s, p) => s + p.amountPaisa, 0) === farq && (!best || subset.length < best.length)) best = subset;
  }
  if (best) return { claimedPaisa, appBaqiPaisa: bill.baqiPaisa, farqPaisa: farq, parts: best, candidates, residualPaisa: 0, exact: true };
  return { claimedPaisa, appBaqiPaisa: bill.baqiPaisa, farqPaisa: farq, parts: [], candidates, residualPaisa: farq, exact: false };
}

function candidatesFor(state: AppState, wala: Wala, bill: Bill, month: string, today: string): MilaoPart[] {
  const out: MilaoPart[] = [];
  if (wala.rateType === "perUnit") {
    const byDate = new Map(state.entries.filter((e) => e.walaId === wala.id).map((e) => [e.date, e]));
    let naghaValue = 0;
    let naghaDays = 0;
    for (const date of eachDate(monthStart(month), monthEnd(month))) {
      if (date > today || !isScheduled(wala, date)) continue;
      if (byDate.get(date)?.status === "nagha") {
        naghaDays += 1;
        naghaValue += entryAmountPaisa(wala.defaultQtyMilli, rateAt(wala, date));
      }
    }
    if (naghaValue) out.push({ kind: "nagha", amountPaisa: naghaValue, days: naghaDays });
    const khaliValue = bill.khaliDates.reduce((s, d) => s + entryAmountPaisa(wala.defaultQtyMilli, rateAt(wala, d)), 0);
    if (khaliValue) out.push({ kind: "khali", amountPaisa: khaliValue, days: bill.khaliDates.length });
    if (bill.segments.length > 1) {
      const first = bill.segments[0]!.ratePaisa;
      const last = bill.segments[bill.segments.length - 1]!.ratePaisa;
      const totalQty = bill.segments.reduce((s, seg) => s + seg.qtyMilli, 0);
      const atOld = entryAmountPaisa(totalQty, first) - bill.chargesPaisa;
      const atNew = entryAmountPaisa(totalQty, last) - bill.chargesPaisa;
      if (atOld) out.push({ kind: "oldRate", amountPaisa: atOld });
      if (atNew) out.push({ kind: "newRate", amountPaisa: atNew });
    }
  }
  if (bill.advancePaisa) out.push({ kind: "advance", amountPaisa: bill.advancePaisa });
  if (bill.paymentPaisa) out.push({ kind: "payment", amountPaisa: bill.paymentPaisa });
  if (bill.katautiPaisa) out.push({ kind: "katauti", amountPaisa: bill.katautiPaisa });
  if (bill.pichlaBaqiPaisa) out.push({ kind: "pichla", amountPaisa: bill.pichlaBaqiPaisa });
  if (bill.bonusPaisa) out.push({ kind: "bonus", amountPaisa: -bill.bonusPaisa });
  return out;
}

const PART_KEY: Record<MilaoPartKind, StrKey> = {
  nagha: "milaoNagha",
  khali: "milaoKhali",
  advance: "milaoAdvance",
  payment: "adaigi",
  katauti: "milaoKatauti",
  pichla: "milaoPichla",
  oldRate: "milaoOldRate",
  newRate: "milaoNewRate",
  bonus: "milaoBonus"
};

/** Polite WhatsApp farq message: never accusatory, working shown. */
export function milaoText(wala: Wala, month: string, result: MilaoResult, lang: Lang, hide = false): string {
  const lines = [
    `${t(lang, "assalam")}, ${wala.name}: ${t(lang, "milaoIntro")}`,
    `${t(lang, "milaoWalaKul")}: ${formatRs(result.claimedPaisa, hide)}`,
    `${t(lang, "milaoAppBaqi")}: ${formatRs(result.appBaqiPaisa, hide)}`,
    `${t(lang, "milaoFarq")}: ${formatRs(Math.abs(result.farqPaisa), hide)}`
  ];
  if (result.farqPaisa === 0) lines.push(t(lang, "milaoMilGaya"));
  else if (result.exact) {
    lines.push(t(lang, "milaoWajah"));
    for (const p of result.parts)
      lines.push(
        `· ${t(lang, PART_KEY[p.kind])}${p.days ? ` (${p.days} ${t(lang, "days")})` : ""}: ${formatRs(Math.abs(p.amountPaisa), hide)}`
      );
    lines.push(t(lang, "milaoCheck"));
  } else {
    lines.push(t(lang, "milaoSamajhNahi"));
    for (const p of result.candidates)
      lines.push(
        `· ${t(lang, PART_KEY[p.kind])}${p.days ? ` (${p.days} ${t(lang, "days")})` : ""}: ${formatRs(Math.abs(p.amountPaisa), hide)}`
      );
    lines.push(t(lang, "milaoCheck"));
  }
  lines.push(t(lang, "shukriya"));
  lines.push("Monthly Walay");
  return lines.join("\n");
}
