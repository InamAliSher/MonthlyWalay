import { addMonths, daysBetween, eachDate, isRealDate, monthEnd, monthOf, monthStart, weekday } from "./dates";
import { entryAmountPaisa } from "./money";
import type { AppState, DayEntry, MoneyEntry, Wala } from "./types";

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

/**
 * Why a day cannot be confirmed (Aa gaya) for this wala, or null
 * when it can. A fixed wala with no routine days on that date
 * (cable-style schedule=[]) has no visit to log: confirming would
 * create a meaningless entry the bill ignores. Per-unit walay
 * keep the off-schedule path, which charges.
 */
export type DayConfirmBlock = "future" | "archived" | "beforeStart" | "fixedNoRoutine";
export function dayConfirmBlock(wala: Wala, date: string, today: string): DayConfirmBlock | null {
  if (date > today) return "future";
  if (wala.archivedAt && date > wala.archivedAt) return "archived";
  if (date < wala.startDate) return "beforeStart";
  if (wala.rateType === "fixed" && scheduleAt(wala, date).length === 0) return "fixedNoRoutine";
  return null;
}

/** Why a new rate cannot start on `from`, or null when it can. */
export type RateFromBlock = "invalid" | "future" | "beforeStart";
export function rateFromBlock(wala: Wala, from: string, today: string): RateFromBlock | null {
  if (!isRealDate(from)) return "invalid";
  if (from > today) return "future";
  if (from < wala.startDate) return "beforeStart";
  return null;
}

/** Why a range-nagha cannot apply, or null when it can. */
export type RangeNaghaBlock = "missing" | "reversed" | "future" | "tooLong";
export function rangeNaghaBlock(from: string, to: string, today: string): RangeNaghaBlock | null {
  if (!isRealDate(from) || !isRealDate(to)) return "missing";
  if (from > to) return "reversed";
  if (from > today) return "future";
  if (daysBetween(from, to) > 92) return "tooLong";
  return null;
}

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

function monthTotals(wala: Wala, month: string, today: string, monthEntries: DayEntry[], monthMoney: MoneyEntry[]) {
  const start = monthStart(month);
  const end = monthEnd(month);
  const rangeEnd = [end, today, wala.archivedAt ?? end].sort()[0] ?? end;
  const rangeStart = wala.startDate > start ? wala.startDate : start;
  const scheduled = eachDate(rangeStart, rangeEnd).filter((d) => isScheduled(wala, d));
  const byDate = new Map<string, DayEntry>();
  for (const e of monthEntries) byDate.set(e.date, e);
  const scheduledSet = new Set(scheduled);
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
      !scheduledSet.has(e.date) &&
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
    // Archive gap: a schedule-history [] segment that follows a
    // non-empty segment is an archived interval, not a cable-style
    // no-routine wala. A month spent entirely in such a gap (after
    // archive then restore) must not charge fixed rent.
    const inArchiveGap = (date: string) => {
      let gap = false;
      let seenNonEmpty = wala.schedule.length > 0 && wala.scheduleHistory.length === 0;
      for (const point of wala.scheduleHistory) {
        if (point.from > date) break;
        if (point.days.length > 0) {
          seenNonEmpty = true;
          gap = false;
        } else if (seenNonEmpty) gap = true;
      }
      return gap;
    };
    const monthDays = eachDate(start, end);
    const wholeMonthArchivedGap = monthDays.every((d) => d < wala.startDate || inArchiveGap(d));
    const active = wala.startDate <= end && (!wala.archivedAt || wala.archivedAt >= start) && !wholeMonthArchivedGap;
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
  for (const m of monthMoney) {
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
  // index this wala's entries/money by month once, so the pichla
  // walk is O(months + records), not O(months x records)
  const entriesByMonth = new Map<string, DayEntry[]>();
  for (const e of state.entries) {
    if (e.walaId !== wala.id) continue;
    const key = monthOf(e.date);
    const list = entriesByMonth.get(key);
    if (list) list.push(e);
    else entriesByMonth.set(key, [e]);
  }
  const moneyByMonth = new Map<string, MoneyEntry[]>();
  for (const m of state.money) {
    if (m.walaId !== wala.id) continue;
    const list = moneyByMonth.get(m.appliesToMonth);
    if (list) list.push(m);
    else moneyByMonth.set(m.appliesToMonth, [m]);
  }
  const totalsFor = (m: string) => monthTotals(wala, m, today, entriesByMonth.get(m) ?? [], moneyByMonth.get(m) ?? []);
  const cur = totalsFor(month);
  // pichla baqi: cumulative earlier months, computed never typed.
  // Guard caps the walk at 600 months (50 years) so a corrupt or
  // ancient startDate can never hang the bill; real walay start
  // within the event era, far inside the cap.
  let pichla = 0;
  const firstCandidates = [monthOf(wala.startDate), ...moneyByMonth.keys()].sort();
  let cursor = firstCandidates[0] ?? month;
  const earliest = addMonths(month, -600);
  if (cursor < earliest) {
    // money older than the cap still counts, folded in directly;
    // only ancient fixed/per-unit charges are truncated by the cap
    for (const [m, list] of moneyByMonth) {
      if (m >= earliest || m >= month) continue;
      for (const entry of list) {
        if (entry.date > today) continue;
        if (entry.kind === "bonus") pichla += entry.amountPaisa;
        else pichla -= entry.amountPaisa;
      }
    }
    cursor = earliest;
  }
  while (cursor < month) {
    const t = totalsFor(cursor);
    pichla += t.kulPaisa - t.katautiPaisa - t.diyePaisa;
    cursor = addMonths(cursor, 1);
  }
  return {
    walaId,
    month,
    ...cur,
    pichlaBaqiPaisa: pichla,
    baqiPaisa: pichla + cur.kulPaisa - cur.katautiPaisa - cur.diyePaisa
  };
}
