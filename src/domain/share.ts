import { dateLabel, periodLabel, periodOf } from "./dates";
import { formatQty, formatRs } from "./money";
import type { Bill } from "./bill";
import type { Lang, MoneyEntry, PaymentMethod, Wala } from "./types";
import { PRESET_NAMES, t, unitLabelDisplay } from "../i18n";

export const cleanName = (s: string) =>
  Array.from(s)
    .filter((ch) => {
      const cp = ch.codePointAt(0) ?? 0;
      if (cp === 0x200c || cp === 0x200d || ch === "\n" || ch === "\r" || ch === "\t") return true;
      return (
        cp > 0x1f &&
        cp !== 0x7f &&
        !(cp >= 0x202a && cp <= 0x202e) &&
        !(cp >= 0x2066 && cp <= 0x206f) &&
        !(cp >= 0xd800 && cp <= 0xdfff) &&
        ![0x200b, 0x200e, 0x200f, 0x061c, 0x2060, 0xfeff, 0x00ad, 0x180e, 0x034f].includes(cp) &&
        !"*_~`<>".includes(ch)
      );
    })
    .join("")
    .replace(/\b(?:https?|ftp):\/\//gi, "")
    .replace(/\bwww\./gi, "www ")
    .replace(/@/g, "")
    .replace(/\./g, ". ")
    .replace(/\s+/g, " ")
    .trim();

/**
 * Label for a negative baqi. "Zyada diye" means cash was overpaid,
 * so it is only honest when cash diye alone overpaid what was owed
 * (pichla + kul), or the credit was carried in as pichla. A credit
 * that exists only because of katauti adjusts next month instead,
 * even if some cash was also paid. The old katauti>=diye heuristic
 * mislabelled both directions.
 */
export function negativeBaqiLabelKey(
  bill: Pick<Bill, "diyePaisa" | "katautiPaisa" | "pichlaBaqiPaisa" | "kulPaisa">
): "adjustNext" | "zyadaDiye" {
  // Without katauti there would be no credit: katauti created it.
  return bill.katautiPaisa > 0 && bill.pichlaBaqiPaisa + bill.kulPaisa - bill.diyePaisa >= 0 ? "adjustNext" : "zyadaDiye";
}

export const METHOD_KEYS: Record<
  PaymentMethod,
  "methodCash" | "methodJazzcash" | "methodEasypaisa" | "methodBank" | "methodRaast" | "methodOther"
> = {
  cash: "methodCash",
  jazzcash: "methodJazzcash",
  easypaisa: "methodEasypaisa",
  bank: "methodBank",
  raast: "methodRaast",
  other: "methodOther"
};
export const methodLabel = (lang: Lang, method?: PaymentMethod): string => (method ? t(lang, METHOD_KEYS[method]) : "");

/** One payment as a receipt line: date, kind, amount, method, note.
 *  Display only; the amount is the record's own, never recomputed. */
export function moneyLine(m: MoneyEntry, lang: Lang, hide = false): string {
  const kind = t(lang, m.kind === "advance" ? "advance" : m.kind === "payment" ? "adaigi" : m.kind === "bonus" ? "bonus" : "kamDiye");
  const bits = [dateLabel(m.date, lang), kind, formatRs(m.amountPaisa, hide)];
  if (m.method) bits.push(methodLabel(lang, m.method));
  // Hidden amounts must hide the note too: free text like
  // "5000 cash diya" leaks exactly what hideAmounts protects.
  if (!hide && m.note && cleanName(m.note)) bits.push(cleanName(m.note));
  return bits.join(" · ");
}

export function receiptText(wala: Wala, m: MoneyEntry, lang: Lang, hide = false, billingStartDay = 1): string {
  const defaultNames = Object.values(PRESET_NAMES).map((x) => x[wala.preset]);
  const shownName = defaultNames.includes(wala.name) ? PRESET_NAMES[lang][wala.preset] : cleanName(wala.name);
  return [
    `${t(lang, "assalam")}, ${shownName || PRESET_NAMES[lang][wala.preset]}`,
    `${t(lang, "receiptTitle")}: ${moneyLine(m, lang, hide)}`,
    `${t(lang, "period")}: ${periodLabel(m.appliesToMonth, billingStartDay, lang)}`,
    t(lang, "shukriya"),
    "Monthly Walay"
  ].join("\n");
}

export function billText(wala: Wala, bill: Bill, lang: Lang, hide = false, today?: string, money: MoneyEntry[] = []): string {
  const lines: string[] = [];
  const defaultNames = Object.values(PRESET_NAMES).map((m) => m[wala.preset]);
  const shownName = defaultNames.includes(wala.name) ? PRESET_NAMES[lang][wala.preset] : cleanName(wala.name);
  lines.push(`${t(lang, "billNo")}: MW-${bill.month.replace("-", "")}-${wala.id.slice(0, 6).toUpperCase()}${today ? ` · ${dateLabel(today, lang)}` : ""}`);
  lines.push(
    `${t(lang, "assalam")}, ${shownName || PRESET_NAMES[lang][wala.preset]}: ${periodLabel(bill.month, bill.billingStartDay, lang)} ${t(lang, "hisaabLine")}`
  );
  if (wala.rateType === "fixed") {
    lines.push(`${t(lang, "fixedMonth")}: ${formatRs(bill.fixedPaisa, hide)}`);
    if (bill.fixedPausedDays > 0)
      lines.push(
        `${t(lang, "paused")}: ${bill.fixedPausedDays} ${t(lang, bill.fixedPausedDays === 1 ? "dayOne" : "days")} · ${formatRs(bill.fixedFullPaisa, hide)} → ${formatRs(bill.fixedPaisa, hide)}`
      );
  } else {
    for (const seg of bill.segments) {
      lines.push(
        // No false multiplication: per-day rounding means total qty x
        // rate can differ by paisa from the summed daily amounts.
        `${formatQty(seg.qtyMilli)} ${cleanName(unitLabelDisplay(wala.unitLabel, lang)) || "daffa"} (${seg.days} ${t(lang, seg.days === 1 ? "dayOne" : "days")}${bill.segments.length > 1 ? `, ${dateLabel(seg.fromDate, lang)}${seg.toDate !== seg.fromDate ? `–${dateLabel(seg.toDate, lang)}` : ""}` : ""}, ${formatRs(seg.ratePaisa, hide)}): ${formatRs(seg.amountPaisa, hide)}`
      );
    }
  }
  if (bill.aayaDays + bill.naghaDays + bill.khaliDays + bill.pausedDays > 0)
    lines.push(
      `${t(lang, "aaya")} ${bill.aayaDays} · ${t(lang, "nagha")} ${bill.naghaDays} · ${t(lang, "khali")} ${bill.khaliDays}${bill.pausedDays ? ` · ${t(lang, "paused")} ${bill.pausedDays}` : ""}${bill.pendingDays ? ` · ${t(lang, "pendingDay")} ${bill.pendingDays}` : ""} / ${bill.scheduledDays + bill.offScheduleDays} ${t(lang, "scheduled")}`
    );
  if (bill.khaliDays > 0) lines.push(`${bill.khaliDays} ${t(lang, bill.khaliDays === 1 ? "blankWarnOne" : "blankWarn")}`);
  if (bill.bonusPaisa) lines.push(`${t(lang, "bonus")}: +${formatRs(bill.bonusPaisa, hide)}`);
  lines.push(`${t(lang, "kul")}: ${formatRs(bill.kulPaisa, hide)}`);
  if (bill.pichlaBaqiPaisa > 0) lines.push(`${t(lang, "pichlaBaqi")}: ${formatRs(bill.pichlaBaqiPaisa, hide)}`);
  else if (bill.pichlaBaqiPaisa < 0) lines.push(`${t(lang, "zyadaDiye")}: ${formatRs(-bill.pichlaBaqiPaisa, hide)}`);
  if (bill.advancePaisa) lines.push(`${t(lang, "advance")}: ${formatRs(bill.advancePaisa, hide)}`);
  if (bill.paymentPaisa) lines.push(`${t(lang, "adaigi")}: ${formatRs(bill.paymentPaisa, hide)}`);
  if (bill.diyePaisa && bill.advancePaisa && bill.paymentPaisa) lines.push(`${t(lang, "diye")}: ${formatRs(bill.diyePaisa, hide)}`);
  // Payment detail (date/method) so "cash diya tha ya JazzCash"
  // is settled by the bill itself. Only money allocated to this
  // period and already counted in diye/katauti above is listed.
  for (const m of money
    .filter((x) => x.walaId === wala.id && x.appliesToMonth === bill.month && (!today || x.date <= today))
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)))
    lines.push(`  ${moneyLine(m, lang, hide)}`);
  if (bill.katautiPaisa) lines.push(`${t(lang, "katauti")}: ${formatRs(bill.katautiPaisa, hide)}`);
  lines.push(
    bill.baqiPaisa < 0
      ? `*${t(lang, negativeBaqiLabelKey(bill))}: ${formatRs(-bill.baqiPaisa, hide)}*`
      : `*${t(lang, "baqi")}: ${formatRs(bill.baqiPaisa, hide)}*`
  );
  if (bill.baqiPaisa <= 0 && bill.kulPaisa > 0) lines.push(`✓ ${t(lang, "adaHoGaya")}`);
  if (today && bill.month === periodOf(today, bill.billingStartDay)) lines.push(t(lang, "abhiTak"));
  lines.push(t(lang, "checkLine"));
  lines.push(t(lang, "shukriya"));
  lines.push("Monthly Walay");
  return lines.join("\n");
}
export const whatsappUrl = (text: string, phone?: string) =>
  phone ? `https://wa.me/${phone.replace(/\D/g, "")}?text=${encodeURIComponent(text)}` : `https://wa.me/?text=${encodeURIComponent(text)}`;

export function normalizeWhatsapp(input: string): string | null {
  const ascii = input.replace(/[\u0660-\u0669\u06f0-\u06f9]/g, (ch) => String(ch.charCodeAt(0) % 16));
  if (!/^[+0-9\s()-]+$/.test(ascii.trim())) return null;
  let digits = ascii.replace(/\D/g, "");
  if (digits.startsWith("0092")) digits = digits.slice(2);
  else if (digits.startsWith("0")) digits = "92" + digits.slice(1);
  else if (/^3\d{9}$/.test(digits)) digits = "92" + digits;
  if (/^9203\d{9}$/.test(digits)) digits = "92" + digits.slice(3);
  return /^923\d{9}$/.test(digits) ? digits : null;
}
