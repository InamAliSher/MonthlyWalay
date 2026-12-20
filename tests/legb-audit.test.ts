import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { archivedWala, computeBill, fillBlankEntries, pausedWala, restoredWala } from "../src/domain/bill";
import { mergeStates } from "../src/domain/merge";
import { milao } from "../src/domain/milao";
import { changeHouseRate, editHouse, markSent, routeLoad } from "../src/domain/operator";
import { buildSeed, reseedIfStaleDemo } from "../src/domain/seed";
import { billText } from "../src/domain/share";
import { salvageState, validateState } from "../src/domain/validate";
import type { AppState, MoneyEntry, Wala } from "../src/domain/types";
import {
  SyncClient,
  SyncError,
  findConflicts,
  generateHouseholdKeys,
  isSyncOp,
  materialize,
  preSyncUnionOps,
  type SyncOp,
  type SyncStorage
} from "../src/sync/sync";

const wala = (p: Partial<Wala> = {}): Wala => ({
  id: "w1",
  preset: "doodh",
  name: "Doodh wala",
  rateType: "perUnit",
  unitLabel: "litre",
  rateHistory: [{ from: "2026-11-01", ratePaisa: 22000 }],
  defaultQtyMilli: 2000,
  qtyStepMilli: 500,
  schedule: [0, 1, 2, 3, 4, 5, 6],
  scheduleHistory: [],
  startDate: "2026-11-01",
  sentMonths: [],
  sortOrder: 1,
  ...p
});
const state = (p: Partial<AppState> = {}): AppState => ({
  version: 1,
  lang: "roman",
  demoMode: false,
  hideAmounts: false,
  onboarded: true,
  walay: [wala()],
  entries: [],
  money: [],
  createdAt: "2026-11-01T00:00:00Z",
  updatedAt: "2026-11-01T00:00:00Z",
  ...p
});
const payment = (p: Partial<MoneyEntry> = {}): MoneyEntry => ({
  id: "m1",
  walaId: "w1",
  date: "2026-12-01",
  appliesToMonth: "2026-12",
  kind: "payment",
  amountPaisa: 50000,
  ...p
});
const op = (p: Partial<SyncOp>): SyncOp => ({
  id: "o1",
  deviceId: "d1",
  hlc: [1000, 0],
  parents: [],
  kind: "money",
  key: "money:m1",
  payload: payment(),
  ...p
});

describe("leg B sync op integrity", () => {
  it("self-parent and parent-cycle money ops conflict instead of vanishing", () => {
    const self = op({ id: "o1", parents: ["o1"] });
    expect(materialize([self]).money).toHaveLength(1);
    const a = op({ id: "o1", parents: ["o2"] });
    const b = op({ id: "o2", parents: ["o1"], hlc: [2000, 0], payload: payment({ amountPaisa: 60000 }) });
    const m = materialize([a, b]);
    expect(m.money).toHaveLength(1);
    expect(m.conflicts).toHaveLength(1);
    expect(m.provisional).toBe(true);
    expect(findConflicts([a, b])[0]!.ops).toHaveLength(2);
  });

  it("long same-key edit chain materializes in linear time", () => {
    const ops = [...Array(5000)].map((_, i) =>
      op({ id: `o${i}`, hlc: [1000 + i, 0], parents: i ? [`o${i - 1}`] : [], payload: payment({ amountPaisa: i + 1 }) })
    );
    const t0 = Date.now();
    expect(materialize(ops).money[0]!.amountPaisa).toBe(5000);
    expect(Date.now() - t0).toBeLessThan(2000);
  });

  it("key/payload identity mismatch is refused before the log", () => {
    expect(isSyncOp(op({}))).toBe(true);
    expect(isSyncOp(op({ key: "money:fake" }))).toBe(false);
    expect(isSyncOp(op({ kind: "moneyVoid", payload: { id: "other" } }))).toBe(false);
    expect(isSyncOp(op({ kind: "wala", key: "wala:w1", payload: wala({ id: "w2" }) }))).toBe(false);
    expect(isSyncOp(op({ kind: "day", key: "day:w1|2026-12-01", payload: { walaId: "w1", date: "2026-12-02", status: "aaya" } }))).toBe(
      false
    );
    expect(isSyncOp(op({ kind: "settings", key: "settings", payload: { billingStartDay: "10" } }))).toBe(false);
    expect(isSyncOp(op({ parents: ["o1"] }))).toBe(false);
    const genesisDup = op({
      kind: "genesis",
      key: "genesis",
      payload: { walay: [wala()], entries: [], money: [payment(), payment({ amountPaisa: 999 })] }
    });
    expect(isSyncOp(genesisDup)).toBe(false);
  });

  it("corrupt local sync storage is a named error, corrupt cursor re-pulls", async () => {
    const map = new Map<string, string>([["mw-sync-log", "{nope"]]);
    const storage: SyncStorage = { get: (k) => map.get(k) ?? null, set: (k, v) => void map.set(k, v) };
    const client = new SyncClient(storage, null, false);
    expect(() => client.log()).toThrow(SyncError);
    try {
      client.log();
    } catch (e) {
      expect((e as SyncError).kind).toBe("invalidData");
    }
  });

  it("deleted server household is not resurrected partial by a synced device", async () => {
    const keys = await generateHouseholdKeys();
    const map = new Map<string, string>();
    const storage: SyncStorage = { get: (k) => map.get(k) ?? null, set: (k, v) => void map.set(k, v) };
    const client = new SyncClient(storage, { baseUrl: "https://relay.test", keys }, false);
    client.enqueue([op({})]);
    // Simulate the op having been acknowledged: outbox empty, log kept.
    map.set("mw-sync-outbox", "[]");
    let registerCalls = 0;
    const fetchFn = async (url: string) => {
      if (url.includes("/v1/households")) registerCalls += 1;
      return new Response("unauthorized", { status: 401 });
    };
    await expect(client.syncNow(fetchFn as never)).rejects.toThrow(SyncError);
    expect(registerCalls).toBe(0);
  });
});

