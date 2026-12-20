import { computeBills, isScheduled, rateAt, type Bill } from "./bill";
import { addMonths, daysInMonth, eachDate, isMonthKey, isRealDate, monthOf, monthStart, pad, periodOf, yesterdayOf } from "./dates";
import { normalizeWhatsapp } from "./share";
import type { AppState, DayEntry, MoneyEntry, Wala } from "./types";

/** Caps mirror validateState, so operator edits can never write
 * a state the next load would reject as corrupt. */
export const OPERATOR_CAPS = {
  houses: 100,
  entries: 50_000,
  money: 20_000,
  rateHistory: 240,
  sentMonths: 240,
  qtyMilli: 10_000_000,
  ratePaisa: 100_000_000,
  name: 80,
  address: 120
} as const;

/**
 * Operator workspace: one wala record per house on the route.
 * Same money engine as the household side, so kul/diye/baqi can
 * never drift between the two. Records carry stable ids and the
 * state carries updatedAt. Operator hisaab never syncs; cloud sync
 * covers the household hisaab only (docs/SYNC.md).
 */
export function buildOperatorSeed(today: string): AppState {
  const prevMonth = addMonths(monthOf(today), -1);
  const start = monthStart(prevMonth);
  const yday = yesterdayOf(today);
  const mk = (
    id: string,
    name: string,
    address: string,
    preset: Wala["preset"],
    rateType: Wala["rateType"],
    unitLabel: string,
    schedule: number[],
    sortOrder: number,
    rateRs: number,
    qtyMilli: number,
    stepMilli: number
  ): Wala => ({
    id,
    preset,
    name,
    address,
    rateType,
    unitLabel,
    rateHistory: [{ from: start, ratePaisa: rateRs * 100 }],
    defaultQtyMilli: qtyMilli,
    qtyStepMilli: stepMilli,
    schedule,
    scheduleHistory: [],
    startDate: start,
    sentMonths: [],
    sortOrder
  });
  const daily = [0, 1, 2, 3, 4, 5, 6];
  const walay: Wala[] = [
    mk("op-ghar-1", "Ghar 1, Ahmed sahab", "Gali 2, makaan 14", "doodh", "perUnit", "litre", daily, 1, 220, 2000, 500),
    mk("op-ghar-2", "Ghar 2, Fatima baji", "Gali 2, makaan 16", "doodh", "perUnit", "litre", daily, 2, 220, 1000, 500),
    mk("op-ghar-3", "Ghar 3, Iqbal sahab", "Gali 3, makaan 5", "doodh", "perUnit", "litre", daily, 3, 220, 3000, 500),
    mk("op-ghar-4", "Ghar 4, Maryam baji", "Gali 3, makaan 9", "paani", "perUnit", "can", [1, 3, 5], 4, 350, 1000, 1000),
    mk("op-ghar-5", "Ghar 5, Usman sahab", "Gali 4, makaan 2", "doodh", "perUnit", "litre", daily, 5, 220, 1500, 500),
    mk("op-ghar-6", "Ghar 6, Cable ghar", "Gali 4, makaan 7", "cable", "fixed", "mahina", [], 6, 1500, 1000, 1000)
  ];
  const entries: DayEntry[] = [];
  walay.forEach((w, wi) => {
    if (w.rateType !== "perUnit") return;
    eachDate(start, yday).forEach((date, di) => {
      if (!isScheduled(w, date)) return;
      // Deterministic demo pattern: an occasional nagha, no khali.
      if ((di + wi * 3) % 11 === 5) entries.push({ walaId: w.id, date, status: "nagha" });
      else
        entries.push({
          walaId: w.id,
          date,
          status: "aaya",
          qtyMilli: w.defaultQtyMilli,
          ratePaisa: rateAt(w, date)
        });
    });
  });
  // Cap the day at the month's real length: prevMonth may be a
  // 28-day February, and a 2027-02-29 money date would make the
  // whole seed fail validation on every load.
  const prevDay = (day: number) => `${prevMonth}-${pad(Math.min(day, daysInMonth(prevMonth)))}`;
  const money: MoneyEntry[] = [
    {
      id: "op-pay-1",
      walaId: "op-ghar-1",
      date: prevDay(28),
      appliesToMonth: prevMonth,
      kind: "payment" as const,
      amountPaisa: 1200000
    },
    {
      id: "op-pay-2",
      walaId: "op-ghar-2",
      date: prevDay(28),
      appliesToMonth: prevMonth,
      kind: "payment" as const,
      amountPaisa: 500000
    },
    {
      id: "op-pay-3",
      walaId: "op-ghar-3",
      date: prevDay(29),
      appliesToMonth: prevMonth,
      kind: "payment" as const,
      amountPaisa: 1500000
    },
    {
      id: "op-pay-4",
      walaId: "op-ghar-6",
      date: prevDay(10),
      appliesToMonth: prevMonth,
      kind: "payment" as const,
      amountPaisa: 150000
    },
    {
      id: "op-adv-1",
      walaId: "op-ghar-5",
      date: `${monthOf(today)}-01`,
      appliesToMonth: monthOf(today),
      kind: "advance" as const,
      amountPaisa: 300000
    }
  ].filter((m) => m.date <= yday);
  const now = new Date().toISOString();
  return {
    version: 1,
    lang: "roman",
    demoMode: true,
    seedStamp: today,
    hideAmounts: false,
    onboarded: true,
    walay,
    entries,
    money,
    createdAt: now,
    updatedAt: now
  };
}

