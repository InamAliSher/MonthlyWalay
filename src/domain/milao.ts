import { computeBill, isScheduled, rateAt, type Bill } from "./bill";
import { addDays, eachDate, periodLabel, weekday } from "./dates";
import { cleanName } from "./share";
import { entryAmountPaisa, formatRs } from "./money";
import type { AppState, Lang, Wala } from "./types";
import { PRESET_NAMES, t, type StrKey } from "../i18n";

export type MilaoPartKind = "nagha" | "khali" | "advance" | "payment" | "katauti" | "pichla" | "oldRate" | "newRate" | "bonus" | "pause";
export interface MilaoPart {
  kind: MilaoPartKind;
  amountPaisa: number; // signed contribution to (claimed - app baqi)
  days?: number;
  credit?: boolean; // pichla was a credit (zyada diye), not a debt
}
export interface MilaoResult {
  claimedPaisa: number;
  appBaqiPaisa: number;
  farqPaisa: number;
  parts: MilaoPart[]; // exact-match subset, or all candidates when unexplained
  candidates: MilaoPart[];
  residualPaisa: number; // farq - sum(parts); 0 when exact
  exact: boolean;
  billingStartDay?: number;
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
  if (farq === 0)
    return {
      claimedPaisa,
      appBaqiPaisa: bill.baqiPaisa,
      farqPaisa: 0,
      parts: [],
      candidates,
      residualPaisa: 0,
      exact: true,
      billingStartDay: bill.billingStartDay
    };
  // subset-sum over at most 10 candidates; prefer fewest parts
  let best: MilaoPart[] | null = null;
  let exactCount = 0;
  for (let mask = 1; mask < 1 << candidates.length; mask++) {
    const subset = candidates.filter((_, i) => mask & (1 << i));
    // Whole month at old rate AND whole month at new rate is an
    // impossible story; never an exact attribution.
    if (subset.some((x) => x.kind === "oldRate") && subset.some((x) => x.kind === "newRate")) continue;
    if (subset.reduce((s, p) => s + p.amountPaisa, 0) === farq) {
      exactCount += 1;
      if (!best || subset.length < best.length) best = subset;
    }
  }
  // Exact arithmetic is not exact attribution: if two different
  // subsets explain the farq, name no cause rather than guess one.
  if (best && exactCount === 1)
    return {
      claimedPaisa,
      appBaqiPaisa: bill.baqiPaisa,
      farqPaisa: farq,
      parts: best,
      candidates,
      residualPaisa: 0,
      exact: true,
      billingStartDay: bill.billingStartDay
    };
  return {
    claimedPaisa,
    appBaqiPaisa: bill.baqiPaisa,
    farqPaisa: farq,
    parts: [],
    candidates,
    residualPaisa: farq,
    exact: false,
    billingStartDay: bill.billingStartDay
  };
}

