import { addDays, addMonths, daysBetween, eachDate, isRealDate, monthEnd, monthOf, monthStart, weekday } from "./dates";
import { entryAmountPaisa } from "./money";
import type { AppState, DayEntry, MoneyEntry, Wala } from "./types";

// Histories are sorted (validate enforces it); binary search keeps a
// crafted import with long histories from turning every day lookup
// into a linear scan.
function lastPointAt<T extends { from: string }>(points: T[], date: string): T | undefined {
  let lo = 0;
  let hi = points.length - 1;
  let found: T | undefined;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid]!.from <= date) {
      found = points[mid];
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}
export function rateAt(wala: Wala, date: string): number {
  return lastPointAt(wala.rateHistory, date)?.ratePaisa ?? wala.rateHistory[0]?.ratePaisa ?? 0;
}
function scheduleAt(wala: Wala, date: string): number[] {
  return lastPointAt(wala.scheduleHistory, date)?.days ?? wala.schedule;
}
// Archive gaps: a schedule-history [] segment that follows a
// non-empty segment is an archived interval, not a cable-style
// no-routine wala. Precomputed once per wala as [from, to) ranges
// so monthTotals never rescans the whole history per day.
function archiveGapRanges(wala: Wala): [string, string][] {
  const ranges: [string, string][] = [];
  let seenNonEmpty = wala.schedule.length > 0 && wala.scheduleHistory.length === 0;
  let gapFrom: string | null = null;
  let seenPoint = false;
  for (const point of wala.scheduleHistory) {
    if (point.days.length > 0) {
      seenNonEmpty = true;
      if (gapFrom) ranges.push([gapFrom, point.from]);
      gapFrom = null;
    } else if (!gapFrom && (seenNonEmpty || (seenPoint && point.from > wala.startDate))) {
      // Cable-style fixed wala (schedule=[]) never has a non-empty
      // segment: a later [] point after the start point is the
      // archive marker, and the next point (restore, also []) ends
      // the gap. Without this a restored cable retro-charged every
      // whole month it was archived.
      gapFrom = point.from;
    } else if (gapFrom && wala.schedule.length === 0 && point.from > gapFrom) {
      // Restore point for an empty-schedule wala: same [] days, so
      // it closes the gap instead of extending it.
      ranges.push([gapFrom, point.from]);
      gapFrom = null;
      seenNonEmpty = false;
    }
    seenPoint = true;
  }
  if (gapFrom) ranges.push([gapFrom, "9999-12-31"]);
  return ranges;
}

const dedupeSchedule = (history: Wala["scheduleHistory"]) =>
  history.filter((point, i, arr) => arr.findLastIndex((x) => x.from === point.from) === i).sort((a, b) => a.from.localeCompare(b.from));
const baseHistory = (wala: Wala) =>
  wala.scheduleHistory.length === 0 ? [{ from: wala.startDate, days: wala.schedule }] : wala.scheduleHistory;

/** Archive from tomorrow: today still counts, gap starts next day. */
export function archivedWala(wala: Wala, today: string): Wala {
  return {
    ...wala,
    archivedAt: today,
    scheduleHistory: dedupeSchedule([...baseHistory(wala), { from: addDays(today, 1), days: [] }])
  };
}
/** Restore from today; the archived interval stays a gap. */
export function restoredWala(wala: Wala, today: string): Wala {
  const { archivedAt: _drop, ...rest } = wala;
  return {
    ...rest,
    scheduleHistory: dedupeSchedule([...baseHistory(wala).filter((point) => point.from <= today), { from: today, days: wala.schedule }])
  };
}
/**
 * Schedule edit. While archived the new days are stored for the
 * restore, but no history point is written: a point dated during
 * the gap would close the gap early and retro-charge the months
 * between the edit and the restore.
 */
