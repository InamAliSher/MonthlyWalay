import { describe, expect, it } from "vitest";
import { bulkPlannedPause, cancelPauseFrom, computeBill, plannedPauseWala } from "../src/domain/bill";
import { mergeStates } from "../src/domain/merge";
import { monthCsv } from "../src/domain/operator";
import { billText, moneyLine, receiptText } from "../src/domain/share";
import type { AppState, MoneyEntry, Wala } from "../src/domain/types";
import { validateState } from "../src/domain/validate";
import {
  SyncClient,
  SyncError,
  diffToOps,
  generateHouseholdKeys,
  keysFromPairingCode,
  materialize,
  syncErrorKind,
  type SyncStorage
} from "../src/sync/sync";

const wala = (over: Partial<Wala> = {}): Wala => ({
  id: "doodh1",
  preset: "doodh",
  name: "Doodh wala",
  rateType: "perUnit",
  unitLabel: "litre",
  rateHistory: [{ from: "2026-12-01", ratePaisa: 22000 }],
  defaultQtyMilli: 2000,
  qtyStepMilli: 500,
  schedule: [0, 1, 2, 3, 4, 5, 6],
  scheduleHistory: [],
  startDate: "2026-12-01",
  sentMonths: [],
  sortOrder: 0,
  ...over
});
const state = (over: Partial<AppState> = {}): AppState => ({
  version: 1,
  lang: "roman",
  demoMode: false,
  hideAmounts: false,
  onboarded: true,
  walay: [wala()],
  entries: [],
  money: [],
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-19T00:00:00.000Z",
  ...over
});
const TODAY = "2026-12-19";
const mem = (): SyncStorage => {
  const m = new Map<string, string>();
  return { get: (k) => m.get(k) ?? null, set: (k, v) => void m.set(k, v) };
};

describe("planned pause / ghar band", () => {
  it("future pause applies, past/entry-overlap/over-92 refused with same identity", () => {
    const w = wala();
    const ok = plannedPauseWala(w, "2026-12-25", "2026-12-27", TODAY, []);
    expect(ok).not.toBe(w);
    expect(ok.pauses).toEqual([{ from: "2026-12-25", to: "2026-12-27" }]);
    expect(plannedPauseWala(w, "2026-12-18", "2026-12-20", TODAY, [])).toBe(w);
    expect(plannedPauseWala(w, "2026-12-25", "2026-12-24", TODAY, [])).toBe(w);
    expect(plannedPauseWala(w, "2026-12-20", "2027-04-01", TODAY, [])).toBe(w);
    expect(
      plannedPauseWala(w, "2026-12-25", "2026-12-27", TODAY, [
        { walaId: "doodh1", date: "2026-12-26", status: "aaya", qtyMilli: 2000, ratePaisa: 22000 }
      ])
    ).toBe(w);
    expect(plannedPauseWala(wala({ archivedAt: TODAY }), "2026-12-25", "2026-12-27", TODAY, [])).toBeTruthy();
    const arch = wala({ archivedAt: TODAY });
    expect(plannedPauseWala(arch, "2026-12-25", "2026-12-27", TODAY, [])).toBe(arch);
  });

  it("planned days are paused not khali, fixed reduces pro-rata, cancel keeps past", () => {
    const daily = plannedPauseWala(wala(), "2026-12-25", "2026-12-27", TODAY, []);
    const bill = computeBill(state({ walay: [daily] }), "doodh1", "2026-12", "2026-12-31")!;
    expect(bill.pausedDays).toBe(3);
    expect(bill.khaliDays).toBe(27); // 31 - 3 pause - 1 pending (31st)
    const fixed = plannedPauseWala(
      wala({ id: "cable1", preset: "cable", rateType: "fixed", rateHistory: [{ from: "2026-12-01", ratePaisa: 310000 }] }),
      "2026-12-25",
      "2026-12-27",
      TODAY,
      []
    );
    const fb = computeBill(state({ walay: [fixed] }), "cable1", "2026-12", "2026-12-31")!;
    expect(fb.fixedPausedDays).toBe(3);
    expect(fb.fixedPaisa).toBeLessThan(310000);
    const cancelled = cancelPauseFrom(wala({ pauses: [{ from: "2026-12-10", to: "2026-12-27" }] }), "2026-12-20");
    expect(cancelled.pauses).toEqual([{ from: "2026-12-10", to: "2026-12-19" }]);
  });

  it("bulk skips walay with entries in range and archived, never touches entries", () => {
    const a = wala({ id: "a", sortOrder: 0 });
    const b = wala({ id: "b", sortOrder: 1 });
    const c = wala({ id: "c", sortOrder: 2, archivedAt: TODAY });
    const entries = [{ walaId: "b", date: "2026-12-26", status: "nagha" as const }];
    const r = bulkPlannedPause(state({ walay: [a, b, c], entries }), "2026-12-25", "2026-12-27", TODAY);
    expect(r.applied).toBe(1);
    expect(r.skipped).toBe(1);
    expect(r.state.entries).toEqual(entries);
    expect(r.state.walay.find((w) => w.id === "a")?.pauses).toEqual([{ from: "2026-12-25", to: "2026-12-27" }]);
    expect(r.state.walay.find((w) => w.id === "b")?.pauses).toBeUndefined();
  });

  it("import: bounded future pause ok, open-ended/beyond-366 future pause refused", () => {
    const good = validateState(
      JSON.parse(JSON.stringify(state({ walay: [wala({ pauses: [{ from: "2026-12-25", to: "2026-12-27" }] })] }))),
      TODAY
    );
    expect(good.ok).toBe(true);
    for (const pauses of [[{ from: "2026-12-25" }], [{ from: "2028-01-01", to: "2028-01-02" }]]) {
      const bad = validateState(JSON.parse(JSON.stringify(state({ walay: [wala({ pauses })] }))), TODAY);
      expect(bad.ok).toBe(false);
    }
  });
});

