import { describe, expect, it } from "vitest";
import { computeBill } from "../src/domain/bill";
import type { AppState, Wala } from "../src/domain/types";
import {
  SyncClient,
  decryptOp,
  diffToOps,
  encryptOp,
  generateHouseholdKeys,
  genesisOp,
  keysFromPairingCode,
  materialize,
  mergeOps,
  possibleDuplicateMoney,
  type SyncOp,
  type SyncStorage,
  type WireOp
} from "../src/sync/sync";

const wala: Wala = {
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
  sortOrder: 0
};
const baseState = (demoMode = false): AppState => ({
  version: 1,
  lang: "roman",
  demoMode,
  hideAmounts: false,
  onboarded: true,
  walay: [wala],
  entries: [{ walaId: "doodh1", date: "2026-12-18", status: "aaya", qtyMilli: 2000, ratePaisa: 22000 }],
  money: [],
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-18T00:00:00.000Z"
});
const memStorage = (): SyncStorage => {
  const map = new Map<string, string>();
  return { get: (k) => map.get(k) ?? null, set: (k, v) => void map.set(k, v) };
};

/** In-memory relay with the same semantics as worker/sync-worker.ts:
 *  ciphertext only, INSERT OR IGNORE idempotency, seq cursor, auth. */
function fakeRelay() {
  const households = new Map<string, string>();
  const ops: { seq: number; householdId: string; wire: WireOp }[] = [];
  let seq = 0;
  const fetchFn = async (url: string, init?: RequestInit): Promise<Response> => {
    const u = new URL(url);
    const token = String((init?.headers as Record<string, string>)?.authorization ?? "").replace("Bearer ", "");
    if (u.pathname === "/v1/households") {
      const body = JSON.parse(String(init?.body)) as { householdId: string; authToken: string };
      if (households.has(body.householdId) && households.get(body.householdId) !== body.authToken) {
        return new Response("conflict", { status: 409 });
      }
      households.set(body.householdId, body.authToken);
      return Response.json({ ok: true });
    }
    const householdId = u.searchParams.get("householdId") ?? (JSON.parse(String(init?.body ?? "{}")) as { householdId?: string }).householdId ?? "";
    if (households.get(householdId) !== token) return new Response("unauthorized", { status: 401 });
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body)) as { ops: WireOp[] };
      for (const wire of body.ops) {
        if (!ops.some((o) => o.householdId === householdId && o.wire.id === wire.id)) {
          ops.push({ seq: ++seq, householdId, wire });
        }
      }
      return Response.json({ ok: true });
    }
    const after = Number(u.searchParams.get("after") ?? "0");
    const mine = ops.filter((o) => o.householdId === householdId && o.seq > after);
    return Response.json({ ops: mine.map((o) => o.wire), cursor: mine.length ? mine[mine.length - 1]!.seq : after });
  };
  return { fetchFn, ops };
}

async function twoDevices() {
  const keys = await generateHouseholdKeys();
  const relay = fakeRelay();
  await relay.fetchFn("https://relay.test/v1/households", {
    method: "POST",
    body: JSON.stringify({ householdId: keys.householdId, authToken: keys.authToken })
  });
  const config = { baseUrl: "https://relay.test", keys };
  const phone = new SyncClient(memStorage(), config, false);
  const laptop = new SyncClient(memStorage(), config, false);
  phone.enqueue([genesisOp(baseState(), "phone", [1000, 0])]);
  await phone.syncNow(relay.fetchFn);
  await laptop.syncNow(relay.fetchFn);
  return { keys, relay, phone, laptop };
}

const billOf = (ops: SyncOp[]) => {
  const m = materialize(ops);
  const state: AppState = { ...baseState(), walay: m.walay, entries: m.entries, money: m.money };
  return { m, bill: computeBill(state, "doodh1", "2026-12", "2026-12-19") };
};

