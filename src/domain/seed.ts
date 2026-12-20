import { addDays, addMonths, eachDate, monthEnd, monthOf, monthStart, weekday, yesterdayOf } from "./dates";
import { isScheduled } from "./bill";
import type { AppState, DayEntry, MoneyEntry, Wala } from "./types";

let seq = 0;
export const uid = (p: string) => `${p}-${Date.now().toString(36)}-${(seq += 1).toString(36)}-${crypto.randomUUID().slice(0, 8)}`;

export function emptyState(lang: AppState["lang"] = "roman", hideAmounts = false): AppState {
  const now = new Date().toISOString();
  return {
    version: 1,
    lang,
    demoMode: false,
    hideAmounts,
    onboarded: false,
    walay: [],
    entries: [],
    money: [],
    createdAt: now,
    updatedAt: now
  };
}

export function buildSeed(today: string): AppState {
  const prevMonth = addMonths(monthOf(today), -1);
  const start = monthStart(prevMonth);
  const yday = yesterdayOf(today);
  const mk = (
    partial: Partial<Wala> & Pick<Wala, "id" | "preset" | "name" | "rateType" | "unitLabel" | "schedule" | "sortOrder">,
    rateRs: number,
    qtyMilli: number,
    stepMilli: number
  ): Wala => ({
    rateHistory: [{ from: start, ratePaisa: rateRs * 100 }],
    defaultQtyMilli: qtyMilli,
    qtyStepMilli: stepMilli,
    scheduleHistory: [],
    startDate: start,
    sentMonths: [],
    ...partial
  });
  const walay: Wala[] = [
    mk(
      {
        id: "demo-doodh",
        preset: "doodh",
        name: "Doodh wala",
        rateType: "perUnit",
        unitLabel: "litre",
        schedule: [0, 1, 2, 3, 4, 5, 6],
        sortOrder: 1
      },
      220,
      2000,
      500
    ),
    mk(
      {
        id: "demo-akhbar",
        preset: "akhbar",
        name: "Akhbar wala",
        rateType: "perUnit",
        unitLabel: "akhbar",
        schedule: [0, 1, 2, 3, 4, 5, 6],
        sortOrder: 2
      },
      60,
      1000,
      1000
    ),
    mk(
      {
        id: "demo-roti",
        preset: "roti",
        name: "Roti wala",
        rateType: "perUnit",
        unitLabel: "roti",
        schedule: [0, 1, 2, 3, 4, 5, 6],
        sortOrder: 3
      },
      25,
      8000,
      1000
    ),
    mk(
      { id: "demo-paani", preset: "paani", name: "Paani wala", rateType: "perUnit", unitLabel: "can", schedule: [1, 3, 5], sortOrder: 4 },
      350,
      1000,
      1000
    ),
    mk(
      { id: "demo-cable", preset: "cable", name: "Cable wala", rateType: "fixed", unitLabel: "mahina", schedule: [], sortOrder: 5 },
      1500,
      1000,
      1000
    ),
    mk(
      {
        id: "demo-van",
        preset: "van",
        name: "School van",
        rateType: "fixed",
        unitLabel: "mahina",
        schedule: [1, 2, 3, 4, 5],
        sortOrder: 6
      },
      8000,
      1000,
      1000
    ),
    mk(
      {
        id: "demo-kaam",
        preset: "kaam",
        name: "Kaam wali",
        rateType: "fixed",
        unitLabel: "mahina",
        schedule: [1, 2, 3, 4, 5, 6],
        sortOrder: 7
      },
      25000,
      1000,
      1000
    )
  ];
  const entries: DayEntry[] = [];
  const curMonth = monthOf(today);
  // deliberate blanks in current month: doodh x2, roti x1 (latest possible days)
  const seedDays = eachDate(start, yday);
  const doodhBlanks = new Set(seedDays.slice(-3, -1));
  const rotiBlank = seedDays[seedDays.length - 2];
  for (const wala of walay) {
    if (wala.preset === "cable") continue;
    for (const date of eachDate(start, yday)) {
      if (!isScheduled(wala, date)) continue;
      if (wala.id === "demo-doodh" && doodhBlanks.has(date)) continue;
      if (wala.id === "demo-roti" && date === rotiBlank) continue;
      const dayNum = Number(date.slice(8, 10));
      const isNagha =
        (wala.id === "demo-doodh" && dayNum === 9) ||
        (wala.id === "demo-roti" && dayNum === 14) ||
        (wala.id === "demo-kaam" && dayNum === 21 && weekday(date) !== 0);
      if (isNagha) entries.push({ walaId: wala.id, date, status: "nagha" });
      else
        entries.push({
          walaId: wala.id,
          date,
          status: "aaya",
          qtyMilli: wala.defaultQtyMilli,
          ratePaisa: wala.rateHistory[0]?.ratePaisa ?? 0
        });
    }
  }
  const money: MoneyEntry[] = [];
  const addMoney = (walaId: string, date: string, applies: string, kind: MoneyEntry["kind"], rs: number, note?: string) => {
    if (date <= yday)
      money.push({ id: uid("m"), walaId, date, appliesToMonth: applies, kind, amountPaisa: rs * 100, ...(note ? { note } : {}) });
  };
  addMoney("demo-doodh", `${prevMonth}-05`, prevMonth, "advance", 5000, "Advance");
  addMoney("demo-kaam", monthEnd(prevMonth), prevMonth, "payment", 25000);
  addMoney("demo-van", `${prevMonth}-03`, prevMonth, "payment", 8000);
  addMoney("demo-cable", `${prevMonth}-10`, prevMonth, "payment", 1500);
  addMoney("demo-doodh", `${curMonth}-04`, curMonth, "advance", 4000, "Advance");
  addMoney("demo-akhbar", `${curMonth}-06`, curMonth, "payment", 1000);
  addMoney("demo-paani", `${curMonth}-08`, curMonth, "payment", 2000);
  addMoney("demo-kaam", `${curMonth}-10`, curMonth, "bonus", 1000, "Eidi");
  addMoney("demo-van", `${curMonth}-12`, curMonth, "deduction", 500, "Kam diye");
  void addDays;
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

/**
 * Demo aging guard: a seeded demo opened days later shows a dead
 * month (every day khali, baqi frozen). Reseed only when the demo
 * is fingerprint-pristine against a fresh seed for its seedStamp
 * (language/hide-amounts toggles do not count as edits), so a demo
 * the user has actually played with is never destroyed. Edited but
 * stale demos keep their data and get a stale banner instead.
 */
function seedFingerprint(state: AppState): string {
  return JSON.stringify({
    walay: state.walay,
    entries: [...state.entries].sort((a, b) => `${a.walaId}|${a.date}`.localeCompare(`${b.walaId}|${b.date}`)),
    money: state.money.map(({ id: _id, ...m }) => m).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
  });
}
export function isStaleDemo(state: AppState, today: string): boolean {
  if (!state.demoMode || !state.seedStamp || state.seedStamp >= today) return false;
  const ageDays = (Date.parse(today) - Date.parse(state.seedStamp)) / 86_400_000;
  return monthOf(state.seedStamp) !== monthOf(today) || ageDays >= 3;
}
export function reseedIfStaleDemo(state: AppState, today: string, build: (today: string) => AppState = buildSeed): AppState {
  if (!isStaleDemo(state, today) || !state.seedStamp) return state;
  if (seedFingerprint(state) !== seedFingerprint(build(state.seedStamp))) return state;
  return {
    ...build(today),
    lang: state.lang,
    hideAmounts: state.hideAmounts,
    ...(state.householdName ? { householdName: state.householdName } : {}),
    ...(state.billingStartDay ? { billingStartDay: state.billingStartDay } : {})
  };
}
