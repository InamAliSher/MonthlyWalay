import { addMonths, eachDate, monthEnd, monthOf, monthStart, weekday } from "./dates";
import { entryAmountPaisa } from "./money";
import type { AppState, DayEntry, Wala } from "./types";

export function rateAt(wala: Wala, date: string): number {
  let rate = wala.rateHistory[0]?.ratePaisa ?? 0;
  for (const point of wala.rateHistory) if (point.from <= date) rate = point.ratePaisa;
  return rate;
}
function scheduleAt(wala: Wala, date: string): number[] {
  let days = wala.schedule;
  for (const point of wala.scheduleHistory) if (point.from <= date) days = point.days;
  return days;
}
export const isScheduled = (wala: Wala, date: string) =>
  date >= wala.startDate && (!wala.archivedAt || date <= wala.archivedAt) && scheduleAt(wala, date).includes(weekday(date));

interface BillSegment {
  ratePaisa: number;
  days: number;
  qtyMilli: number;
  amountPaisa: number;
}
export interface Bill {
  walaId: string;
  month: string;
  scheduledDays: number;
  aayaDays: number;
  naghaDays: number;
  khaliDays: number;
  khaliDates: string[];
  offScheduleDays: number;
  pendingDays: number;
  segments: BillSegment[];
  chargesPaisa: number;
  bonusPaisa: number;
  kulPaisa: number;
  diyePaisa: number;
  advancePaisa: number;
  paymentPaisa: number;
  katautiPaisa: number;
  pichlaBaqiPaisa: number;
  baqiPaisa: number;
  fixedPaisa: number;
}

function monthTotals(state: AppState, wala: Wala, month: string, today: string) {
  const start = monthStart(month);
  const end = monthEnd(month);
  const rangeEnd = [end, today, wala.archivedAt ?? end].sort()[0] ?? end;
  const rangeStart = wala.startDate > start ? wala.startDate : start;
  const scheduled = eachDate(rangeStart, rangeEnd).filter((d) => isScheduled(wala, d));
  const byDate = new Map<string, DayEntry>();
  for (const e of state.entries) if (e.walaId === wala.id && monthOf(e.date) === month) byDate.set(e.date, e);
  let aaya = 0;
  let nagha = 0;
  let pendingDays = 0;
  const khaliDates: string[] = [];
  const segMap = new Map<number, BillSegment>();
  let charges = 0;
  for (const date of scheduled) {
    const e = byDate.get(date);
    if (!e) {
      if (date < today) khaliDates.push(date);
      else pendingDays += 1;
    } else if (e.status === "nagha") nagha += 1;
    else {
      aaya += 1;
      if (wala.rateType === "perUnit") {
        const rate = e.ratePaisa ?? rateAt(wala, date);
        const qty = e.qtyMilli ?? wala.defaultQtyMilli;
        const amount = entryAmountPaisa(qty, rate);
        charges += amount;
        const seg = segMap.get(rate) ?? { ratePaisa: rate, days: 0, qtyMilli: 0, amountPaisa: 0 };
        seg.days += 1;
        seg.qtyMilli += qty;
        seg.amountPaisa += amount;
        segMap.set(rate, seg);
      }
    }
  }
  // off-schedule aaya still charges (per-unit); counted apart so
  // aaya + nagha + khali reconciles against scheduled + off-schedule days
  let offScheduleDays = 0;
  for (const e of byDate.values()) {
    if (
      e.status === "aaya" &&
      !scheduled.includes(e.date) &&
      e.date <= today &&
      e.date >= wala.startDate &&
      (!wala.archivedAt || e.date <= wala.archivedAt)
    ) {
      aaya += 1;
      offScheduleDays += 1;
      if (wala.rateType === "perUnit") {
        const rate = e.ratePaisa ?? rateAt(wala, e.date);
        const qty = e.qtyMilli ?? wala.defaultQtyMilli;
        const amount = entryAmountPaisa(qty, rate);
        charges += amount;
        const seg = segMap.get(rate) ?? { ratePaisa: rate, days: 0, qtyMilli: 0, amountPaisa: 0 };
        seg.days += 1;
        seg.qtyMilli += qty;
        seg.amountPaisa += amount;
        segMap.set(rate, seg);
      }
    }
  }
  let fixed = 0;
  if (wala.rateType === "fixed") {
    const active = wala.startDate <= end && (!wala.archivedAt || wala.archivedAt >= start);
    if (active && month <= monthOf(today)) {
      // rate in effect when the active month began; a mid-month rate
      // change applies from the next month, earlier bill never rewrites
      fixed = rateAt(wala, wala.startDate > start ? wala.startDate : start);
      charges += fixed;
    }
  }
  let bonus = 0;
  let diye = 0;
  let advance = 0;
  let payment = 0;
  let katauti = 0;
  for (const m of state.money) {
    if (m.walaId !== wala.id || m.appliesToMonth !== month) continue;
    if (m.date > today) continue; // future cash not yet diye
    if (m.kind === "bonus") bonus += m.amountPaisa;
    else if (m.kind === "deduction") katauti += m.amountPaisa;
    else {
      diye += m.amountPaisa;
      if (m.kind === "advance") advance += m.amountPaisa;
      else payment += m.amountPaisa;
    }
  }
  return {
    scheduledDays: scheduled.length,
    aayaDays: aaya,
    naghaDays: nagha,
    khaliDays: khaliDates.length,
    khaliDates,
    offScheduleDays,
    pendingDays,
    segments: [...segMap.values()].sort((a, b) => a.ratePaisa - b.ratePaisa),
    chargesPaisa: charges,
    fixedPaisa: fixed,
    bonusPaisa: bonus,
    kulPaisa: charges + bonus,
    diyePaisa: diye,
    advancePaisa: advance,
    paymentPaisa: payment,
    katautiPaisa: katauti
  };
}

export function computeBill(state: AppState, walaId: string, month: string, today: string): Bill | null {
  const wala = state.walay.find((w) => w.id === walaId);
  if (!wala) return null;
  const cur = monthTotals(state, wala, month, today);
  // pichla baqi: cumulative earlier months, computed never typed
  let pichla = 0;
  const firstCandidates = [monthOf(wala.startDate), ...state.money.filter((m) => m.walaId === wala.id).map((m) => m.appliesToMonth)].sort();
  let cursor = firstCandidates[0] ?? month;
  let guard = 0;
  while (cursor < month && guard < 240) {
    const t = monthTotals(state, wala, cursor, today);
    pichla += t.kulPaisa - t.katautiPaisa - t.diyePaisa;
    cursor = addMonths(cursor, 1);
    guard += 1;
  }
  return {
    walaId,
    month,
    ...cur,
    pichlaBaqiPaisa: pichla,
    baqiPaisa: pichla + cur.kulPaisa - cur.katautiPaisa - cur.diyePaisa
  };
}