export const routeHouses = (state: AppState): Wala[] => state.walay.filter((w) => !w.archivedAt).sort((a, b) => a.sortOrder - b.sortOrder);

/**
 * Move within the visible route only. Swapping sortOrder values
 * with an archived house (or an equal sortOrder from an import)
 * looked like a dead button, so the route is renumbered 1..n in
 * its new order; archived houses keep their own sortOrder.
 */
export function moveHouse(state: AppState, id: string, dir: -1 | 1): AppState {
  const houses = routeHouses(state);
  const idx = houses.findIndex((w) => w.id === id);
  const swap = idx + dir;
  if (idx < 0 || swap < 0 || swap >= houses.length) return state;
  const reordered = [...houses];
  [reordered[idx], reordered[swap]] = [reordered[swap]!, reordered[idx]!];
  const order = new Map(reordered.map((w, i) => [w.id, i + 1]));
  return { ...state, walay: state.walay.map((w) => (order.has(w.id) ? { ...w, sortOrder: order.get(w.id)! } : w)) };
}

/** Remove one money record (payment/advance/deduction/bonus). */
export function deleteMoney(state: AppState, moneyId: string): AppState {
  return state.money.some((m) => m.id === moneyId) ? { ...state, money: state.money.filter((m) => m.id !== moneyId) } : state;
}

export interface HouseEdit {
  name: string;
  address?: string;
  whatsapp?: string;
  defaultQtyMilli: number;
  openingBaqiPaisa?: number;
}

/** Minimal house edit; null when a field breaks a validator cap. */
export function editHouse(state: AppState, id: string, edit: HouseEdit): AppState | null {
  const name = edit.name.trim().slice(0, OPERATOR_CAPS.name);
  if (!name || !Number.isSafeInteger(edit.defaultQtyMilli) || edit.defaultQtyMilli <= 0 || edit.defaultQtyMilli > OPERATOR_CAPS.qtyMilli)
    return null;
  if (
    edit.openingBaqiPaisa !== undefined &&
    (!Number.isSafeInteger(edit.openingBaqiPaisa) || Math.abs(edit.openingBaqiPaisa) > OPERATOR_CAPS.ratePaisa)
  )
    return null;
  if (!state.walay.some((w) => w.id === id)) return null;
  // WhatsApp must normalize to a Pakistan mobile or the next load
  // rejects the whole house in salvage; the UI checks too, but the
  // caps promise above is this module's to keep.
  const whatsapp = edit.whatsapp?.trim() ? normalizeWhatsapp(edit.whatsapp) : undefined;
  if (edit.whatsapp?.trim() && !whatsapp) return null;
  return {
    ...state,
    walay: state.walay.map((w) => {
      if (w.id !== id) return w;
      const { address: _a, whatsapp: _w, openingBaqiPaisa: _o, ...rest } = w;
      return {
        ...rest,
        name,
        defaultQtyMilli: edit.defaultQtyMilli,
        ...(edit.openingBaqiPaisa ? { openingBaqiPaisa: edit.openingBaqiPaisa } : {}),
        ...(edit.address?.trim() ? { address: edit.address.trim().slice(0, OPERATOR_CAPS.address) } : {}),
        ...(whatsapp ? { whatsapp } : {})
      };
    })
  };
}

