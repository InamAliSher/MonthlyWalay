export type Lang = "roman" | "ur" | "en";
export type Preset = "doodh" | "paani" | "akhbar" | "kaam" | "roti" | "cable" | "van" | "other";
export type RateType = "perUnit" | "fixed";
export type MoneyKind = "advance" | "payment" | "bonus" | "deduction";
/** How cash changed hands. Display/receipt only; never changes totals. */
export type PaymentMethod = "cash" | "jazzcash" | "easypaisa" | "bank" | "raast" | "other";

interface RatePoint {
  from: string; // YYYY-MM-DD
  ratePaisa: number;
}
interface SchedulePoint {
  from: string;
  days: number[]; // 0=Sunday .. 6=Saturday
}
export interface PauseInterval {
  from: string; // YYYY-MM-DD, first paused day
  to?: string; // YYYY-MM-DD, last paused day; absent = still paused
}

export interface Wala {
  id: string;
  preset: Preset;
  name: string;
  rateType: RateType;
  unitLabel: string;
  rateHistory: RatePoint[];
  defaultQtyMilli: number;
  qtyStepMilli: number;
  schedule: number[];
  scheduleHistory: SchedulePoint[];
  startDate: string;
  archivedAt?: string;
  pauses?: PauseInterval[];
  sentMonths: string[];
  closedMonths?: string[];
  sortOrder: number;
  whatsapp?: string;
  address?: string; // operator route house address
  // Balance already owed when this hisaab starts (paper-copy
  // arrears). Positive = wala ko dena hai, negative = advance diya
  // hua. Counted once, as pichla baqi from the start period.
  openingBaqiPaisa?: number;
  /** Empty paani bottles currently at the house. A count only,
   *  never rupees: no deposit is charged from this number. */
  bottlesAtHome?: number;
}
export interface DayEntry {
  walaId: string;
  date: string; // YYYY-MM-DD
  status: "aaya" | "nagha";
  qtyMilli?: number;
  ratePaisa?: number;
  note?: string;
}
export interface MoneyEntry {
  id: string;
  walaId: string;
  date: string; // cash date
  appliesToMonth: string; // YYYY-MM
  kind: MoneyKind;
  amountPaisa: number;
  method?: PaymentMethod;
  note?: string;
}
export interface AppState {
  version: 1;
  lang: Lang;
  demoMode: boolean;
  seedStamp?: string;
  hideAmounts: boolean;
  billingStartDay?: number; // 1-28, absent = calendar month
  householdName?: string;
  onboarded: boolean;
  walay: Wala[];
  entries: DayEntry[];
  money: MoneyEntry[];
  createdAt: string;
  updatedAt: string;
}
export const PRESETS: { id: Preset; rateType: RateType; unitLabel: string; schedule: number[]; qtyMilli: number; stepMilli: number }[] = [
  { id: "doodh", rateType: "perUnit", unitLabel: "litre", schedule: [0, 1, 2, 3, 4, 5, 6], qtyMilli: 2000, stepMilli: 500 },
  { id: "paani", rateType: "perUnit", unitLabel: "can", schedule: [1, 3, 5], qtyMilli: 1000, stepMilli: 1000 },
  { id: "akhbar", rateType: "perUnit", unitLabel: "akhbar", schedule: [0, 1, 2, 3, 4, 5, 6], qtyMilli: 1000, stepMilli: 1000 },
  { id: "kaam", rateType: "fixed", unitLabel: "mahina", schedule: [1, 2, 3, 4, 5, 6], qtyMilli: 1000, stepMilli: 1000 },
  { id: "roti", rateType: "perUnit", unitLabel: "roti", schedule: [0, 1, 2, 3, 4, 5, 6], qtyMilli: 8000, stepMilli: 1000 },
  { id: "cable", rateType: "fixed", unitLabel: "mahina", schedule: [], qtyMilli: 1000, stepMilli: 1000 },
  { id: "van", rateType: "fixed", unitLabel: "mahina", schedule: [1, 2, 3, 4, 5], qtyMilli: 1000, stepMilli: 1000 },
  { id: "other", rateType: "perUnit", unitLabel: "daffa", schedule: [0, 1, 2, 3, 4, 5, 6], qtyMilli: 1000, stepMilli: 1000 }
];