function candidatesFor(state: AppState, wala: Wala, bill: Bill, month: string, today: string): MilaoPart[] {
  const out: MilaoPart[] = [];
  if (wala.rateType === "perUnit") {
    const byDate = new Map(state.entries.filter((e) => e.walaId === wala.id).map((e) => [e.date, e]));
    let naghaValue = 0;
    let naghaDays = 0;
    for (const date of eachDate(bill.periodStart, bill.periodEnd)) {
      if (date > today || !isScheduled(wala, date)) continue;
      if (byDate.get(date)?.status === "nagha") {
        naghaDays += 1;
        naghaValue += entryAmountPaisa(wala.defaultQtyMilli, rateAt(wala, date));
      }
    }
    if (naghaValue) out.push({ kind: "nagha", amountPaisa: naghaValue, days: naghaDays });
    const khaliValue = bill.khaliDates.reduce((s, d) => s + entryAmountPaisa(wala.defaultQtyMilli, rateAt(wala, d)), 0);
    if (khaliValue) out.push({ kind: "khali", amountPaisa: khaliValue, days: bill.khaliDates.length });
    const pauseValue = bill.pausedDates.reduce((sum, d) => sum + entryAmountPaisa(wala.defaultQtyMilli, rateAt(wala, d)), 0);
    if (pauseValue) out.push({ kind: "pause", amountPaisa: pauseValue, days: bill.pausedDates.length });
    if (bill.segments.length > 1) {
      const first = bill.segments[0]!.ratePaisa;
      const last = bill.segments[bill.segments.length - 1]!.ratePaisa;
      // Daily rounding, exactly as the bill charges: total-qty x
      // rate rounded once was off by a paisa per day on rates like
      // Rs 33.33 at 1.5 litre, so a true old-rate kul never matched
      // exactly and milao reported it unexplained.
      const charged = [...byDate.values()].filter(
        (e) =>
          e.status === "aaya" &&
          e.date >= bill.periodStart &&
          e.date <= bill.periodEnd &&
          e.date <= today &&
          e.date >= wala.startDate &&
          (!wala.archivedAt || e.date <= wala.archivedAt)
      );
      const atRate = (rate: number) =>
        charged.reduce((s, e) => s + entryAmountPaisa(e.qtyMilli ?? wala.defaultQtyMilli, rate), 0) - bill.chargesPaisa;
      const atOld = atRate(first);
      const atNew = atRate(last);
      if (atOld) out.push({ kind: "oldRate", amountPaisa: atOld });
      if (atNew) out.push({ kind: "newRate", amountPaisa: atNew });
    }
  }
  if (wala.rateType === "fixed" && bill.fixedFullPaisa > 0) {
    // Rate tay mid-month: app charges the rate at month start all
    // month; the wala may charge the whole month at the rate before
    // or after. Nagha: app charges full fixed; the wala may deduct
    // nagha days pro-rata, so their kul is lower by that share.
    const start = bill.periodStart;
    if (wala.startDate < start) {
      const before = rateAt(wala, addDays(start, -1));
      if (before !== bill.fixedFullPaisa) out.push({ kind: "oldRate", amountPaisa: before - bill.fixedFullPaisa });
    }
    const inMonth = wala.rateHistory.filter((r) => r.from > start && r.from <= bill.periodEnd);
    const lastInMonth = inMonth[inMonth.length - 1];
    if (lastInMonth && lastInMonth.ratePaisa !== bill.fixedFullPaisa)
      out.push({ kind: "newRate", amountPaisa: lastInMonth.ratePaisa - bill.fixedFullPaisa });
    if (bill.fixedFullPaisa > bill.fixedPaisa)
      out.push({ kind: "pause", amountPaisa: bill.fixedFullPaisa - bill.fixedPaisa, days: bill.fixedPausedDays });
    // Denominator is the FULL period's routine days: the fixed
    // charge is for the whole month, so a wala deducting nagha
    // pro-rata divides by the month, not by the days elapsed so
    // far (bill.scheduledDays stops at today/start/archive).
    const fullMonthDays = eachDate(bill.periodStart, bill.periodEnd).filter((d) => wala.schedule.includes(weekday(d))).length;
    if (bill.naghaDays > 0 && fullMonthDays > 0)
      out.push({
        kind: "nagha",
        amountPaisa: -Math.round((bill.fixedPaisa * bill.naghaDays) / fullMonthDays),
        days: bill.naghaDays
      });
  }
  if (bill.advancePaisa) out.push({ kind: "advance", amountPaisa: bill.advancePaisa });
  if (bill.paymentPaisa) out.push({ kind: "payment", amountPaisa: bill.paymentPaisa });
  if (bill.katautiPaisa) out.push({ kind: "katauti", amountPaisa: bill.katautiPaisa });
  // Pichla debt double-added raises their kul by pichla; pichla
  // credit forgotten also raises it, by the credit amount. Either
  // way the contribution is +|pichla|, never the signed value.
  if (bill.pichlaBaqiPaisa)
    out.push({ kind: "pichla", amountPaisa: Math.abs(bill.pichlaBaqiPaisa), ...(bill.pichlaBaqiPaisa < 0 ? { credit: true } : {}) });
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
  bonus: "milaoBonus",
  pause: "milaoPause"
};

/** Existing label for a part; payment reuses adaigi, pichla credit reuses zyadaDiye. */
export function milaoPartKey(part: MilaoPart): StrKey {
  if (part.kind === "pichla" && part.credit) return "zyadaDiye";
  // Fixed wala: negative nagha means they deducted nagha pro-rata
  // while the app charged full. "Nagha din gin liye" would accuse
  // them of the opposite, so use the plain nagha label.
  if (part.kind === "nagha" && part.amountPaisa < 0) return "nagha";
  return PART_KEY[part.kind];
}

/** Polite WhatsApp farq message: never accusatory, working shown. */
export function milaoText(wala: Wala, month: string, result: MilaoResult, lang: Lang, hide = false): string {
  const defaultNames = Object.values(PRESET_NAMES).map((m) => m[wala.preset]);
  const shownName = defaultNames.includes(wala.name) ? PRESET_NAMES[lang][wala.preset] : cleanName(wala.name);
  const lines = [
    `${t(lang, "assalam")}, ${shownName || PRESET_NAMES[lang][wala.preset]}: ${t(lang, "milaoIntro")} (${periodLabel(month, result.billingStartDay ?? 1, lang)})`,
    `${t(lang, "milaoWalaKul")}: ${formatRs(result.claimedPaisa, hide)}`,
    `${t(lang, "milaoAppBaqi")}: ${formatRs(result.appBaqiPaisa, hide)}`,
    `${t(lang, "milaoFarq")}: ${formatRs(result.farqPaisa, hide)}`
  ];
  if (result.farqPaisa === 0) lines.push(t(lang, "milaoMilGaya"));
  else if (result.exact) {
    lines.push(t(lang, "milaoWajah"));
    for (const p of result.parts)
      lines.push(`· ${t(lang, milaoPartKey(p))}${p.days ? ` (${p.days} ${t(lang, "days")})` : ""}: ${formatRs(p.amountPaisa, hide)}`);
    lines.push(t(lang, "milaoCheck"));
  } else {
    lines.push(t(lang, "milaoSamajhNahi"));
    for (const p of result.candidates)
      lines.push(`· ${t(lang, milaoPartKey(p))}${p.days ? ` (${p.days} ${t(lang, "days")})` : ""}: ${formatRs(p.amountPaisa, hide)}`);
    lines.push(`${t(lang, "milaoResidual")}: ${formatRs(result.residualPaisa, hide)}`);
    lines.push(t(lang, "milaoCheck"));
  }
  lines.push(t(lang, "shukriya"));
  lines.push("Monthly Walay");
  return lines.join("\n");
}