/**
 * Rate change from a date (today or earlier, not before the house
 * started). A same-day point is replaced, history stays sorted and
 * capped, and aaya entries in the rate's window get the new
 * snapshot rate, matching the household rate form. Null = refused.
 */
export function changeHouseRate(state: AppState, id: string, ratePaisa: number, from: string, today: string): AppState | null {
  const wala = state.walay.find((w) => w.id === id);
  if (!wala || !Number.isSafeInteger(ratePaisa) || ratePaisa < 0 || ratePaisa > OPERATOR_CAPS.ratePaisa) return null;
  if (!isRealDate(from) || !isRealDate(today) || from > today || from < wala.startDate) return null;
  const rest = wala.rateHistory.filter((r) => r.from !== from);
  if (rest.length >= OPERATOR_CAPS.rateHistory) return null;
  const nextFrom = wala.rateHistory.find((r) => r.from > from)?.from;
  return {
    ...state,
    walay: state.walay.map((w) =>
      w.id === id ? { ...w, rateHistory: [...rest, { from, ratePaisa }].sort((a, b) => a.from.localeCompare(b.from)) } : w
    ),
    entries: state.entries.map((e) =>
      e.walaId === id && e.status === "aaya" && e.date >= from && (!nextFrom || e.date < nextFrom) ? { ...e, ratePaisa } : e
    )
  };
}

/** Mark a month sent, deduped and capped like the household side.
 *  A malformed month key would make the next load drop the house. */
export function markSent(state: AppState, id: string, month: string): AppState {
  if (!isMonthKey(month)) return state;
  return {
    ...state,
    walay: state.walay.map((w) =>
      w.id === id && !w.sentMonths.includes(month)
        ? { ...w, sentMonths: [...w.sentMonths, month].sort().slice(-OPERATOR_CAPS.sentMonths) }
        : w
    )
  };
}

/** Why this month's bill must not be shared yet, or null. */
export function operatorShareBlock(wala: Wala, month: string, today: string, startDay = 1): "future" | "beforeStart" | null {
  if (month > periodOf(today, startDay)) return "future";
  if (month < periodOf(wala.startDate, startDay)) return "beforeStart";
  return null;
}

export interface OperatorTotals {
  houses: number;
  archivedHouses: number;
  /** Archived baqi, kept out of the route totals below and shown
   * separately so archiving never silently drops money owed. */
  archivedBaqiPaisa: number;
  archivedPositiveBaqiPaisa: number;
  kulPaisa: number;
  diyePaisa: number;
  katautiPaisa: number;
  baqiPaisa: number;
  positiveBaqiPaisa: number;
  khaliDays: number;
  bills: Map<string, Bill>;
}

export function operatorTotals(state: AppState, month: string, today: string): OperatorTotals {
  const bills = computeBills(state, month, today);
  const t: OperatorTotals = {
    houses: routeHouses(state).length,
    archivedHouses: state.walay.filter((w) => w.archivedAt).length,
    archivedBaqiPaisa: 0,
    archivedPositiveBaqiPaisa: 0,
    kulPaisa: 0,
    diyePaisa: 0,
    katautiPaisa: 0,
    baqiPaisa: 0,
    positiveBaqiPaisa: 0,
    khaliDays: 0,
    bills
  };
  const archivedIds = new Set(state.walay.filter((w) => w.archivedAt).map((w) => w.id));
  for (const bill of bills.values()) {
    if (archivedIds.has(bill.walaId)) {
      t.archivedBaqiPaisa += bill.baqiPaisa;
      if (bill.baqiPaisa > 0) t.archivedPositiveBaqiPaisa += bill.baqiPaisa;
      continue;
    }
    t.kulPaisa += bill.kulPaisa;
    t.diyePaisa += bill.diyePaisa;
    t.katautiPaisa += bill.katautiPaisa;
    t.baqiPaisa += bill.baqiPaisa;
    if (bill.baqiPaisa > 0) t.positiveBaqiPaisa += bill.baqiPaisa;
    t.khaliDays += bill.khaliDays;
  }
  return t;
}

