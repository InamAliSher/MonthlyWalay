import { computeBills, isScheduled, rateAt, type Bill } from "./bill";
import { addMonths, eachDate, monthOf, monthStart, yesterdayOf } from "./dates";
import type { AppState, DayEntry, MoneyEntry, Wala } from "./types";

/**
 * Operator workspace: one wala record per house on the route.
 * Same money engine as the household side, so kul/diye/baqi can
 * never drift between the two. Records carry stable ids and the
 * state carries updatedAt, which is what the optional sync log
 * (branch sync-optional) keys on; sync itself is not live.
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
  const money: MoneyEntry[] = [
    {
      id: "op-pay-1",
      walaId: "op-ghar-1",
      date: `${prevMonth}-28`,
      appliesToMonth: prevMonth,
      kind: "payment" as const,
      amountPaisa: 1200000
    },
    {
      id: "op-pay-2",
      walaId: "op-ghar-2",
      date: `${prevMonth}-28`,
      appliesToMonth: prevMonth,
      kind: "payment" as const,
      amountPaisa: 500000
    },
    {
      id: "op-pay-3",
      walaId: "op-ghar-3",
      date: `${prevMonth}-29`,
      appliesToMonth: prevMonth,
      kind: "payment" as const,
      amountPaisa: 1500000
    },
    {
      id: "op-pay-4",
      walaId: "op-ghar-6",
      date: `${prevMonth}-10`,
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

export function moveHouse(state: AppState, id: string, dir: -1 | 1): AppState {
  const houses = [...state.walay].sort((a, b) => a.sortOrder - b.sortOrder);
  const idx = houses.findIndex((w) => w.id === id);
  const swap = idx + dir;
  if (idx < 0 || swap < 0 || swap >= houses.length) return state;
  const a = houses[idx]!;
  const b = houses[swap]!;
  return {
    ...state,
    walay: state.walay.map((w) => (w.id === a.id ? { ...w, sortOrder: b.sortOrder } : w.id === b.id ? { ...w, sortOrder: a.sortOrder } : w))
  };
}

export interface OperatorTotals {
  houses: number;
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
    kulPaisa: 0,
    diyePaisa: 0,
    katautiPaisa: 0,
    baqiPaisa: 0,
    positiveBaqiPaisa: 0,
    khaliDays: 0,
    bills
  };
  for (const bill of bills.values()) {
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
  return add.length ? { ...state, entries: [...state.entries, ...add] } : state;
}