describe("leg B pre-sync union", () => {
  const remoteOf = (s: AppState) =>
    materialize([op({ id: "g", kind: "genesis", key: "genesis", payload: { walay: s.walay, entries: s.entries, money: s.money } })]);

  it("payment deleted before first sync tombstones cleanly, never resurrects", () => {
    const initial = state({ money: [payment()] });
    const local = state({ money: [] });
    const ops = preSyncUnionOps(local, remoteOf(initial), initial, "d1", [5000, 0], () => ["remote-head"]);
    expect(ops).toHaveLength(1);
    expect(ops[0]!.kind).toBe("moneyVoid");
    expect(ops[0]!.parents).toEqual(["remote-head"]);
  });

  it("delete against a concurrently changed payment conflicts instead of winning", () => {
    const initial = state({ money: [payment()] });
    const remote = remoteOf(state({ money: [payment({ amountPaisa: 70000 })] }));
    const ops = preSyncUnionOps(state({ money: [] }), remote, initial, "d1", [5000, 0], () => ["remote-head"]);
    expect(ops).toHaveLength(1);
    expect(ops[0]!.parents).toEqual([]);
  });

  it("edit before first sync parents on the unchanged remote head", () => {
    const initial = state({ money: [payment()] });
    const local = state({ money: [payment({ amountPaisa: 55000 })] });
    const ops = preSyncUnionOps(local, remoteOf(initial), initial, "d1", [5000, 0], () => ["remote-head"]);
    expect(ops).toHaveLength(1);
    expect(ops[0]!.parents).toEqual(["remote-head"]);
  });

  it("join never tombstones remote records the joiner had not seen", () => {
    const remote = remoteOf(state({ money: [payment()] }));
    const ops = preSyncUnionOps(state({ walay: [], money: [] }), remote, null, "d1", [5000, 0], () => []);
    expect(ops).toHaveLength(0);
  });

  it("household name cleared before first sync stays cleared", () => {
    const initial = state({ householdName: "Ghar" });
    const remote = { ...remoteOf(initial), householdName: "Ghar" };
    const ops = preSyncUnionOps(state({ householdName: "" }), remote, initial, "d1", [5000, 0], () => ["settings-head"]);
    expect(ops).toHaveLength(1);
    expect(ops[0]!.kind).toBe("settings");
    expect(ops[0]!.payload).toEqual({});
  });
});