describe("optional sync", () => {
  it("demo never syncs, at every entry point", async () => {
    expect(() => genesisOp(baseState(true), "phone", [1, 0])).toThrow("Demo");
    expect(() => diffToOps(baseState(true), baseState(), "phone", [1, 0], [])).toThrow("Demo");
    const demo = new SyncClient(memStorage(), null, true);
    expect(() => demo.enqueue([])).toThrow("Demo");
    await expect(demo.syncNow()).rejects.toThrow("Demo");
  });

  it("two devices edit offline, reconnect in opposite orders, same records and baqi", async () => {
    const { relay, phone, laptop } = await twoDevices();
    // Offline on both: phone marks 19th aaya + records a payment;
    // laptop marks 17th nagha. Distinct records must union.
    const phoneNext: AppState = {
      ...baseState(),
      entries: [
        ...baseState().entries,
        { walaId: "doodh1", date: "2026-12-19", status: "aaya", qtyMilli: 2000, ratePaisa: 22000 }
      ],
      money: [{ id: "pay1", walaId: "doodh1", date: "2026-12-19", appliesToMonth: "2026-12", kind: "payment", amountPaisa: 44000 }]
    };
    phone.enqueue(diffToOps(baseState(), phoneNext, "phone", [2000, 0], phone.heads()));
    const laptopNext: AppState = {
      ...baseState(),
      entries: [...baseState().entries, { walaId: "doodh1", date: "2026-12-17", status: "nagha" }]
    };
    laptop.enqueue(diffToOps(baseState(), laptopNext, "laptop", [1900, 0], laptop.heads()));
    expect(phone.pending().length).toBeGreaterThan(0);

    // Laptop reconnects first, then phone, then both pull again.
    await laptop.syncNow(relay.fetchFn);
    await phone.syncNow(relay.fetchFn);
    await laptop.syncNow(relay.fetchFn);

    const a = billOf(phone.log());
    const b = billOf(laptop.log());
    expect(a.m.conflicts).toEqual([]);
    expect(a.m.entries).toHaveLength(3);
    expect(a.m.money).toHaveLength(1);
    expect(a.bill?.baqiPaisa).toBe(b.bill?.baqiPaisa);
    // 2 aaya days x Rs 440 = Rs 880 kul, Rs 440 diye, baqi Rs 440.
    expect(a.bill?.baqiPaisa).toBe(44000);
  });

  it("same day aaya vs nagha offline: conflict preserved, provisional, nothing dropped", async () => {
    const { relay, phone, laptop } = await twoDevices();
    const aaya: AppState = {
      ...baseState(),
      entries: [...baseState().entries, { walaId: "doodh1", date: "2026-12-19", status: "aaya", qtyMilli: 2000, ratePaisa: 22000 }]
    };
    const nagha: AppState = {
      ...baseState(),
      entries: [...baseState().entries, { walaId: "doodh1", date: "2026-12-19", status: "nagha" }]
    };
    phone.enqueue(diffToOps(baseState(), aaya, "phone", [2000, 0], phone.heads()));
    laptop.enqueue(diffToOps(baseState(), nagha, "laptop", [2000, 0], laptop.heads()));
    await phone.syncNow(relay.fetchFn);
    await laptop.syncNow(relay.fetchFn);
    await phone.syncNow(relay.fetchFn);

    for (const client of [phone, laptop]) {
      const m = materialize(client.log());
      expect(m.provisional).toBe(true);
      expect(m.conflicts).toHaveLength(1);
      expect(m.conflicts[0]!.key).toBe("day:doodh1|2026-12-19");
      expect(m.conflicts[0]!.ops).toHaveLength(2);
    }
    // Same provisional bill on both devices.
    expect(billOf(phone.log()).bill?.baqiPaisa).toBe(billOf(laptop.log()).bill?.baqiPaisa);
  });

  it("retrying a push never duplicates a payment; duplicate-looking payments kept and warned", async () => {
    const { relay, phone, laptop } = await twoDevices();
    const pay = (id: string): AppState => ({
      ...baseState(),
      money: [{ id, walaId: "doodh1", date: "2026-12-19", appliesToMonth: "2026-12", kind: "payment", amountPaisa: 44000 }]
    });
    phone.enqueue(diffToOps(baseState(), pay("pay1"), "phone", [2000, 0], phone.heads()));
    await phone.syncNow(relay.fetchFn);
    await phone.syncNow(relay.fetchFn); // retry: outbox empty, relay dedupes anyway
    laptop.enqueue(diffToOps(baseState(), pay("pay2"), "laptop", [2100, 0], laptop.heads()));
    await laptop.syncNow(relay.fetchFn);
    await phone.syncNow(relay.fetchFn);
    const m = materialize(phone.log());
    expect(m.money.map((x) => x.id).sort()).toEqual(["pay1", "pay2"]);
    expect(possibleDuplicateMoney(m.money)).toHaveLength(1);
  });

  it("relay only ever sees ciphertext; wrong pairing code cannot decrypt", async () => {
    const { keys, relay, phone } = await twoDevices();
    expect(relay.ops.length).toBeGreaterThan(0);
    for (const { wire } of relay.ops) {
      expect(wire.ciphertext).not.toContain("Doodh");
      expect(wire.ciphertext).not.toContain("doodh1");
    }
    const other = await generateHouseholdKeys();
    await expect(decryptOp(relay.ops[0]!.wire, other)).rejects.toThrow();
    const op = phone.log()[0]!;
    const roundtrip = await decryptOp(await encryptOp(op, keys), keys);
    expect(roundtrip).toEqual(op);
    // Pairing code alone re-derives the same household + auth.
    expect(await keysFromPairingCode(keys.pairingCode)).toEqual(keys);
  });

  it("merge is idempotent and order-free; money void is a tombstone", () => {
    const genesis = genesisOp(baseState(), "phone", [1000, 0]);
    const withPay: AppState = {
      ...baseState(),
      money: [{ id: "pay1", walaId: "doodh1", date: "2026-12-19", appliesToMonth: "2026-12", kind: "payment", amountPaisa: 10000 }]
    };
    const add = diffToOps(baseState(), withPay, "phone", [2000, 0], [genesis.id]);
    const voidOps = diffToOps(withPay, baseState(), "laptop", [3000, 0], [genesis.id, ...add.map((o) => o.id)]);
    const all = mergeOps([genesis, ...add], voidOps);
    expect(mergeOps(all, all)).toEqual(all);
    expect(mergeOps([...all].reverse(), [])).toEqual(all);
    expect(materialize(all).money).toEqual([]);
    expect(materialize(all).conflicts).toEqual([]);
  });
});
