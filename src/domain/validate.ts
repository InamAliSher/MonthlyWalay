import { addDays, addMonths, isMonthKey, isRealDate, periodOf } from "./dates";
import { normalizePauses } from "./bill";
import type { AppState } from "./types";

const PRESETS = ["doodh", "paani", "akhbar", "kaam", "roti", "cable", "van", "other"];
const KINDS = ["advance", "payment", "bonus", "deduction"];
const METHODS = ["cash", "jazzcash", "easypaisa", "bank", "raast", "other"];
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const normalizeWa = (input: string): string | null => {
  const ascii = input.replace(/[\u0660-\u0669\u06f0-\u06f9]/g, (ch) => String(ch.charCodeAt(0) % 16));
  if (!/^[+0-9\s()-]+$/.test(ascii.trim())) return null;
  let digits = ascii.replace(/\D/g, "");
  if (digits.startsWith("0092")) digits = digits.slice(2);
  else if (digits.startsWith("0")) digits = "92" + digits.slice(1);
  else if (/^3\d{9}$/.test(digits)) digits = "92" + digits;
  if (/^9203\d{9}$/.test(digits)) digits = "92" + digits.slice(3); // +92 (0)300 form
  return /^923\d{9}$/.test(digits) ? digits : null; // Pakistan mobile only
};
const cleanText = (v: string) =>
  Array.from(v)
    .filter((ch) => {
      const cp = ch.codePointAt(0) ?? 0;
      if (cp === 0x200c || cp === 0x200d || ch === "\n" || ch === "\r" || ch === "\t") return true;
      return (
        cp > 0x1f &&
        cp !== 0x7f &&
        !(cp >= 0x202a && cp <= 0x202e) &&
        !(cp >= 0x2066 && cp <= 0x206f) &&
        !(cp >= 0xd800 && cp <= 0xdfff) &&
        ![0x200b, 0x200e, 0x200f, 0x061c, 0x2060, 0xfeff, 0x00ad, 0x180e, 0x034f].includes(cp)
      );
    })
    .map((ch) => (ch === "\n" || ch === "\r" || ch === "\t" ? " " : ch))
    .join("")
    .replace(/\s+/g, " ")
    .trim();
const isInt = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v);

