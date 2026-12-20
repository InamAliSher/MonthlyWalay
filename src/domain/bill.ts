import {
  addDays,
  addMonths,
  billingStartDayOf,
  daysBetween,
  eachDate,
  isRealDate,
  periodEnd,
  periodOf,
  periodStart,
  weekday
} from "./dates";
import { entryAmountPaisa } from "./money";
import type { AppState, DayEntry, MoneyEntry, PauseInterval, Wala } from "./types";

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

/** Archive from tomorrow: today still counts, gap starts next day.
 *  Already archived is a no-op: re-archiving moved archivedAt
 *  forward and let gap-period entries charge as off-schedule. */
export function archivedWala(wala: Wala, today: string): Wala {
  if (wala.archivedAt || !isRealDate(today)) return wala;
  return {
    ...wala,
    // Archiving ends any open pause at the archive date, so a
    // restore months later does not resume a stale pause.
    ...(wala.pauses?.length ? { pauses: normalizePauses(wala.pauses.map((p) => (p.to ? p : { ...p, to: today }))) } : {}),
    archivedAt: today,
    scheduleHistory: dedupeSchedule([...baseHistory(wala), { from: addDays(today, 1), days: [] }])
  };
}
/** Restore from today; the archived interval stays a gap.
 *  Not archived is a no-op: restoring an active wala rewrote its
 *  schedule history and could erase a future archive-gap point. */
export function restoredWala(wala: Wala, today: string): Wala {
  if (!wala.archivedAt || !isRealDate(today) || today < wala.archivedAt) return wala;
  const { archivedAt: _drop, ...rest } = wala;
  return {
    ...rest,
    scheduleHistory: dedupeSchedule([...baseHistory(wala).filter((point) => point.from <= today), { from: today, days: wala.schedule }])
  };
}
export const normalizePauses = (pauses: PauseInterval[] = []): PauseInterval[] => {
  const sorted = pauses
    .filter((x) => isRealDate(x.from) && (!x.to || (isRealDate(x.to) && x.to >= x.from)))
    .sort((a, b) => a.from.localeCompare(b.from));
  const out: PauseInterval[] = [];
  for (const x of sorted) {
    const last = out[out.length - 1];
    if (last && (!last.to || x.from <= addDays(last.to, 1))) {
      if (!last.to || !x.to) delete last.to;
      else if (x.to > last.to) last.to = x.to;
    } else out.push({ ...x });
  }
  return out.slice(-240);
};
export const isPausedOn = (wala: Wala, date: string): boolean => (wala.pauses ?? []).some((x) => date >= x.from && (!x.to || date <= x.to));
export const openPause = (wala: Wala): PauseInterval | undefined => (wala.pauses ?? []).find((x) => !x.to);
export function pausedWala(wala: Wala, from: string): Wala {
  if (wala.archivedAt || openPause(wala) || !isRealDate(from) || from < wala.startDate) return wala;
  return { ...wala, pauses: normalizePauses([...(wala.pauses ?? []), { from }]) };
}
export function resumedWala(wala: Wala, today: string): Wala {
  if (!openPause(wala)) return wala;
  const pauses = normalizePauses(
    (wala.pauses ?? []).flatMap((x) => {
      if (x.to) return [x];
      const to = addDays(today, -1);
      return to >= x.from ? [{ from: x.from, to }] : [];
    })
  );
  const { pauses: _drop, ...rest } = wala;
  return pauses.length ? { ...rest, pauses } : rest;
}
/**
 * Planned pause for known dates (Eid, safar, ghar band). Money-safe
 * guards: the range must start today or later (a retroactive pause
 * would silently un-charge confirmed days), must have an end date,
 * is capped at 92 days like range-nagha, and never touches a day
 * that already has an entry. Returns the wala unchanged when the
 * range is refused, so callers compare identity to show an error.
 */
export function plannedPauseWala(wala: Wala, from: string, to: string, today: string, entries: DayEntry[] = []): Wala {
  if (wala.archivedAt || !isRealDate(from) || !isRealDate(to)) return wala;
  if (from < today || to < from || daysBetween(from, to) > 92) return wala;
  if (entries.some((e) => e.walaId === wala.id && e.date >= from && e.date <= to)) return wala;
  const pauses = normalizePauses([...(wala.pauses ?? []), { from, to }]);
  return JSON.stringify(pauses) === JSON.stringify(normalizePauses(wala.pauses)) ? wala : { ...wala, pauses };
}

/** Cancel pause days from `from` onwards (a planned pause called
 *  off, or the future tail of an open pause). Past pause days and
 *  confirmed entries are never rewritten. */
export function cancelPauseFrom(wala: Wala, from: string): Wala {
  if (!isRealDate(from) || !(wala.pauses ?? []).length) return wala;
  const pauses = normalizePauses(
    (wala.pauses ?? []).flatMap((x) => {
      if (x.to && x.to < from) return [x];
      if (x.from >= from) return [];
      const to = addDays(from, -1);
      return to >= x.from ? [{ from: x.from, to }] : [];
    })
  );
  const { pauses: _drop, ...rest } = wala;
  return pauses.length ? { ...rest, pauses } : rest;
}

