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
export function parseRsToPaisa(input: string): number | null {
  const clean = input.replace(/[, ]/g, "").trim();
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  const [r = "0", p = ""] = clean.split(".");
  const paisa = Number(r) * 100 + Number(p.padEnd(2, "0") || "0");
  if (!Number.isSafeInteger(paisa) || paisa <= 0 || paisa > 100_000_000) return null;
  return paisa;
}
export function parseRateToPaisa(input: string): number | null {
  if (/^0(\.0{1,2})?$/.test(input.trim())) return 0;
  return parseRsToPaisa(input);
}

export function parseQtyMilli(input: string): number | null {
  const clean = input.trim();
  if (!/^\d+(\.\d{1,3})?$/.test(clean)) return null;
  const [whole = "0", frac = ""] = clean.split(".");
  const milli = Number(whole) * 1000 + Number(frac.padEnd(3, "0") || "0");
  if (!Number.isSafeInteger(milli) || milli <= 0 || milli > 10_000_000) return null;
  return milli;
}
