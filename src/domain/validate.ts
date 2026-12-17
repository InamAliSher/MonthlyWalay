import { isMonthKey, isRealDate } from "./dates";
import type { AppState } from "./types";

const PRESETS = ["doodh", "paani", "akhbar", "kaam", "roti", "cable", "van", "other"];
const KINDS = ["advance", "payment", "bonus", "deduction"];
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isInt = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v);

export function validateState(raw: unknown): { ok: true; state: AppState } | { ok: false; error: string } {
  if (!isObj(raw)) return { ok: false, error: "File sahi nahi hai." };
  if (raw.version !== 1) return { ok: false, error: "Version match nahi karta." };
  if (!["roman", "ur", "en"].includes(String(raw.lang))) return { ok: false, error: "Language sahi nahi." };
  if (raw.demoMode !== undefined && typeof raw.demoMode !== "boolean") return { ok: false, error: "Data adhoora hai." };
  if (raw.hideAmounts !== undefined && typeof raw.hideAmounts !== "boolean") return { ok: false, error: "Data adhoora hai." };
  if (raw.onboarded !== undefined && typeof raw.onboarded !== "boolean") return { ok: false, error: "Data adhoora hai." };
  if (raw.householdName !== undefined && typeof raw.householdName !== "string") return { ok: false, error: "Data adhoora hai." };
  if (raw.seedStamp !== undefined && (typeof raw.seedStamp !== "string" || !isRealDate(raw.seedStamp)))
    return { ok: false, error: "Data adhoora hai." };
  if (!Array.isArray(raw.walay) || !Array.isArray(raw.entries) || !Array.isArray(raw.money))
    return { ok: false, error: "Data adhoora hai." };
  const ids = new Set<string>();
  for (const w of raw.walay) {
    if (!isObj(w) || typeof w.id !== "string" || !w.id || ids.has(w.id)) return { ok: false, error: "Wala record sahi nahi." };
    ids.add(w.id);
    if (!PRESETS.includes(String(w.preset)) || typeof w.name !== "string" || !w.name.trim())
      return { ok: false, error: "Wala naam/type sahi nahi." };
    if (!["perUnit", "fixed"].includes(String(w.rateType))) return { ok: false, error: "Rate type sahi nahi." };
    if (!Array.isArray(w.rateHistory) || w.rateHistory.length === 0) return { ok: false, error: "Rate history khali hai." };
    let lastFrom = "";
    for (const r of w.rateHistory) {
      if (!isObj(r) || typeof r.from !== "string" || !isRealDate(r.from) || !isInt(r.ratePaisa) || r.ratePaisa < 0)
        return { ok: false, error: "Rate sahi nahi." };
      if (r.from <= lastFrom) return { ok: false, error: "Rate history tartib mein nahi." };
      if (r.ratePaisa > 100_000_000) return { ok: false, error: "Rate sahi nahi." };
      lastFrom = r.from;
    }
    if (
      !isInt(w.defaultQtyMilli) ||
      w.defaultQtyMilli <= 0 ||
      w.defaultQtyMilli > 10_000_000 ||
      !isInt(w.qtyStepMilli) ||
      w.qtyStepMilli <= 0 ||
      w.qtyStepMilli > 10_000_000
    )
      return { ok: false, error: "Miqdar sahi nahi." };
    if (!Array.isArray(w.schedule) || w.schedule.some((d) => !isInt(d) || d < 0 || d > 6) || new Set(w.schedule).size !== w.schedule.length)
      return { ok: false, error: "Schedule sahi nahi." };
    if (w.scheduleHistory !== undefined) {
      if (!Array.isArray(w.scheduleHistory)) return { ok: false, error: "Schedule sahi nahi." };
      let lastSched = "";
      for (const s of w.scheduleHistory) {
        if (!isObj(s) || typeof s.from !== "string" || !isRealDate(s.from) || s.from <= lastSched)
          return { ok: false, error: "Schedule sahi nahi." };
        if (!Array.isArray(s.days) || s.days.some((d) => !isInt(d) || d < 0 || d > 6) || new Set(s.days).size !== s.days.length)
          return { ok: false, error: "Schedule sahi nahi." };
        lastSched = s.from;
      }
    }
    if (w.sentMonths !== undefined && (!Array.isArray(w.sentMonths) || w.sentMonths.some((m) => typeof m !== "string" || !isMonthKey(m))))
      return { ok: false, error: "Data adhoora hai." };
    if (w.unitLabel !== undefined && (typeof w.unitLabel !== "string" || !w.unitLabel.trim()))
      return { ok: false, error: "Wala record sahi nahi." };
    if (w.sortOrder !== undefined && !isInt(w.sortOrder)) return { ok: false, error: "Wala record sahi nahi." };
    if (w.whatsapp !== undefined && typeof w.whatsapp !== "string") return { ok: false, error: "Wala record sahi nahi." };
    if (typeof w.name === "string" && w.name.length > 80) return { ok: false, error: "Wala naam/type sahi nahi." };
    if (typeof w.startDate !== "string" || !isRealDate(w.startDate)) return { ok: false, error: "Start date sahi nahi." };
    if (
      w.archivedAt !== undefined &&
      (typeof w.archivedAt !== "string" || !isRealDate(w.archivedAt) || w.archivedAt < (w.startDate as string))
    )
      return { ok: false, error: "Archive date sahi nahi." };
  }
  const dayKeys = new Set<string>();
  for (const e of raw.entries) {
    if (!isObj(e) || typeof e.walaId !== "string" || !ids.has(e.walaId)) return { ok: false, error: "Entry ka wala nahi mila." };
    if (typeof e.date !== "string" || !isRealDate(e.date)) return { ok: false, error: "Entry date sahi nahi." };
    const key = `${e.walaId}|${e.date}`;
    if (dayKeys.has(key)) return { ok: false, error: "Ek din ki do entries hain." };
    dayKeys.add(key);
    if (!["aaya", "nagha"].includes(String(e.status))) return { ok: false, error: "Entry status sahi nahi." };
    if (e.qtyMilli !== undefined && (!isInt(e.qtyMilli) || e.qtyMilli <= 0 || e.qtyMilli > 10_000_000))
      return { ok: false, error: "Entry miqdar sahi nahi." };
    if (e.ratePaisa !== undefined && (!isInt(e.ratePaisa) || e.ratePaisa < 0 || e.ratePaisa > 100_000_000))
      return { ok: false, error: "Entry rate sahi nahi." };
    if (e.note !== undefined && typeof e.note !== "string") return { ok: false, error: "Entry sahi nahi." };
  }
  const moneyIds = new Set<string>();
  for (const m of raw.money) {
    if (!isObj(m) || typeof m.id !== "string" || !m.id || moneyIds.has(m.id)) return { ok: false, error: "Paisay record sahi nahi." };
    moneyIds.add(m.id);
    if (typeof m.walaId !== "string" || !ids.has(m.walaId)) return { ok: false, error: "Paisay ka wala nahi mila." };
    if (m.note !== undefined && typeof m.note !== "string") return { ok: false, error: "Paisay record sahi nahi." };
    if (typeof m.date !== "string" || !isRealDate(m.date)) return { ok: false, error: "Paisay ki date sahi nahi." };
    if (typeof m.appliesToMonth !== "string" || !isMonthKey(m.appliesToMonth)) return { ok: false, error: "Mahina sahi nahi." };
    if (!KINDS.includes(String(m.kind))) return { ok: false, error: "Paisay ki qisam sahi nahi." };
    if (!isInt(m.amountPaisa) || m.amountPaisa <= 0 || m.amountPaisa > 100_000_000) return { ok: false, error: "Raqam had se bahar hai." };
  }
  const state = raw as unknown as AppState;
  // normalise optional fields
  for (const w of state.walay) {
    w.scheduleHistory ??= [];
    w.sentMonths ??= [];
    w.unitLabel ??= "daffa";
    w.sortOrder ??= 99;
  }
  state.hideAmounts ??= false;
  state.onboarded ??= true;
  return { ok: true, state };
}