/** Ghar band: planned pause across every active wala at once.
 *  Walay with an entry inside the range are skipped, never
 *  overwritten; the caller reports how many were skipped. */
export function bulkPlannedPause(
  state: AppState,
  from: string,
  to: string,
  today: string
): { state: AppState; applied: number; skipped: number } {
  let applied = 0;
  let skipped = 0;
  const walay = state.walay.map((w) => {
    if (w.archivedAt) return w;
    const next = plannedPauseWala(w, from, to, today, state.entries);
    if (next !== w) applied += 1;
    else if (!isPausedOn(w, from) || !isPausedOn(w, to)) skipped += 1;
    return next;
  });
  return { state: applied ? { ...state, walay } : state, applied, skipped };
}

function pauseOverlapNormalized(pauses: PauseInterval[], from: string, to: string, today?: string): number {
  if (from > to) return 0;
  return pauses.reduce((sum, x) => {
    const a = x.from > from ? x.from : from;
    // Open pause: only days already lived count. Counting to period
    // end dropped a fixed bill the day pause started, then jumped
    // back on resume. Closed planned pauses count in full.
    const cap = !x.to && today && today < to ? today : to;
    const b = !x.to || x.to > cap ? cap : x.to;
    return sum + (a <= b ? daysBetween(a, b) + 1 : 0);
  }, 0);
}

export function pauseOverlapDays(wala: Wala, from: string, to: string, today?: string): number {
  return pauseOverlapNormalized(normalizePauses(wala.pauses), from, to, today);
}

/**
 * Schedule edit. While archived the new days are stored for the
 * restore, but no history point is written: a point dated during
 * the gap would close the gap early and retro-charge the months
 * between the edit and the restore.
 */