// `today` is passed only on file import: a backup must not smuggle
// in what the UI blocks (future aaya that would charge itself when
// the date arrives, future rate, future cash of any kind, entries
// outside the wala's life). Stored-state load omits it, so a clock
// change never makes a household's own data unreadable. Cash is
// dated when it changed hands, so an advance for next month is
// cash today with appliesToMonth next month; a future cash date
// would silently appear in the bill when the date arrives. The
// archive schedule point (tomorrow, days=[]) stays allowed.
export function validateState(
  raw: unknown,
  today?: string
): { ok: true; state: AppState; backupKind?: "household" | "operator" } | { ok: false; error: string } {
  if (!isObj(raw)) return { ok: false, error: "File sahi nahi hai." };
  if (raw.version !== 1) return { ok: false, error: "Version match nahi karta." };
  if (!["roman", "ur", "en"].includes(String(raw.lang))) return { ok: false, error: "Language sahi nahi." };
  if (raw.demoMode !== undefined && typeof raw.demoMode !== "boolean") return { ok: false, error: "Data adhoora hai." };
  if (raw.hideAmounts !== undefined && typeof raw.hideAmounts !== "boolean") return { ok: false, error: "Data adhoora hai." };
  if (raw.onboarded !== undefined && typeof raw.onboarded !== "boolean") return { ok: false, error: "Data adhoora hai." };
  if (raw.householdName !== undefined && typeof raw.householdName !== "string") return { ok: false, error: "Data adhoora hai." };
  if (
    raw.billingStartDay !== undefined &&
    (typeof raw.billingStartDay !== "number" ||
      !Number.isSafeInteger(raw.billingStartDay) ||
      raw.billingStartDay < 1 ||
      raw.billingStartDay > 28)
  )
    return { ok: false, error: "Data adhoora hai." };
  if (raw.seedStamp !== undefined && (typeof raw.seedStamp !== "string" || !isRealDate(raw.seedStamp)))
    return { ok: false, error: "Data adhoora hai." };
  for (const key of ["createdAt", "updatedAt"] as const) {
    if (raw[key] !== undefined && (typeof raw[key] !== "string" || Number.isNaN(Date.parse(raw[key] as string))))
      return { ok: false, error: "Data adhoora hai." };
  }
  if (!Array.isArray(raw.walay) || !Array.isArray(raw.entries) || !Array.isArray(raw.money))
    return { ok: false, error: "Data adhoora hai." };
  if (raw.walay.length > 100 || raw.entries.length > 50_000 || raw.money.length > 20_000)
    return { ok: false, error: "Data had se bara hai." };
  if (typeof raw.householdName === "string" && raw.householdName.length > 80) return { ok: false, error: "Data adhoora hai." };
  const ids = new Set<string>();
  const lifespan = new Map<string, { start: string; archived?: string | undefined }>();
  for (const w of raw.walay) {
    if (!isObj(w) || typeof w.id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(w.id) || ids.has(w.id))
      return { ok: false, error: "Wala record sahi nahi." };
    ids.add(w.id);
    if (!PRESETS.includes(String(w.preset)) || typeof w.name !== "string" || !w.name.trim())
      return { ok: false, error: "Wala naam/type sahi nahi." };
    if (!["perUnit", "fixed"].includes(String(w.rateType))) return { ok: false, error: "Rate type sahi nahi." };
    const presetRate = {
      doodh: "perUnit",
      paani: "perUnit",
      akhbar: "perUnit",
      kaam: "fixed",
      roti: "perUnit",
      cable: "fixed",
      van: "fixed",
      other: "perUnit"
    }[String(w.preset)];
    if (presetRate && w.rateType !== presetRate) return { ok: false, error: "Rate type sahi nahi." };
    if (!Array.isArray(w.rateHistory) || w.rateHistory.length === 0 || w.rateHistory.length > 240)
      return { ok: false, error: "Rate history khali hai." };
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
      if (!Array.isArray(w.scheduleHistory) || w.scheduleHistory.length > 240) return { ok: false, error: "Schedule sahi nahi." };
      let lastSched = "";
      for (const s of w.scheduleHistory) {
        if (!isObj(s) || typeof s.from !== "string" || !isRealDate(s.from) || s.from <= lastSched)
          return { ok: false, error: "Schedule sahi nahi." };
        if (!Array.isArray(s.days) || s.days.some((d) => !isInt(d) || d < 0 || d > 6) || new Set(s.days).size !== s.days.length)
          return { ok: false, error: "Schedule sahi nahi." };
        lastSched = s.from;
      }
    }
    if (
      w.sentMonths !== undefined &&
      (!Array.isArray(w.sentMonths) ||
        w.sentMonths.length > 240 ||
        w.sentMonths.some((m) => typeof m !== "string" || !isMonthKey(m)) ||
        new Set(w.sentMonths).size !== w.sentMonths.length)
    )
      return { ok: false, error: "Data adhoora hai." };
    if (
      w.closedMonths !== undefined &&
      (!Array.isArray(w.closedMonths) ||
        w.closedMonths.length > 240 ||
        w.closedMonths.some((m) => typeof m !== "string" || !isMonthKey(m)) ||
        new Set(w.closedMonths).size !== w.closedMonths.length)
    )
      return { ok: false, error: "Data adhoora hai." };
    if (w.unitLabel !== undefined && (typeof w.unitLabel !== "string" || !w.unitLabel.trim() || w.unitLabel.length > 24))
      return { ok: false, error: "Wala record sahi nahi." };
    if (w.sortOrder !== undefined && (!isInt(w.sortOrder) || w.sortOrder < -1000 || w.sortOrder > 1_000_000))
      return { ok: false, error: "Wala record sahi nahi." };
    if (w.openingBaqiPaisa !== undefined && (!isInt(w.openingBaqiPaisa) || Math.abs(w.openingBaqiPaisa) > 100_000_000))
      return { ok: false, error: "Wala record sahi nahi." };
    if (w.bottlesAtHome !== undefined && (!isInt(w.bottlesAtHome) || w.bottlesAtHome < 0 || w.bottlesAtHome > 1000))
      return { ok: false, error: "Wala record sahi nahi." };
    if (w.address !== undefined && (typeof w.address !== "string" || w.address.length > 120))
      return { ok: false, error: "Wala record sahi nahi." };
    if (w.whatsapp !== undefined && (typeof w.whatsapp !== "string" || w.whatsapp.length > 20 || !normalizeWa(w.whatsapp)))
      return { ok: false, error: "Wala record sahi nahi." };
    if (typeof w.name === "string" && w.name.length > 80) return { ok: false, error: "Wala naam/type sahi nahi." };
    if (typeof w.startDate !== "string" || !isRealDate(w.startDate)) return { ok: false, error: "Start date sahi nahi." };
    if (
      w.archivedAt !== undefined &&
      (typeof w.archivedAt !== "string" || !isRealDate(w.archivedAt) || w.archivedAt < (w.startDate as string))
    )
      return { ok: false, error: "Archive date sahi nahi." };
    if (w.pauses !== undefined) {
      if (!Array.isArray(w.pauses) || w.pauses.length > 240) return { ok: false, error: "Pause sahi nahi." };
      let lastPauseTo = "";
      for (const x of w.pauses) {
        if (
          !isObj(x) ||
          typeof x.from !== "string" ||
          !isRealDate(x.from) ||
          x.from < (w.startDate as string) ||
          x.from <= lastPauseTo ||
          (x.to !== undefined && (typeof x.to !== "string" || !isRealDate(x.to) || x.to < x.from))
        )
          return { ok: false, error: "Pause sahi nahi." };
        lastPauseTo = typeof x.to === "string" ? x.to : "9999-12-31";
      }
    }
    // First history point must not start after the wala: otherwise a
    // future rate/schedule silently rewrites earlier months on import.
    const firstRate = (w.rateHistory as { from: string }[])[0];
    if (firstRate && firstRate.from > (w.startDate as string)) return { ok: false, error: "Rate history tartib mein nahi." };
    const schedHist = (w.scheduleHistory ?? []) as { from: string; days: number[] }[];
    if (schedHist.length > 0 && schedHist[0]!.from > (w.startDate as string)) return { ok: false, error: "Schedule sahi nahi." };
    lifespan.set(w.id, { start: w.startDate as string, archived: w.archivedAt as string | undefined });
    if (today) {
      if ((w.startDate as string) > today) return { ok: false, error: "Start date sahi nahi." };
      if (typeof w.archivedAt === "string" && w.archivedAt > today) return { ok: false, error: "Archive date sahi nahi." };
      if ((w.rateHistory as { from: string }[]).some((r) => r.from > today)) return { ok: false, error: "Rate sahi nahi." };
      if (schedHist.some((x) => x.from > today && x.days.length > 0)) return { ok: false, error: "Schedule sahi nahi." };
      const currentPeriod = periodOf(today, typeof raw.billingStartDay === "number" ? raw.billingStartDay : 1);
      if (((w.sentMonths ?? []) as string[]).some((m) => m > currentPeriod)) return { ok: false, error: "Data adhoora hai." };
      if (((w.closedMonths ?? []) as string[]).some((m) => m > currentPeriod)) return { ok: false, error: "Data adhoora hai." };
      // Planned pause may start in the future only with an end
      // date, within a year; an open-ended future pause would
      // silently stop charging with no return date.
      if (
        ((w.pauses ?? []) as { from: string; to?: string }[]).some(
          (x) => (x.from > addDays(today, 1) && !x.to) || x.from > addDays(today, 366) || (x.to !== undefined && x.to > addDays(today, 366))
        )
      )
        return { ok: false, error: "Pause sahi nahi." };
    }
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
    if (e.note !== undefined && (typeof e.note !== "string" || e.note.length > 200)) return { ok: false, error: "Entry sahi nahi." };
    if (today) {
      const life = lifespan.get(e.walaId);
      if (e.date > today || (life && (e.date < life.start || (life.archived && e.date > life.archived))))
        return { ok: false, error: "Entry date sahi nahi." };
    }
  }
  const moneyIds = new Set<string>();
  for (const m of raw.money) {
    if (!isObj(m) || typeof m.id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(m.id) || moneyIds.has(m.id))
      return { ok: false, error: "Paisay record sahi nahi." };
    moneyIds.add(m.id);
    if (typeof m.walaId !== "string" || !ids.has(m.walaId)) return { ok: false, error: "Paisay ka wala nahi mila." };
    if (m.note !== undefined && (typeof m.note !== "string" || m.note.length > 200))
      return { ok: false, error: "Paisay record sahi nahi." };
    if (typeof m.date !== "string" || !isRealDate(m.date)) return { ok: false, error: "Paisay ki date sahi nahi." };
    if (typeof m.appliesToMonth !== "string" || !isMonthKey(m.appliesToMonth)) return { ok: false, error: "Mahina sahi nahi." };
    if (!KINDS.includes(String(m.kind))) return { ok: false, error: "Paisay ki qisam sahi nahi." };
    if (m.method !== undefined && !METHODS.includes(String(m.method))) return { ok: false, error: "Paisay record sahi nahi." };
    if (!isInt(m.amountPaisa) || m.amountPaisa <= 0 || m.amountPaisa > 100_000_000) return { ok: false, error: "Raqam had se bahar hai." };
    if (today && m.date > today) return { ok: false, error: "Paisay ki date sahi nahi." };
    if (
      today &&
      (m.appliesToMonth as string) > addMonths(periodOf(today, typeof raw.billingStartDay === "number" ? raw.billingStartDay : 1), 12)
    )
      return { ok: false, error: "Mahina sahi nahi." };
  }
  const r = raw as unknown as AppState;
  const state: AppState = {
    version: 1,
    lang: r.lang,
    demoMode: r.demoMode ?? false,
    ...(r.seedStamp ? { seedStamp: r.seedStamp } : {}),
    hideAmounts: r.hideAmounts ?? false,
    ...(r.billingStartDay && r.billingStartDay > 1 ? { billingStartDay: r.billingStartDay } : {}),
    householdName: cleanText(r.householdName ?? ""),
    onboarded: r.onboarded ?? true,
    walay: r.walay.map((w) => ({
      id: w.id,
      preset: w.preset,
      name: cleanText(w.name) || "Wala",
      rateType: w.rateType,
      unitLabel: cleanText(w.unitLabel ?? "daffa") || "daffa",
      rateHistory: w.rateHistory.map((x) => ({ from: x.from, ratePaisa: x.ratePaisa })),
      defaultQtyMilli: w.defaultQtyMilli,
      qtyStepMilli: w.qtyStepMilli,
      schedule: [...w.schedule],
      scheduleHistory: (w.scheduleHistory ?? []).map((x) => ({ from: x.from, days: [...x.days] })),
      sentMonths: [...(w.sentMonths ?? [])],
      ...((w.closedMonths ?? []).length ? { closedMonths: [...(w.closedMonths ?? [])] } : {}),
      startDate: w.startDate,
      ...(w.archivedAt ? { archivedAt: w.archivedAt } : {}),
      ...((w.pauses ?? []).length ? { pauses: normalizePauses(w.pauses) } : {}),
      ...(w.whatsapp ? { whatsapp: normalizeWa(w.whatsapp)! } : {}),
      ...(w.address && cleanText(w.address) ? { address: cleanText(w.address) } : {}),
      ...(w.openingBaqiPaisa ? { openingBaqiPaisa: w.openingBaqiPaisa } : {}),
      ...(w.bottlesAtHome ? { bottlesAtHome: w.bottlesAtHome } : {}),
      sortOrder: Math.min(Math.max(w.sortOrder ?? 99, -1000), 1000)
    })),
    entries: r.entries.map((e) => ({
      walaId: e.walaId,
      date: e.date,
      status: e.status,
      // nagha carries no quantity or rate; strip smuggled values
      ...(e.status === "aaya" && e.qtyMilli !== undefined ? { qtyMilli: e.qtyMilli } : {}),
      ...(e.status === "aaya" && e.ratePaisa !== undefined ? { ratePaisa: e.ratePaisa } : {}),
      ...(e.note !== undefined && cleanText(e.note) ? { note: cleanText(e.note) } : {})
    })),
    money: r.money.map((m) => ({
      id: m.id,
      walaId: m.walaId,
      date: m.date,
      appliesToMonth: m.appliesToMonth,
      kind: m.kind,
      amountPaisa: m.amountPaisa,
      ...(m.method ? { method: m.method } : {}),
      ...(m.note !== undefined && cleanText(m.note) ? { note: cleanText(m.note) } : {})
    })),
    createdAt: typeof r.createdAt === "string" ? r.createdAt : new Date(0).toISOString(),
    updatedAt: typeof r.updatedAt === "string" ? r.updatedAt : new Date(0).toISOString()
  };
  // Import/export size alignment: a backup this app exports
  // (state + exportedAt) must fit back under the 12 MB import file
  // cap, so an imported state whose rebuilt form is already near
  // the cap is rejected here instead of becoming un-reimportable.
  if (today && JSON.stringify(state).length > 11_000_000) return { ok: false, error: "Data had se bara hai." };
  const backupKind =
    (raw as Record<string, unknown>).backupKind === "household" || (raw as Record<string, unknown>).backupKind === "operator"
      ? ((raw as Record<string, unknown>).backupKind as "household" | "operator")
      : undefined;
  return { ok: true, state, ...(backupKind ? { backupKind } : {}) };
}