describe("leg B cross-tab merge", () => {
  it("rate points, schedule points and pauses added in both tabs all survive", () => {
    const base = state();
    const local = state({
      walay: [
        wala({
          rateHistory: [
            { from: "2026-11-01", ratePaisa: 22000 },
            { from: "2026-12-05", ratePaisa: 23000 }
          ],
          pauses: [{ from: "2026-12-05", to: "2026-12-06" }]
        })
      ],
      updatedAt: "2026-12-03T00:00:00Z"
    });
    const remote = state({
      walay: [
        wala({
          rateHistory: [
            { from: "2026-11-01", ratePaisa: 22000 },
            { from: "2026-12-20", ratePaisa: 24000 }
          ],
          pauses: [{ from: "2026-12-20", to: "2026-12-21" }]
        })
      ],
      updatedAt: "2026-12-02T00:00:00Z"
    });
    const merged = mergeStates(base, local, remote);
    expect(merged.walay[0]!.rateHistory.map((r) => r.from)).toEqual(["2026-11-01", "2026-12-05", "2026-12-20"]);
    expect(merged.walay[0]!.pauses).toEqual([
      { from: "2026-12-05", to: "2026-12-06" },
      { from: "2026-12-20", to: "2026-12-21" }
    ]);
    expect(validateState(merged).ok).toBe(true);
  });

  it("wala deleted in one tab, payment added in the other: money survives", () => {
    const base = state();
    const local = state({ walay: [], updatedAt: "2026-12-02T00:00:00Z" });
    const remote = state({ money: [payment()], updatedAt: "2026-12-01T00:00:00Z" });
    const merged = mergeStates(base, local, remote);
    expect(merged.money).toHaveLength(1);
    expect(merged.walay.map((w) => w.id)).toEqual(["w1"]);
    expect(computeBill(merged, "w1", "2026-12", "2026-12-20")!.diyePaisa).toBe(50000);
  });
});

describe("leg B bill guards", () => {
  it("archive/restore are idempotent and cannot move the gap", () => {
    const archived = archivedWala(wala(), "2026-12-10");
    expect(archivedWala(archived, "2027-02-10")).toBe(archived);
    const active = wala();
    expect(restoredWala(active, "2026-12-20")).toBe(active);
    expect(restoredWala(archived, "2026-12-09")).toBe(archived);
    expect(pausedWala(wala(), "2026-02-30")).toEqual(wala());
    expect(pausedWala(wala(), "2026-10-01")).toEqual(wala());
  });

  it("fill-blank dedupes and refuses off-schedule dates", () => {
    const s = state({ walay: [wala({ schedule: [1] })] }); // Mondays only; 2026-12-07 is Monday
    const out = fillBlankEntries(s, s.walay[0]!, ["2026-12-07", "2026-12-07", "2026-12-08", "2026-10-05", "nope"]);
    expect(out.map((e) => e.date)).toEqual(["2026-12-07"]);
  });

  it("milao old-rate candidate uses daily rounding and matches exactly", () => {
    const w = wala({
      rateHistory: [
        { from: "2026-12-01", ratePaisa: 3333 },
        { from: "2026-12-16", ratePaisa: 4444 }
      ],
      startDate: "2026-12-01",
      defaultQtyMilli: 1500
    });
    const entries = [...Array(30)].map((_, i) => ({
      walaId: "w1",
      date: `2026-12-${String(i + 1).padStart(2, "0")}`,
      status: "aaya" as const,
      qtyMilli: 1500,
      ratePaisa: i < 15 ? 3333 : 4444
    }));
    const s = state({ walay: [w], entries });
    // Wala charged all 30 days at the old rate, daily-rounded:
    // 1.5 x Rs 33.33 = Rs 49.995 -> Rs 50.00 a day.
    const r = milao(s, "w1", "2026-12", "2026-12-31", 150000)!;
    expect(r.exact).toBe(true);
    expect(r.parts).toEqual([{ kind: "oldRate", amountPaisa: -24990 }]);
  });
});