export function scheduleEditedWala(wala: Wala, days: number[], today: string): Wala {
  // No-days is the archive-gap encoding; a plain edit to [] would
  // silently stop fixed charging and later retro-charge archived
  // months. Refuse: pause/archive are the honest routes.
  if (days.length === 0 && wala.schedule.length > 0) return wala;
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
/** Khali bhar dein: only scheduled dates still blank, never a
 *  duplicate day. Duplicate or off-schedule dates in the input
 *  used to write duplicate/off-routine aaya entries that charged
 *  and then failed validation on the next load. */
export function fillBlankEntries(state: AppState, wala: Wala, dates: string[]): AppState["entries"] {
  const existing = new Set(state.entries.filter((e) => e.walaId === wala.id).map((e) => e.date));
  const added = [...new Set(dates)]
    .filter((date) => isRealDate(date) && !existing.has(date) && isScheduled(wala, date))
    .map((date) => ({
      walaId: wala.id,
      date,
      status: "aaya" as const,
      qtyMilli: wala.defaultQtyMilli,
      ratePaisa: rateAt(wala, date)
    }));
  return [...state.entries, ...added];
}
const isRoutineDay = (wala: Wala, date: string) =>
  date >= wala.startDate && (!wala.archivedAt || date <= wala.archivedAt) && scheduleAt(wala, date).includes(weekday(date));
export const isScheduled = (wala: Wala, date: string) => isRoutineDay(wala, date) && !isPausedOn(wala, date);

/**
 * Why a day cannot be confirmed (Aa gaya) for this wala, or null
 * when it can. A fixed wala with no routine days on that date
 * (cable-style schedule=[]) has no visit to log: confirming would
 * create a meaningless entry the bill ignores. Per-unit walay
 * keep the off-schedule path, which charges.
 */
export type DayConfirmBlock = "future" | "archived" | "beforeStart" | "fixedNoRoutine" | "paused";
export function dayConfirmBlock(wala: Wala, date: string, today: string): DayConfirmBlock | null {
  if (date > today) return "future";
  if (wala.archivedAt && date > wala.archivedAt) return "archived";
  if (date < wala.startDate) return "beforeStart";
  if (isPausedOn(wala, date)) return "paused";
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
  periodStart: string;
  periodEnd: string;
  billingStartDay: number;
  periodDays: number;
  scheduledDays: number;
  pausedDays: number;
  pausedDates: string[];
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
  fixedFullPaisa: number;
  fixedPausedDays: number;
}

function monthTotals(
  wala: Wala,
  month: string,
  today: string,
  monthEntries: DayEntry[],
  monthMoney: MoneyEntry[],
  gapRanges: [string, string][],
  startDay = 1,
  light = false,
  // Normalized once per bill: the pichla walk calls this per month,
  // and re-sorting up to 240 pauses every month froze crafted states.
  normalizedPauses: PauseInterval[] = normalizePauses(wala.pauses)
) {
  const start = periodStart(month, startDay);
  const end = periodEnd(month, startDay);
  const rangeEnd = [end, today, wala.archivedAt ?? end].sort()[0] ?? end;
  const rangeStart = wala.startDate > start ? wala.startDate : start;
  // Light mode (pichla walk) needs only kul/katauti/diye: per-unit
  // charges are every aaya entry in the month, scheduled or not, so
  // the day-by-day scheduled scan is skipped entirely.
  const routine = light ? [] : eachDate(rangeStart, rangeEnd).filter((d) => isRoutineDay(wala, d));
  const byDate = new Map<string, DayEntry>();
  for (const e of monthEntries) byDate.set(e.date, e);
  // Confirmed aaya wins over pause (sync union can create overlap):
  // it charges and counts as aaya, never inert behind a pause stamp.
  const aayaOn = (d: string) => byDate.get(d)?.status === "aaya";
  const pausedDates = routine.filter((d) => isPausedOn(wala, d) && !aayaOn(d));
  const scheduled = routine.filter((d) => !isPausedOn(wala, d) || aayaOn(d));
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
  let fixedFull = 0;
  const periodDays = daysBetween(start, end) + 1;
  const fixedSpanFrom = wala.startDate > start ? wala.startDate : start;
  const fixedSpanTo = wala.archivedAt && wala.archivedAt < end ? wala.archivedAt : end;
  // Fixed pause deducts scheduled working days only: pausing a
  // kaam wali on her Sunday off must not cut the salary.
  const fixedPausedDates =
    wala.rateType === "fixed"
      ? eachDate(fixedSpanFrom, fixedSpanTo).filter(
          (d) => isRoutineDay(wala, d) && normalizedPauses.some((x) => d >= x.from && (x.to ? d <= x.to : d <= today))
        )
      : [];
  const fixedPausedDays = fixedPausedDates.length;
  const periodScheduledDays = eachDate(start, end).filter((d) => isRoutineDay(wala, d)).length;
  if (wala.rateType === "fixed") {
    const wholeMonthArchivedGap = gapRanges.some(([from, to]) => from <= fixedSpanFrom && to > end);
    const active = wala.startDate <= end && (!wala.archivedAt || wala.archivedAt >= start) && !wholeMonthArchivedGap;
    if (active && month <= periodOf(today, startDay)) {
      // Rate in effect when the active period began; a mid-period
      // rate change applies from the next period. Explicit pause
      // days reduce the fixed charge pro-rata; a pause covering
      // every active day charges nothing. Start/archive mid-period
      // still charges the agreed period in full, as before.
      fixedFull = rateAt(wala, fixedSpanFrom);
      const activeScheduledDays = eachDate(fixedSpanFrom, fixedSpanTo).filter((d) => isRoutineDay(wala, d)).length;
      fixed =
        fixedPausedDays >= activeScheduledDays && activeScheduledDays > 0
          ? 0
          : periodScheduledDays > 0
            ? Math.round((fixedFull * (periodScheduledDays - Math.min(fixedPausedDays, periodScheduledDays))) / periodScheduledDays)
            : fixedFull;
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
    periodStart: start,
    periodEnd: end,
    billingStartDay: startDay,
    periodDays,
    scheduledDays: light ? 0 : routine.length,
    pausedDays:
      wala.rateType === "fixed" ? fixedPausedDates.filter((d) => d <= rangeEnd).length : pausedDates.length,
    pausedDates,
    aayaDays: aaya,
    naghaDays: nagha,
    khaliDays: khaliDates.length,
    khaliDates,
    offScheduleDays,
    pendingDays,
    segments,
    chargesPaisa: charges,
    fixedPaisa: fixed,
    fixedFullPaisa: fixedFull,
    fixedPausedDays,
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
    const key = periodOf(e.date, billingStartDayOf(state));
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
  const normalizedPauses = normalizePauses(wala.pauses);
  const startDay = billingStartDayOf(state);
  const totalsFor = (m: string, light = false) =>
    monthTotals(wala, m, today, entriesByMonth.get(m) ?? [], moneyByMonth.get(m) ?? [], gapRanges, startDay, light, normalizedPauses);
  const cur = totalsFor(month);
  // pichla baqi: opening baqi plus cumulative earlier months.
  // Guard caps the walk at 600 months (50 years) so a corrupt or
  // ancient startDate can never hang the bill; real walay start
  // within the event era, far inside the cap.
  // Opening baqi (paper-copy arrears at start) counts once, from
  // the start period onward; months before the wala started never
  // carry it.
  let pichla = month >= periodOf(wala.startDate, startDay) ? (wala.openingBaqiPaisa ?? 0) : 0;
  // Fixed walay charge every active month, so their walk starts at
  // startDate. Per-unit months with no entries and no money
  // contribute zero, so their walk starts at the first recorded
  // month instead of an ancient crafted startDate.
  const firstCandidates =
    wala.rateType === "perUnit"
      ? [...entriesByMonth.keys(), ...moneyByMonth.keys()].sort()
      : [periodOf(wala.startDate, startDay), ...moneyByMonth.keys()].sort();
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
