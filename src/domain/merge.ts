import type { AppState, DayEntry, MoneyEntry, Wala } from "./types";

// Three-way merge for two tabs editing the same local hisaab.
// `base` is the last state both tabs agreed on (loaded or saved).
// A record changed on only one side wins; a record deleted on one
// side and untouched on the other stays deleted; a record changed
// on both sides goes to the tab with the newer updatedAt
// (last writer). Records added on either side survive.
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function mergeRecords<T>(base: T[], local: T[], remote: T[], key: (r: T) => string, localNewer: boolean): T[] {
  const b = new Map(base.map((r) => [key(r), r]));
  const l = new Map(local.map((r) => [key(r), r]));
  const r = new Map(remote.map((r) => [key(r), r]));
  const out = new Map<string, T>();
  for (const k of new Set([...b.keys(), ...l.keys(), ...r.keys()])) {
    const bv = b.get(k);
    const lv = l.get(k);
    const rv = r.get(k);
    const localChanged = !eq(lv, bv);
    const remoteChanged = !eq(rv, bv);
    let winner: T | undefined;
    if (localChanged && remoteChanged) winner = localNewer ? lv : rv;
    else if (localChanged) winner = lv;
    else if (remoteChanged) winner = rv;
    else winner = bv;
    if (winner !== undefined) out.set(k, winner);
  }
  // Stable order: local order first, then remote-only records.
  const ordered: T[] = [];
  const emitted = new Set<string>();
  for (const rec of [...local, ...remote]) {
    const k = key(rec);
    const winner = out.get(k);
    if (winner !== undefined && !emitted.has(k)) {
      emitted.add(k);
      ordered.push(winner);
    }
  }
  return ordered;
}

export function mergeStates(base: AppState, local: AppState, remote: AppState): AppState {
  if (eq(local, remote)) return local;
  const localNewer = local.updatedAt >= remote.updatedAt;
  const scalar = <K extends "lang" | "demoMode" | "seedStamp" | "hideAmounts" | "billingStartDay" | "householdName" | "onboarded">(
    k: K
  ): AppState[K] => {
    if (eq(local[k], base[k])) return remote[k];
    if (eq(remote[k], base[k])) return local[k];
    return localNewer ? local[k] : remote[k];
  };
  const mergeMonths = (b: string[] = [], l: string[] = [], r: string[] = []) =>
    [...new Set([...l, ...r])]
      .filter((m) => !(b.includes(m) && (!l.includes(m) || !r.includes(m))))
      .sort()
      .slice(-240);
  const walay = mergeRecords<Wala>(base.walay, local.walay, remote.walay, (w) => w.id, localNewer).map((w) => {
    const b = base.walay.find((x) => x.id === w.id);
    const l = local.walay.find((x) => x.id === w.id);
    const r = remote.walay.find((x) => x.id === w.id);
    if (!b || !l || !r) return w;
    // Field-level three-way merge: a rename in one tab and a
    // schedule/archive/rate change in the other both survive;
    // only the same field changed on both sides is last-writer.
    const field = <K extends keyof Wala>(k: K): Wala[K] => {
      if (eq(l[k], b[k])) return r[k];
      if (eq(r[k], b[k])) return l[k];
      return localNewer ? l[k] : r[k];
    };
    const closedMonths = mergeMonths(b.closedMonths, l.closedMonths, r.closedMonths);
    const merged: Wala = {
      id: w.id,
      preset: field("preset"),
      name: field("name"),
      rateType: field("rateType"),
      unitLabel: field("unitLabel"),
      rateHistory: field("rateHistory"),
      defaultQtyMilli: field("defaultQtyMilli"),
      qtyStepMilli: field("qtyStepMilli"),
      schedule: field("schedule"),
      scheduleHistory: field("scheduleHistory"),
      startDate: field("startDate"),
      sentMonths: mergeMonths(b.sentMonths, l.sentMonths, r.sentMonths),
      sortOrder: field("sortOrder")
    };
    const archivedAt = field("archivedAt");
    if (archivedAt) merged.archivedAt = archivedAt;
    const pauses = field("pauses");
    if (pauses?.length) merged.pauses = pauses;
    const whatsapp = field("whatsapp");
    if (whatsapp) merged.whatsapp = whatsapp;
    const address = field("address");
    if (address) merged.address = address;
    // Opening baqi and bottle count are money-adjacent fields: a
    // cross-tab merge must never drop them (dropping purana baqi
    // silently rewrites every baqi that follows).
    const openingBaqiPaisa = field("openingBaqiPaisa");
    if (openingBaqiPaisa) merged.openingBaqiPaisa = openingBaqiPaisa;
    const bottlesAtHome = field("bottlesAtHome");
    if (bottlesAtHome) merged.bottlesAtHome = bottlesAtHome;
    if (closedMonths.length) merged.closedMonths = closedMonths;
    return merged;
  });
  const walaIds = new Set(walay.map((w) => w.id));
  const entries = mergeRecords<DayEntry>(base.entries, local.entries, remote.entries, (e) => `${e.walaId}|${e.date}`, localNewer).filter(
    (e) => walaIds.has(e.walaId)
  );
  const money = mergeRecords<MoneyEntry>(base.money, local.money, remote.money, (m) => m.id, localNewer).filter((m) =>
    walaIds.has(m.walaId)
  );
  return {
    version: 1,
    lang: scalar("lang"),
    demoMode: scalar("demoMode"),
    ...(scalar("seedStamp") ? { seedStamp: scalar("seedStamp") } : {}),
    hideAmounts: scalar("hideAmounts"),
    ...(scalar("billingStartDay") && scalar("billingStartDay")! > 1 ? { billingStartDay: scalar("billingStartDay") } : {}),
    householdName: scalar("householdName") ?? "",
    onboarded: scalar("onboarded"),
    walay,
    entries,
    money,
    createdAt: base.createdAt <= local.createdAt && base.createdAt <= remote.createdAt ? base.createdAt : local.createdAt,
    updatedAt: localNewer ? local.updatedAt : remote.updatedAt
  };
}
