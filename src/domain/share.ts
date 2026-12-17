import { monthLabel } from "./dates";
import { formatQty, formatRs } from "./money";
import type { Bill } from "./bill";
import type { Lang, Wala } from "./types";
import { t } from "../i18n";

export function billText(wala: Wala, bill: Bill, lang: Lang, hide = false): string {
  const lines: string[] = [];
  lines.push(`${t(lang, "assalam")}, ${wala.name} — ${monthLabel(bill.month, lang)} ${t(lang, "hisaabLine")}`);
  if (wala.rateType === "fixed") {
    lines.push(`${t(lang, "mahina")}: ${formatRs(bill.fixedPaisa, hide)}`);
  } else {
    for (const seg of bill.segments) {
      lines.push(
        `${formatQty(seg.qtyMilli)} ${wala.unitLabel} × ${formatRs(seg.ratePaisa, hide)} = ${formatRs(seg.amountPaisa, hide)} (${seg.days} ${t(lang, "days")})`
      );
    }
  }
  lines.push(
    `${t(lang, "aaya")} ${bill.aayaDays} · ${t(lang, "nagha")} ${bill.naghaDays} · ${t(lang, "khali")} ${bill.khaliDays} / ${bill.scheduledDays + bill.offScheduleDays} ${t(lang, "scheduled")}`
  );
  if (bill.khaliDays > 0) lines.push(`${bill.khaliDays} ${t(lang, "blankWarn")}`);
  if (bill.bonusPaisa) lines.push(`${t(lang, "bonus")}: +${formatRs(bill.bonusPaisa, hide)}`);
  lines.push(`${t(lang, "kul")}: ${formatRs(bill.kulPaisa, hide)}`);
  if (bill.pichlaBaqiPaisa) lines.push(`${t(lang, "pichlaBaqi")}: ${formatRs(bill.pichlaBaqiPaisa, hide)}`);
  if (bill.diyePaisa) lines.push(`${t(lang, "diye")}: ${formatRs(bill.diyePaisa, hide)}`);
  if (bill.katautiPaisa) lines.push(`${t(lang, "katauti")}: ${formatRs(bill.katautiPaisa, hide)}`);
  lines.push(
    bill.baqiPaisa < 0
      ? `${t(lang, "zyadaDiye")}: ${formatRs(-bill.baqiPaisa, hide)}`
      : `${t(lang, "baqi")}: ${formatRs(bill.baqiPaisa, hide)}`
  );
  lines.push(t(lang, "shukriya"));
  lines.push("— Monthly Walay");
  return lines.join("\n");
}
export const whatsappUrl = (text: string, phone?: string) =>
  phone ? `https://wa.me/${phone.replace(/\D/g, "")}?text=${encodeURIComponent(text)}` : `https://wa.me/?text=${encodeURIComponent(text)}`;
