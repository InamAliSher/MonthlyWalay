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
  if (!Array.isArray(raw.walay) || !Array.isArray(raw.entries) || !Array.isArray(raw.money))
    return { ok: false, error: "Data adhoora hai." };
  const ids = new Set<string>();
  for (const w of raw.walay) {
    if (!isObj(w) || typeof w.id !== "string" || ids.has(w.id)) return { ok: false, error: "Wala record sahi nahi." };
    ids.add(w.id);
    if (!PRESETS.includes(String(w.preset)) || typeof w.name !== "string" || !w.name.trim())
      return { ok: false, error: "Wala naam/type sahi nahi." };
    if (!["perUnit", "fixed"].includes(String(w.rateType))) return { ok: false, error: "Rate type sahi nahi." };
    if (!Array.isArray(w.rateHistory) || w.rateHistory.length === 0) return { ok: false, error: "Rate history khali hai." };
    let lastFrom = "";
    for (const r of w.rateHistory) {
      if (!isObj(r) || typeof r.from !== "string" || !isRealDate(r.from) || !isInt(r.ratePaisa) || r.ratePaisa < 0)
        return { ok: false, error: "Rate sahi nahi." };
      if (r.from < lastFrom) return { ok: false, error: "Rate history tartib mein nahi." };
      lastFrom = r.from;
    }
    if (!isInt(w.defaultQtyMilli) || w.defaultQtyMilli <= 0 || !isInt(w.qtyStepMilli) || w.qtyStepMilli <= 0)
      return { ok: false, error: "Miqdar sahi nahi." };
    if (!Array.isArray(w.schedule) || w.schedule.some((d) => !isInt(d) || d < 0 || d > 6))
      return { ok: false, error: "Schedule sahi nahi." };
    if (typeof w.startDate !== "string" || !isRealDate(w.startDate)) return { ok: false, error: "Start date sahi nahi." };
    if (w.archivedAt !== undefined && (typeof w.archivedAt !== "string" || !isRealDate(w.archivedAt)))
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
    if (e.qtyMilli !== undefined && (!isInt(e.qtyMilli) || e.qtyMilli <= 0)) return { ok: false, error: "Entry miqdar sahi nahi." };
    if (e.ratePaisa !== undefined && (!isInt(e.ratePaisa) || e.ratePaisa < 0)) return { ok: false, error: "Entry rate sahi nahi." };
  }
  for (const m of raw.money) {
    if (!isObj(m) || typeof m.walaId !== "string" || !ids.has(m.walaId)) return { ok: false, error: "Paisay ka wala nahi mila." };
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