describe("leg B operator/share/seed guards", () => {
  it("operator edits cannot write a state the next load rejects", () => {
    const seed = buildSeed("2026-12-20");
    expect(editHouse(seed, "demo-doodh", { name: "X", defaultQtyMilli: 2000, whatsapp: "not-a-number" })).toBeNull();
    const edited = editHouse(seed, "demo-doodh", { name: "X", defaultQtyMilli: 2000, whatsapp: "0300 1234567" })!;
    expect(edited.walay[0]!.whatsapp).toBe("923001234567");
    expect(validateState(edited).ok).toBe(true);
    expect(changeHouseRate(seed, "demo-doodh", 24000, "2026-11-31", "2026-12-20")).toBeNull();
    expect(markSent(seed, "demo-doodh", "2026-13")).toBe(seed);
  });

  it("route load counts a confirmed aaya inside a pause", () => {
    const s = state({
      walay: [wala({ pauses: [{ from: "2026-12-01", to: "2026-12-31" }] })],
      entries: [{ walaId: "w1", date: "2026-12-02", status: "aaya", qtyMilli: 3000, ratePaisa: 22000 }]
    });
    expect(routeLoad(s, "2026-12-02")).toEqual([{ unitLabel: "litre", qtyMilli: 3000 }]);
  });

  it("hidden-amount bill text does not leak the money note", () => {
    const s = state({ money: [payment({ note: "5000 cash diya" })] });
    const bill = computeBill(s, "w1", "2026-12", "2026-12-20")!;
    const hidden = billText(s.walay[0]!, bill, "roman", true, "2026-12-20", s.money);
    expect(hidden).not.toContain("5000");
    expect(billText(s.walay[0]!, bill, "roman", false, "2026-12-20", s.money)).toContain("5000 cash diya");
  });

  it("stale demo reseed keeps the billing start day", () => {
    const seed = { ...buildSeed("2026-12-01"), billingStartDay: 10 };
    const reseeded = reseedIfStaleDemo(seed, "2026-12-20");
    expect(reseeded.seedStamp).toBe("2026-12-20");
    expect(reseeded.billingStartDay).toBe(10);
  });
});

describe("leg B salvage", () => {
  it("salvage kept/dropped matches per-record validation (fuzz)", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            walaId: fc.constantFrom("w1", "ghost"),
            date: fc.constantFrom("2026-12-01", "2026-12-02", "2026-02-30", "nope"),
            status: fc.constantFrom("aaya", "nagha", "x"),
            qtyMilli: fc.option(fc.integer({ min: -5, max: 20_000_000 }), { nil: undefined }),
            amountPaisa: fc.integer({ min: -100, max: 200_000_000 })
          }),
          { maxLength: 40 }
        ),
        (rows) => {
          const entries = rows.map((r) => ({ walaId: r.walaId, date: r.date, status: r.status, qtyMilli: r.qtyMilli }));
          const money = rows.map((r, i) => ({
            id: `m${i}`,
            walaId: r.walaId,
            date: "2026-12-01",
            appliesToMonth: "2026-12",
            kind: "payment",
            amountPaisa: r.amountPaisa
          }));
          const salvaged = salvageState({ ...state(), lang: "xx", entries, money })!;
          // Oracle: validateState per record against the kept wala.
          const seenDay = new Set<string>();
          let keptEntries = 0;
          for (const e of entries) {
            const probe = validateState({ ...state(), entries: [e], money: [] });
            const key = `${e.walaId}|${e.date}`;
            if (probe.ok && !seenDay.has(key)) {
              seenDay.add(key);
              keptEntries += 1;
            }
          }
          let keptMoney = 0;
          for (const m of money) if (validateState({ ...state(), entries: [], money: [m] }).ok) keptMoney += 1;
          return salvaged.keptEntries === keptEntries && salvaged.keptMoney === keptMoney && validateState(salvaged.state).ok;
        }
      ),
      { seed: 21, numRuns: 200 }
    );
  });

  it("near-cap corrupt salvage is linear, not a freeze", () => {
    const seed = buildSeed("2026-12-20");
    const walay = [...Array(100)].map((_, i) => ({
      ...seed.walay[0]!,
      id: `w${i}`,
      rateHistory: [...Array(240)].map((__, j) => ({
        from: `${2006 + Math.floor(j / 12)}-${String((j % 12) + 1).padStart(2, "0")}-01`,
        ratePaisa: 22000
      })),
      startDate: "2006-01-01"
    }));
    const entries = [...Array(50_000)].map((_, i) => ({
      walaId: `w${i % 100}`,
      date: `${2020 + Math.floor(i / 100 / 336)}-${String((Math.floor(i / 100) % 12) + 1).padStart(2, "0")}-${String((i % 28) + 1).padStart(2, "0")}`,
      status: "aaya" as const,
      qtyMilli: 2000,
      ratePaisa: 22000
    }));
    const money = [...Array(20_000)].map((_, i) => ({
      id: `m${i}`,
      walaId: `w${i % 100}`,
      date: "2026-12-01",
      appliesToMonth: "2026-12",
      kind: "payment" as const,
      amountPaisa: 1000
    }));
    const t0 = Date.now();
    const salvaged = salvageState({ ...seed, lang: "xx", walay, entries, money })!;
    expect(salvaged.keptMoney).toBe(20_000);
    expect(Date.now() - t0).toBeLessThan(10_000);
  });
});
