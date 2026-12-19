export function entryAmountPaisa(qtyMilli: number, ratePaisa: number): number {
  // round half up, integer maths
  return Math.floor((qtyMilli * ratePaisa + 500) / 1000);
}
export function formatRs(paisa: number, hide = false): string {
  if (hide) return "Rs ••••";
  const sign = paisa < 0 ? "-" : "";
  const abs = Math.abs(paisa);
  const rupees = Math.floor(abs / 100);
  const p = abs % 100;
  const grouped = rupees.toLocaleString("en-IN");
  return p === 0 ? `${sign}Rs ${grouped}` : `${sign}Rs ${grouped}.${String(p).padStart(2, "0")}`;
}
export function formatQty(qtyMilli: number): string {
  const v = qtyMilli / 1000;
  return Number.isInteger(v) ? String(v) : String(v).replace(/0+$/, "").replace(/\.$/, "");
}
// Urdu/Arabic-Indic digits and separators typed on an Urdu keyboard
// mean the same numbers: ۰۱۲۳ / ٠١٢٣, decimal ٫, thousands ٬.
export function normalizeDigits(input: string): string {
  return input
    .replace(/[\u0660-\u0669\u06f0-\u06f9]/g, (ch) => String(ch.charCodeAt(0) % 16))
    .replace(/\u066b/g, ".")
    .replace(/\u066c/g, ",");
}
function parseRs(input: string, allowZero: boolean, capPaisa = 100_000_000): number | null {
  const clean = normalizeDigits(input).replace(/[, ]/g, "").trim();
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  const [r = "0", p = ""] = clean.split(".");
  const paisa = Number(r) * 100 + Number(p.padEnd(2, "0") || "0");
  if (!Number.isSafeInteger(paisa) || paisa < 0 || paisa > capPaisa) return null;
  if (paisa === 0 && !allowZero) return null;
  return paisa;
}
export function parseRsToPaisa(input: string): number | null {
  return parseRs(input, false);
}
/** Wala-copy claimed kul may honestly be zero (nothing owed). */
export function parseClaimedToPaisa(input: string): number | null {
  return parseRs(input, true, 1_000_000_000);
}
export function parseRateToPaisa(input: string): number | null {
  // Cap matches the import validator (Rs 10 lakh) so a saved rate
  // can never make the next load drop the wala in salvage.
  return parseRs(input, true, 100_000_000);
}

/** Signed amount for opening baqi: "-500" = advance already given. */
export function parseSignedRsToPaisa(input: string): number | null {
  const clean = normalizeDigits(input).trim();
  if (!clean) return 0;
  const neg = clean.startsWith("-");
  const v = parseRs(neg ? clean.slice(1) : clean, true);
  return v === null ? null : neg ? -v : v;
}

export function parseQtyMilli(input: string): number | null {
  const clean = normalizeDigits(input).trim();
  if (!/^\d+(\.\d{1,3})?$/.test(clean)) return null;
  const [whole = "0", frac = ""] = clean.split(".");
  const milli = Number(whole) * 1000 + Number(frac.padEnd(3, "0") || "0");
  if (!Number.isSafeInteger(milli) || milli <= 0 || milli > 10_000_000) return null;
  return milli;
}