/** Confirm every scheduled, unrecorded house on the route for a date. */
export function confirmRoute(state: AppState, date: string): AppState {
  if (!isRealDate(date)) return state;
  const have = new Set(state.entries.filter((e) => e.date === date).map((e) => e.walaId));
  const add: DayEntry[] = routeHouses(state)
    .filter((w) => w.rateType === "perUnit" && isScheduled(w, date) && !have.has(w.id) && date >= w.startDate)
    .map((w) => ({
      walaId: w.id,
      date,
      status: "aaya" as const,
      qtyMilli: w.defaultQtyMilli,
      ratePaisa: rateAt(w, date)
    }));
  const room = Math.max(0, OPERATOR_CAPS.entries - state.entries.length);
  return add.length && room > 0 ? { ...state, entries: [...state.entries, ...add.slice(0, room)] } : state;
}

/** Quantity to carry on a route date, summed by unit. Confirmed
 * aaya qty where marked, routine qty otherwise; nagha and paused
 * houses carry nothing. An andaza for loading, never a charge. */
export function routeLoad(state: AppState, date: string): { unitLabel: string; qtyMilli: number }[] {
  const byUnit = new Map<string, number>();
  for (const w of routeHouses(state)) {
    if (w.rateType !== "perUnit" || date < w.startDate) continue;
    const e = state.entries.find((x) => x.walaId === w.id && x.date === date);
    if (e?.status === "nagha") continue;
    // A confirmed aaya loads even off-schedule or inside a pause
    // (the bill charges it too); only unrecorded houses need the
    // routine/paused check for the andaza.
    if (!e && !isScheduled(w, date)) continue;
    const qty = e?.qtyMilli ?? w.defaultQtyMilli;
    byUnit.set(w.unitLabel, (byUnit.get(w.unitLabel) ?? 0) + qty);
  }
  return [...byUnit.entries()].map(([unitLabel, qtyMilli]) => ({ unitLabel, qtyMilli }));
}

/** Cash actually received on a date (payment + advance by cash
 * date), as opposed to month-allocated diye. */
export function cashCollectedOn(state: AppState, date: string): number {
  return state.money
    .filter((m) => m.date === date && (m.kind === "payment" || m.kind === "advance"))
    .reduce((s, m) => s + m.amountPaisa, 0);
}

const csvCell = (v: string | number): string => {
  const s = String(v);
  // Numbers stay numbers (negative baqi must SUM in a spreadsheet);
  // only text cells get formula-injection neutralising.
  if (typeof v === "number" || /^-?\d+\.\d{2}$/.test(s)) return s;
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

/** Month register CSV, rupees with paisa decimals. Shared by the
 *  operator route and the household Mahina screen; totals come
 *  from computeBills, never a second calculation. */
export function monthCsv(state: AppState, month: string, today: string, walay: Wala[]): string {
  const bills = computeBills(state, month, today);
  const rs = (p: number) => (p / 100).toFixed(2);
  const rows = walay.map((w) => {
    const b = bills.get(w.id)!;
    return [
      w.name,
      w.address ?? "",
      w.archivedAt ? "archived" : "active",
      rs(b.kulPaisa),
      rs(b.bonusPaisa),
      rs(b.diyePaisa),
      rs(b.katautiPaisa),
      rs(b.pichlaBaqiPaisa),
      rs(b.baqiPaisa),
      b.aayaDays,
      b.naghaDays,
      b.khaliDays,
      b.pausedDays
    ]
      .map(csvCell)
      .join(",");
  });
  return ["name,address,status,kul,bonus,diye,katauti,pichla_baqi,baqi,aaya,nagha,khali,pause", ...rows].join("\n") + "\n";
}

export function operatorCsv(state: AppState, month: string, today: string): string {
  // Archived houses with baqi/activity still reconcile in the CSV.
  const bills = computeBills(state, month, today);
  const walay = state.walay.filter((w) => {
    if (!w.archivedAt) return true;
    const b = bills.get(w.id);
    return !!b && (b.baqiPaisa !== 0 || b.kulPaisa !== 0 || b.diyePaisa !== 0);
  });
  return monthCsv(state, month, today, walay);
}