export interface SalvageResult {
  state: AppState;
  keptWalay: number;
  keptEntries: number;
  keptMoney: number;
  dropped: number;
}

// Per-record salvage for a corrupt stored state: keep every wala,
// entry and money record that validates on its own, drop the rest,
// and report exact counts. The raw corrupt copy is preserved by the
// caller for download; nothing here guesses at damaged values.
export function salvageState(raw: unknown): SalvageResult | null {
  if (!isObj(raw) || !Array.isArray(raw.walay) || !Array.isArray(raw.entries) || !Array.isArray(raw.money)) return null;
  const shell = {
    version: 1,
    lang: ["roman", "ur", "en"].includes(String(raw.lang)) ? raw.lang : "roman",
    demoMode: typeof raw.demoMode === "boolean" ? raw.demoMode : false,
    hideAmounts: typeof raw.hideAmounts === "boolean" ? raw.hideAmounts : false,
    onboarded: typeof raw.onboarded === "boolean" ? raw.onboarded : true,
    householdName: typeof raw.householdName === "string" && raw.householdName.length <= 80 ? raw.householdName : "",
    ...(typeof raw.billingStartDay === "number" &&
    Number.isSafeInteger(raw.billingStartDay) &&
    raw.billingStartDay >= 1 &&
    raw.billingStartDay <= 28
      ? { billingStartDay: raw.billingStartDay }
      : {}),
    ...(typeof raw.seedStamp === "string" && isRealDate(raw.seedStamp) ? { seedStamp: raw.seedStamp } : {}),
    createdAt: typeof raw.createdAt === "string" && !Number.isNaN(Date.parse(raw.createdAt)) ? raw.createdAt : new Date(0).toISOString(),
    updatedAt: typeof raw.updatedAt === "string" && !Number.isNaN(Date.parse(raw.updatedAt)) ? raw.updatedAt : new Date(0).toISOString()
  };
  // Shell fields that were present but invalid are silently
  // replaced above; count each one as dropped so the banner's
  // kept/dropped numbers never understate the damage.
  let dropped = 0;
  if (raw.version !== 1) dropped += 1;
  if (!["roman", "ur", "en"].includes(String(raw.lang))) dropped += 1;
  for (const key of ["demoMode", "hideAmounts", "onboarded"] as const)
    if (raw[key] !== undefined && typeof raw[key] !== "boolean") dropped += 1;
  if (raw.householdName !== undefined && (typeof raw.householdName !== "string" || raw.householdName.length > 80)) dropped += 1;
  if (
    raw.billingStartDay !== undefined &&
    (typeof raw.billingStartDay !== "number" ||
      !Number.isSafeInteger(raw.billingStartDay) ||
      raw.billingStartDay < 1 ||
      raw.billingStartDay > 28)
  )
    dropped += 1;
  if (raw.seedStamp !== undefined && (typeof raw.seedStamp !== "string" || !isRealDate(raw.seedStamp))) dropped += 1;
  for (const key of ["createdAt", "updatedAt"] as const)
    if (raw[key] !== undefined && (typeof raw[key] !== "string" || Number.isNaN(Date.parse(raw[key] as string)))) dropped += 1;
  const walay: unknown[] = [];
  const seenWala = new Set<string>();
  for (const w of raw.walay.slice(0, 100)) {
    const id = isObj(w) && typeof w.id === "string" ? w.id : "";
    const probe = validateState({ ...shell, walay: [w], entries: [], money: [] });
    if (probe.ok && !seenWala.has(id)) {
      seenWala.add(id);
      walay.push(probe.state.walay[0]);
    } else dropped += 1;
  }
  dropped += Math.max(0, raw.walay.length - 100);
  // Entry/money salvage checks mirror validateState's record rules
  // directly. Probing each record through validateState revalidated
  // and copied the owner wala (up to 240 history points) every time:
  // a near-cap corrupt state froze salvage for ~47 seconds. The
  // whole-state validate below still has the final word.
  const keptWalaIds = new Set(walay.map((w) => (w as { id: string }).id));
  const entries: unknown[] = [];
  const seenDay = new Set<string>();
  for (const e of raw.entries.slice(0, 50_000)) {
    const ok =
      isObj(e) &&
      typeof e.walaId === "string" &&
      keptWalaIds.has(e.walaId) &&
      typeof e.date === "string" &&
      isRealDate(e.date) &&
      (e.status === "aaya" || e.status === "nagha") &&
      (e.qtyMilli === undefined || (isInt(e.qtyMilli) && e.qtyMilli > 0 && e.qtyMilli <= 10_000_000)) &&
      (e.ratePaisa === undefined || (isInt(e.ratePaisa) && e.ratePaisa >= 0 && e.ratePaisa <= 100_000_000)) &&
      (e.note === undefined || (typeof e.note === "string" && e.note.length <= 200));
    const key = isObj(e) ? `${String(e.walaId)}|${String(e.date)}` : "";
    if (ok && !seenDay.has(key)) {
      seenDay.add(key);
      const rec = e as { walaId: string; date: string; status: string; qtyMilli?: number; ratePaisa?: number; note?: string };
      entries.push({
        walaId: rec.walaId,
        date: rec.date,
        status: rec.status,
        ...(rec.status === "aaya" && rec.qtyMilli !== undefined ? { qtyMilli: rec.qtyMilli } : {}),
        ...(rec.status === "aaya" && rec.ratePaisa !== undefined ? { ratePaisa: rec.ratePaisa } : {}),
        ...(rec.note !== undefined && cleanText(rec.note) ? { note: cleanText(rec.note) } : {})
      });
    } else dropped += 1;
  }
  dropped += Math.max(0, raw.entries.length - 50_000);
  const money: unknown[] = [];
  const seenMoney = new Set<string>();
  for (const m of raw.money.slice(0, 20_000)) {
    const ok =
      isObj(m) &&
      typeof m.id === "string" &&
      /^[A-Za-z0-9_-]{1,64}$/.test(m.id) &&
      typeof m.walaId === "string" &&
      keptWalaIds.has(m.walaId) &&
      (m.note === undefined || (typeof m.note === "string" && m.note.length <= 200)) &&
      typeof m.date === "string" &&
      isRealDate(m.date) &&
      typeof m.appliesToMonth === "string" &&
      isMonthKey(m.appliesToMonth) &&
      KINDS.includes(String(m.kind)) &&
      (m.method === undefined || METHODS.includes(String(m.method))) &&
      isInt(m.amountPaisa) &&
      m.amountPaisa > 0 &&
      m.amountPaisa <= 100_000_000;
    const id = isObj(m) && typeof m.id === "string" ? m.id : "";
    if (ok && !seenMoney.has(id)) {
      seenMoney.add(id);
      const rec = m as {
        id: string;
        walaId: string;
        date: string;
        appliesToMonth: string;
        kind: string;
        amountPaisa: number;
        method?: string;
        note?: string;
      };
      money.push({
        id: rec.id,
        walaId: rec.walaId,
        date: rec.date,
        appliesToMonth: rec.appliesToMonth,
        kind: rec.kind,
        amountPaisa: rec.amountPaisa,
        ...(rec.method ? { method: rec.method } : {}),
        ...(rec.note !== undefined && cleanText(rec.note) ? { note: cleanText(rec.note) } : {})
      });
    } else dropped += 1;
  }
  dropped += Math.max(0, raw.money.length - 20_000);
  const whole = validateState({ ...shell, walay, entries, money });
  if (!whole.ok) return null;
  return {
    state: whole.state,
    keptWalay: walay.length,
    keptEntries: entries.length,
    keptMoney: money.length,
    dropped
  };
}
