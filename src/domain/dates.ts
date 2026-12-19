export const pad = (n: number) => String(n).padStart(2, "0");
function fmtDate(y: number, m: number, d: number): string {
  return `${y}-${pad(m)}-${pad(d)}`;
}
function parseDate(s: string): { y: number; m: number; d: number } {
  const [y = 1970, m = 1, d = 1] = s.split("-").map(Number);
  return { y, m, d };
}
export function isRealDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const { y, m, d } = parseDate(s);
  if (y < 2000 || y > 2100) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}
export function isMonthKey(s: string): boolean {
  if (!/^\d{4}-\d{2}$/.test(s)) return false;
  const y = Number(s.slice(0, 4));
  const m = Number(s.slice(5, 7));
  return y >= 2000 && y <= 2100 && m >= 1 && m <= 12;
}
export const nowIso = () => new Date().toISOString();
export function daysBetween(from: string, to: string): number {
  const a = parseDate(from);
  const b = parseDate(to);
  return (Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / 86400000;
}
export function todayLocal(now = new Date()): string {
  return fmtDate(now.getFullYear(), now.getMonth() + 1, now.getDate());
}
export function addDays(s: string, n: number): string {
  const { y, m, d } = parseDate(s);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return fmtDate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}
export const yesterdayOf = (today: string) => addDays(today, -1);
export function weekday(s: string): number {
  const { y, m, d } = parseDate(s);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}
export const monthOf = (date: string) => date.slice(0, 7);
export function daysInMonth(month: string): number {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}
export const monthStart = (month: string) => `${month}-01`;
export const monthEnd = (month: string) => `${month}-${pad(daysInMonth(month))}`;
export function addMonths(month: string, n: number): string {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7)) - 1 + n;
  const yy = y + Math.floor(m / 12);
  const mm = ((m % 12) + 12) % 12;
  return `${String(yy).padStart(4, "0")}-${pad(mm + 1)}`;
}
export function eachDate(from: string, to: string): string[] {
  if (from > to) return [];
  const out: string[] = [];
  let cur = from;
  while (cur <= to) {
    out.push(cur);
    cur = addDays(cur, 1);
  }
  return out;
}
const MONTHS_ROMAN = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December"
];
const MONTHS_UR = ["جنوری", "فروری", "مارچ", "اپریل", "مئی", "جون", "جولائی", "اگست", "ستمبر", "اکتوبر", "نومبر", "دسمبر"];
export const billingStartDayOf = (state: { billingStartDay?: number }): number =>
  Number.isSafeInteger(state.billingStartDay) && state.billingStartDay! >= 1 && state.billingStartDay! <= 28 ? state.billingStartDay! : 1;
export const periodStart = (month: string, startDay = 1): string =>
  startDay <= 1 ? monthStart(month) : `${month}-${pad(Math.min(startDay, 28))}`;
export const periodEnd = (month: string, startDay = 1): string =>
  startDay <= 1 ? monthEnd(month) : addDays(periodStart(addMonths(month, 1), startDay), -1);
export const periodOf = (date: string, startDay = 1): string =>
  startDay <= 1 || Number(date.slice(8, 10)) >= startDay ? monthOf(date) : addMonths(monthOf(date), -1);

export function monthLabel(month: string, lang: string): string {
  const m = Number(month.slice(5, 7)) - 1;
  const name = lang === "ur" ? MONTHS_UR[m] : MONTHS_ROMAN[m];
  return `${name} ${month.slice(0, 4)}`;
}
export function dateLabel(date: string, lang: string): string {
  const { d } = parseDate(date);
  return `${d} ${monthLabel(monthOf(date), lang)}`;
}

export const periodLabel = (month: string, startDay: number, lang: string): string =>
  startDay <= 1
    ? monthLabel(month, lang)
    : `${dateLabel(periodStart(month, startDay), lang)} – ${dateLabel(periodEnd(month, startDay), lang)}`;