describe("payment method / bottles / day note", () => {
  const money: MoneyEntry = {
    id: "m1",
    walaId: "doodh1",
    date: "2026-12-19",
    appliesToMonth: "2026-12",
    kind: "payment",
    amountPaisa: 500000,
    method: "jazzcash",
    note: "ghar par"
  };
  it("method is display-only: totals identical, bill/receipt name it", () => {
    const withMethod = state({ money: [money] });
    const { method: _m, ...moneyNoMethod } = money;
    const without = state({ money: [moneyNoMethod] });
    const a = computeBill(withMethod, "doodh1", "2026-12", TODAY)!;
    const b = computeBill(without, "doodh1", "2026-12", TODAY);
    expect(a).toEqual(b);
    expect(moneyLine(money, "roman")).toContain("JazzCash");
    expect(billText(wala(), a, "roman", false, TODAY, withMethod.money)).toContain("JazzCash");
    expect(receiptText(wala(), money, "roman", false, 1)).toContain("JazzCash");
    expect(receiptText(wala(), money, "roman", true, 1)).not.toContain("5,000");
  });

  it("validate preserves method/bottles/note, refuses bad method and bottle counts", () => {
    const s = state({
      walay: [wala({ preset: "paani", bottlesAtHome: 3 })],
      entries: [{ walaId: "doodh1", date: TODAY, status: "nagha", note: "mehman aaye" }],
      money: [money]
    });
    const v = validateState(JSON.parse(JSON.stringify(s)), TODAY);
    expect(v.ok).toBe(true);
    if (v.ok) {
      expect(v.state.money[0]?.method).toBe("jazzcash");
      expect(v.state.walay[0]?.bottlesAtHome).toBe(3);
      expect(v.state.entries[0]?.note).toBe("mehman aaye");
    }
    for (const bad of [
      state({ money: [{ ...money, method: "bitcoin" as never }] }),
      state({ walay: [wala({ bottlesAtHome: -1 })] }),
      state({ walay: [wala({ bottlesAtHome: 1.5 })] })
    ]) {
      expect(validateState(JSON.parse(JSON.stringify(bad)), TODAY).ok).toBe(false);
    }
  });

  it("bottles never move money; merge keeps opening baqi and bottles", () => {
    const base = state({ walay: [wala({ openingBaqiPaisa: 100000, bottlesAtHome: 2 })] });
    const local = state({ walay: [wala({ openingBaqiPaisa: 100000, bottlesAtHome: 5 })] });
    const remote = state({ walay: [wala({ openingBaqiPaisa: 100000, bottlesAtHome: 2, name: "Doodh bhai" })] });
    const merged = mergeStates(base, local, remote);
    expect(merged.walay[0]?.openingBaqiPaisa).toBe(100000);
    expect(merged.walay[0]?.bottlesAtHome).toBe(5);
    expect(computeBill(local, "doodh1", "2026-12", TODAY)!.baqiPaisa).toBe(computeBill(base, "doodh1", "2026-12", TODAY)!.baqiPaisa);
  });

  it("method/bottles/note survive sync diff + materialize", () => {
    const next = state({
      walay: [wala({ preset: "paani", bottlesAtHome: 4 })],
      entries: [{ walaId: "doodh1", date: TODAY, status: "nagha", note: "safar" }],
      money: [money]
    });
    const m = materialize(diffToOps(state(), next, "phone", [1000, 0], []));
    expect(m.money[0]?.method).toBe("jazzcash");
    expect(m.walay[0]?.bottlesAtHome).toBe(4);
    expect(m.entries[0]?.note).toBe("safar");
  });

  it("household CSV totals match bills and formula names are escaped", () => {
    const s = state({ walay: [wala({ name: "=2+2" })], money: [money] });
    const csv = monthCsv(s, "2026-12", TODAY, s.walay);
    const bill = computeBill(s, "doodh1", "2026-12", TODAY)!;
    expect(csv).toContain("'=2+2");
    expect(csv).toContain((bill.baqiPaisa / 100).toFixed(2));
  });
});