export function scheduleEditedWala(wala: Wala, days: number[], today: string): Wala {
  if (JSON.stringify([...days].sort()) === JSON.stringify([...wala.schedule].sort())) return { ...wala, schedule: days };
  if (wala.archivedAt) return { ...wala, schedule: days };
  return {
    ...wala,
    schedule: days,
    scheduleHistory: dedupeSchedule([...baseHistory(wala), { from: today, days }])
  };
}
/** Band toggle with duplicate guard (stale render / cross-tab). */
export function toggledClosedMonths(wala: Wala, month: string): string[] {
  const closed = wala.closedMonths ?? [];
  return closed.includes(month) ? closed.filter((m) => m !== month) : [...new Set([...closed, month])].sort().slice(-240);
}
/** Khali bhar dein: only dates still blank, never a duplicate day. */
export function fillBlankEntries(state: AppState, wala: Wala, dates: string[]): AppState["entries"] {
  const existing = new Set(state.entries.filter((e) => e.walaId === wala.id).map((e) => e.date));
  const added = dates
    .filter((date) => !existing.has(date))
    .map((date) => ({
      walaId: wala.id,
      date,
      status: "aaya" as const,
      qtyMilli: wala.defaultQtyMilli,
      ratePaisa: rateAt(wala, date)
    }));
  return [...state.entries, ...added];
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
  fromDate: string;
  toDate: string;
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

function monthTotals(
  wala: Wala,
  month: string,
  today: string,
  monthEntries: DayEntry[],
  monthMoney: MoneyEntry[],
  gapRanges: [string, string][],
  light = false
) {
  const start = monthStart(month);
  const end = monthEnd(month);
  const rangeEnd = [end, today, wala.archivedAt ?? end].sort()[0] ?? end;
  const rangeStart = wala.startDate > start ? wala.startDate : start;
  // Light mode (pichla walk) needs only kul/katauti/diye: per-unit
  // charges are every aaya entry in the month, scheduled or not, so
  // the day-by-day scheduled scan is skipped entirely.
  const scheduled = light ? [] : eachDate(rangeStart, rangeEnd).filter((d) => isScheduled(wala, d));
  const byDate = new Map<string, DayEntry>();
  for (const e of monthEntries) byDate.set(e.date, e);
  const scheduledSet = new Set(scheduled);
  let aaya = 0;
  let nagha = 0;
  let pendingDays = 0;
  const khaliDates: string[] = [];
  const aayaEvents: { date: string; rate: number; qty: number; amount: number }[] = [];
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
        aayaEvents.push({ date, rate, qty, amount });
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
        aayaEvents.push({ date: e.date, rate, qty, amount });
      }
    }
  }
  let fixed = 0;
  if (wala.rateType === "fixed") {
    const gapCoverFrom = wala.startDate > start ? wala.startDate : start;
    const wholeMonthArchivedGap = gapRanges.some(([from, to]) => from <= gapCoverFrom && to > end);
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
  // Segments in date order, one per contiguous run of the same
  // rate: a rate that returns later (220 -> 240 -> 220) is its own
  // segment, never merged across the middle rate or sorted by price.
  const segments: BillSegment[] = [];
  for (const ev of aayaEvents.sort((a, b) => a.date.localeCompare(b.date))) {
    const last = segments[segments.length - 1];
    if (last && last.ratePaisa === ev.rate) {
      last.days += 1;
      last.qtyMilli += ev.qty;
      last.amountPaisa += ev.amount;
      last.toDate = ev.date;
    } else {
      segments.push({ ratePaisa: ev.rate, days: 1, qtyMilli: ev.qty, amountPaisa: ev.amount, fromDate: ev.date, toDate: ev.date });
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
    segments,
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

interface BillIndex {
  entries: Map<string, Map<string, DayEntry[]>>;
  money: Map<string, Map<string, MoneyEntry[]>>;
}
// One shared index for every wala: Mahina computing 100 bills must
// not rescan all entries/money 100 times (crafted-import freeze).
function indexState(state: AppState): BillIndex {
  const entries = new Map<string, Map<string, DayEntry[]>>();
  for (const e of state.entries) {
    let byMonth = entries.get(e.walaId);
    if (!byMonth) entries.set(e.walaId, (byMonth = new Map()));
    const key = monthOf(e.date);
    const list = byMonth.get(key);
    if (list) list.push(e);
    else byMonth.set(key, [e]);
  }
  const money = new Map<string, Map<string, MoneyEntry[]>>();
  for (const m of state.money) {
    let byMonth = money.get(m.walaId);
    if (!byMonth) money.set(m.walaId, (byMonth = new Map()));
    const list = byMonth.get(m.appliesToMonth);
    if (list) list.push(m);
    else byMonth.set(m.appliesToMonth, [m]);
  }
  return { entries, money };
}

function billFor(state: AppState, wala: Wala, month: string, today: string, index: BillIndex): Bill {
  const entriesByMonth = index.entries.get(wala.id) ?? new Map<string, DayEntry[]>();
  const moneyByMonth = index.money.get(wala.id) ?? new Map<string, MoneyEntry[]>();
  const gapRanges = archiveGapRanges(wala);
  const totalsFor = (m: string, light = false) =>
    monthTotals(wala, m, today, entriesByMonth.get(m) ?? [], moneyByMonth.get(m) ?? [], gapRanges, light);
  const cur = totalsFor(month);
  // pichla baqi: cumulative earlier months, computed never typed.
  // Guard caps the walk at 600 months (50 years) so a corrupt or
  // ancient startDate can never hang the bill; real walay start
  // within the event era, far inside the cap.
  let pichla = 0;
  // Fixed walay charge every active month, so their walk starts at
  // startDate. Per-unit months with no entries and no money
  // contribute zero, so their walk starts at the first recorded
  // month instead of an ancient crafted startDate.
  const firstCandidates =
    wala.rateType === "perUnit"
      ? [...entriesByMonth.keys(), ...moneyByMonth.keys()].sort()
      : [monthOf(wala.startDate), ...moneyByMonth.keys()].sort();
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
    const t = totalsFor(cursor, true);
    pichla += t.kulPaisa - t.katautiPaisa - t.diyePaisa;
    cursor = addMonths(cursor, 1);
  }
  return {
    walaId: wala.id,
    month,
    ...cur,
    pichlaBaqiPaisa: pichla,
    baqiPaisa: pichla + cur.kulPaisa - cur.katautiPaisa - cur.diyePaisa
  };
}

export function computeBill(state: AppState, walaId: string, month: string, today: string): Bill | null {
  const wala = state.walay.find((w) => w.id === walaId);
  if (!wala) return null;
  return billFor(state, wala, month, today, indexState(state));
}

/** Every wala's bill for one month, sharing a single record index. */
export function computeBills(state: AppState, month: string, today: string): Map<string, Bill> {
  const index = indexState(state);
  return new Map(state.walay.map((wala) => [wala.id, billFor(state, wala, month, today, index)]));
}

/** Operator nazara: nonzero baqi rows, largest first, for a collection glance. */
export interface BaqiRow {
  walaId: string;
  baqiPaisa: number;
  sent: boolean;
  closed: boolean;
}
export function baqiList(rows: BaqiRow[]): { rows: BaqiRow[]; totalPositivePaisa: number } {
  const sorted = rows.filter((r) => r.baqiPaisa !== 0).sort((a, b) => b.baqiPaisa - a.baqiPaisa || a.walaId.localeCompare(b.walaId));
  return { rows: sorted, totalPositivePaisa: sorted.reduce((sum, r) => sum + Math.max(0, r.baqiPaisa), 0) };
}