describe("sync specific errors (never generic internet)", () => {
  it("demo is its own kind at every entry point", async () => {
    const demo = new SyncClient(mem(), null, true);
    expect(() => demo.enqueue([])).toThrowError(SyncError);
    try {
      demo.enqueue([]);
    } catch (e) {
      expect(syncErrorKind(e)).toBe("demo");
    }
    await expect(demo.syncNow()).rejects.toMatchObject({ kind: "demo" });
  });

  it("404 relay, 409 pairing, network throw and bad code map distinctly", async () => {
    const keys = await generateHouseholdKeys();
    const client = new SyncClient(mem(), { baseUrl: "https://relay.test", keys }, false);
    const resp = (status: number) => async () => new Response("x", { status });
    await expect(client.syncNow(resp(404))).rejects.toMatchObject({ kind: "relayMissing", status: 404 });
    await expect(client.syncNow(resp(409))).rejects.toMatchObject({ kind: "pairingMismatch", status: 409 });
    await expect(client.syncNow(resp(500))).rejects.toMatchObject({ kind: "server", status: 500 });
    await expect(
      client.syncNow(async () => {
        throw new TypeError("Failed to fetch");
      })
    ).rejects.toBeInstanceOf(TypeError);
    expect(syncErrorKind(new TypeError("Failed to fetch"))).toBe("offline");
    await expect(keysFromPairingCode("not a code!!")).rejects.toMatchObject({ kind: "badCode" });
    await expect(keysFromPairingCode("aGVsbG8")).rejects.toMatchObject({ kind: "badCode" });
  });
});

describe("money-audit critical fixes", () => {
  it("applyMaterialized accepts a tomorrow entry (clock skew cannot poison sync)", async () => {
    const { applyMaterialized, initialOps } = await import("../src/sync/sync");
    const future = state({
      entries: [{ walaId: "doodh1", date: "2026-12-20", status: "aaya", qtyMilli: 2000, ratePaisa: 22000 }]
    });
    const m = materialize(initialOps(future, "phone", [1000, 0]));
    const applied = applyMaterialized(state(), m, "2026-12-19");
    expect(applied.entries).toHaveLength(1);
  });

  it("join with register:false fails on unknown household instead of creating one", async () => {
    const keys = await generateHouseholdKeys();
    const client = new SyncClient(mem(), { baseUrl: "https://relay.test", keys }, false);
    const notFound = async () => new Response("no", { status: 401 });
    await expect(client.syncNow(notFound, { register: false })).rejects.toMatchObject({
      kind: "pairingMismatch"
    });
  });

  it("per-key heads: unrelated edit does not supersede a conflicted money record", async () => {
    const { findConflicts, makeOp } = await import("../src/sync/sync");
    const storage = mem();
    const keys = await generateHouseholdKeys();
    const client = new SyncClient(storage, { baseUrl: "https://relay.test", keys }, false);
    const m1 = makeOp("a", [1000, 0], [], "money", "money:m1", { id: "m1", amountPaisa: 10000 });
    const m2 = makeOp("b", [1000, 0], [], "money", "money:m1", { id: "m1", amountPaisa: 20000 });
    client.enqueue([m1, m2]);
    expect(findConflicts(client.log())).toHaveLength(1);
    expect(client.heads("wala:doodh1")).toEqual([]);
    expect(client.heads("money:m1").sort()).toEqual([m1.id, m2.id].sort());
  });

  it("open fixed pause counts lived days only, closed planned counts full", () => {
    const fixed = wala({
      id: "cable1",
      preset: "cable",
      rateType: "fixed",
      rateHistory: [{ from: "2026-12-01", ratePaisa: 310000 }],
      pauses: [{ from: "2026-12-19" }]
    });
    const bill = computeBill(state({ walay: [fixed] }), "cable1", "2026-12", "2026-12-19")!;
    expect(bill.fixedPausedDays).toBe(1);
    expect(bill.fixedPaisa).toBeGreaterThan(290000);
  });
});
