import { describe, expect, it } from "vitest";
import { baqiList } from "../src/domain/bill";

describe("operator nazara baqi list", () => {
  it("sorts nonzero baqi largest first and totals only positive baqi", () => {
    const r = baqiList([
      { walaId: "b", baqiPaisa: -500, sent: false, closed: false },
      { walaId: "a", baqiPaisa: 1200, sent: true, closed: false },
      { walaId: "c", baqiPaisa: 0, sent: false, closed: true },
      { walaId: "d", baqiPaisa: 3000, sent: false, closed: true }
    ]);
    expect(r.rows.map((x) => x.walaId)).toEqual(["d", "a", "b"]);
    expect(r.totalPositivePaisa).toBe(4200);
  });
});

import { buildOperatorSeed, confirmRoute, moveHouse, operatorTotals, routeHouses } from "../src/domain/operator";
import { validateState } from "../src/domain/validate";

describe("operator system", () => {
  const today = "2026-12-20";
  it("demo seed validates, houses in route order with addresses", () => {
    const s = buildOperatorSeed(today);
    expect(validateState(JSON.parse(JSON.stringify(s)), today).ok).toBe(true);
    expect(routeHouses(s).map((w) => w.id)).toEqual(["op-ghar-1", "op-ghar-2", "op-ghar-3", "op-ghar-4", "op-ghar-5", "op-ghar-6"]);
    expect(routeHouses(s).every((w) => w.address)).toBe(true);
    expect(s.demoMode).toBe(true);
  });
  it("totals reconcile: baqi = pichla + kul - katauti - diye per house", () => {
    const s = buildOperatorSeed(today);
    const t = operatorTotals(s, "2026-12", today);
    let baqi = 0;
    for (const b of t.bills.values()) {
      expect(b.baqiPaisa).toBe(b.pichlaBaqiPaisa + b.kulPaisa - b.katautiPaisa - b.diyePaisa);
      expect(b.aayaDays + b.naghaDays + b.khaliDays + b.pendingDays).toBe(b.scheduledDays);
      baqi += b.baqiPaisa;
    }
    expect(t.baqiPaisa).toBe(baqi);
    expect(t.positiveBaqiPaisa).toBeGreaterThan(0);
    expect(t.diyePaisa).toBe(300000); // advance only, current month
  });
  it("confirmRoute fills scheduled houses once, idempotent, skips fixed", () => {
    const s = buildOperatorSeed(today);
    const once = confirmRoute(s, today);
    const twice = confirmRoute(once, today);
    expect(twice.entries.length).toBe(once.entries.length);
    expect(once.entries.some((e) => e.walaId === "op-ghar-6" && e.date === today)).toBe(false);
    expect(once.entries.filter((e) => e.date === today).length).toBeGreaterThan(0);
  });
  it("moveHouse swaps route order and clamps at ends", () => {
    const s = buildOperatorSeed(today);
    expect(routeHouses(moveHouse(s, "op-ghar-1", -1))[0]!.id).toBe("op-ghar-1");
    expect(
      routeHouses(moveHouse(s, "op-ghar-1", 1))
        .map((w) => w.id)
        .slice(0, 2)
    ).toEqual(["op-ghar-2", "op-ghar-1"]);
  });
  it("payment reduces baqi exactly; month band roundtrips validation", () => {
    const s = buildOperatorSeed(today);
    const before = operatorTotals(s, "2026-12", today).bills.get("op-ghar-1")!.baqiPaisa;
    const paid = {
      ...s,
      money: [
        ...s.money,
        { id: "op-test-pay", walaId: "op-ghar-1", date: today, appliesToMonth: "2026-12", kind: "payment" as const, amountPaisa: 100000 }
      ]
    };
    expect(operatorTotals(paid, "2026-12", today).bills.get("op-ghar-1")!.baqiPaisa).toBe(before - 100000);
    const banded = { ...paid, walay: paid.walay.map((w) => ({ ...w, closedMonths: ["2026-12"] })) };
    expect(validateState(JSON.parse(JSON.stringify(banded)), today).ok).toBe(true);
  });
});

import { changeHouseRate, deleteMoney, editHouse, markSent, OPERATOR_CAPS, operatorShareBlock } from "../src/domain/operator";
import { archivedWala } from "../src/domain/bill";

describe("operator S1/S2 fixes", () => {
  it("seed validates when prevMonth is a 28-day February (no Feb 29 money date)", () => {
    for (const day of ["2027-03-01", "2027-03-15", "2028-03-15", "2027-02-28"]) {
      const s = buildOperatorSeed(day);
      expect(validateState(JSON.parse(JSON.stringify(s)), day).ok).toBe(true);
      for (const m of s.money) expect(m.date).not.toBe("2027-02-29");
    }
    const feb = buildOperatorSeed("2027-03-15");
    expect(feb.money.find((m) => m.id === "op-pay-3")!.date).toBe("2027-02-28");
  });

  it("moveHouse skips archived houses and breaks equal sortOrders", () => {
    const s = buildOperatorSeed("2026-12-20");
    const withArchived = {
      ...s,
      walay: s.walay.map((w) =>
        w.id === "op-ghar-2" ? { ...archivedWala(w, "2026-12-20"), sortOrder: 2 } : w.id === "op-ghar-3" ? { ...w, sortOrder: 2 } : w
      )
    };
    // Route is 1,3(equal order),4,5,6 — moving ghar-1 down must
    // visibly swap it with ghar-3, not with archived ghar-2.
    const moved = moveHouse(withArchived, "op-ghar-1", 1);
    expect(
      routeHouses(moved)
        .map((w) => w.id)
        .slice(0, 2)
    ).toEqual(["op-ghar-3", "op-ghar-1"]);
    expect(routeHouses(moved).map((w) => w.sortOrder)).toEqual([1, 2, 3, 4, 5]);
    expect(moved.walay.find((w) => w.id === "op-ghar-2")!.sortOrder).toBe(2);
  });

  it("totals exclude archived houses but report their baqi separately", () => {
    const s = buildOperatorSeed("2026-12-20");
    const before = operatorTotals(s, "2026-12", "2026-12-20");
    const archived = { ...s, walay: s.walay.map((w) => (w.id === "op-ghar-1" ? archivedWala(w, "2026-12-20") : w)) };
    const after = operatorTotals(archived, "2026-12", "2026-12-20");
    const ghar1 = before.bills.get("op-ghar-1")!;
    expect(after.houses).toBe(before.houses - 1);
    expect(after.archivedHouses).toBe(1);
    expect(after.baqiPaisa).toBe(before.baqiPaisa - ghar1.baqiPaisa);
    expect(after.diyePaisa).toBe(before.diyePaisa - ghar1.diyePaisa);
    expect(after.archivedBaqiPaisa).toBe(after.bills.get("op-ghar-1")!.baqiPaisa);
    expect(after.archivedPositiveBaqiPaisa).toBe(Math.max(0, after.archivedBaqiPaisa));
  });

  it("deleteMoney removes exactly one record", () => {
    const s = buildOperatorSeed("2026-12-20");
    const id = s.money[0]!.id;
    const next = deleteMoney(s, id);
    expect(next.money.length).toBe(s.money.length - 1);
    expect(next.money.some((m) => m.id === id)).toBe(false);
    expect(deleteMoney(s, "nope")).toBe(s);
  });

  it("changeHouseRate replaces same-day point, snapshots entries, refuses bad dates/caps", () => {
    const s = buildOperatorSeed("2026-12-20");
    const rated = changeHouseRate(s, "op-ghar-1", 24000, "2026-12-10", "2026-12-20")!;
    expect(rated.walay[0]!.rateHistory).toEqual([
      { from: "2026-11-01", ratePaisa: 22000 },
      { from: "2026-12-10", ratePaisa: 24000 }
    ]);
    const aaya = rated.entries.filter((e) => e.walaId === "op-ghar-1" && e.status === "aaya");
    expect(aaya.filter((e) => e.date >= "2026-12-10").every((e) => e.ratePaisa === 24000)).toBe(true);
    expect(aaya.filter((e) => e.date < "2026-12-10").every((e) => e.ratePaisa === 22000)).toBe(true);
    const again = changeHouseRate(rated, "op-ghar-1", 25000, "2026-12-10", "2026-12-20")!;
    expect(again.walay[0]!.rateHistory.length).toBe(2);
    expect(again.walay[0]!.rateHistory[1]!.ratePaisa).toBe(25000);
    expect(changeHouseRate(s, "op-ghar-1", 24000, "2026-12-21", "2026-12-20")).toBeNull();
    expect(changeHouseRate(s, "op-ghar-1", 24000, "2026-10-31", "2026-12-20")).toBeNull();
    expect(changeHouseRate(s, "op-ghar-1", OPERATOR_CAPS.ratePaisa + 1, "2026-12-10", "2026-12-20")).toBeNull();
    expect(validateState(JSON.parse(JSON.stringify(again)), "2026-12-20").ok).toBe(true);
  });

  it("editHouse trims/caps fields, clears address/whatsapp, refuses bad qty", () => {
    const s = buildOperatorSeed("2026-12-20");
    const edited = editHouse(s, "op-ghar-1", { name: `  ${"A".repeat(100)}  `, defaultQtyMilli: 2500 })!;
    expect(edited.walay[0]!.name.length).toBe(OPERATOR_CAPS.name);
    expect(edited.walay[0]!.address).toBeUndefined();
    expect(edited.walay[0]!.defaultQtyMilli).toBe(2500);
    expect(editHouse(s, "op-ghar-1", { name: "  ", defaultQtyMilli: 1000 })).toBeNull();
    expect(editHouse(s, "op-ghar-1", { name: "X", defaultQtyMilli: OPERATOR_CAPS.qtyMilli + 1 })).toBeNull();
  });

  it("markSent dedupes and caps; share block guards future/before-start", () => {
    const s = buildOperatorSeed("2026-12-20");
    const many = {
      ...s,
      walay: s.walay.map((w) => ({ ...w, sentMonths: Array.from({ length: 240 }, (_, i) => `20${String(i % 100).padStart(2, "0")}-01`) }))
    };
    const marked = markSent(markSent(many, "op-ghar-1", "2026-12"), "op-ghar-1", "2026-12");
    expect(marked.walay[0]!.sentMonths.length).toBe(OPERATOR_CAPS.sentMonths);
    expect(marked.walay[0]!.sentMonths.filter((m) => m === "2026-12").length).toBe(1);
    const w = s.walay[0]!;
    expect(operatorShareBlock(w, "2027-01", "2026-12-20")).toBe("future");
    expect(operatorShareBlock(w, "2026-10", "2026-12-20")).toBe("beforeStart");
    expect(operatorShareBlock(w, "2026-12", "2026-12-20")).toBeNull();
  });

  it("confirmRoute respects the entries cap", () => {
    const s = buildOperatorSeed("2026-12-20");
    const full = {
      ...s,
      entries: Array.from({ length: OPERATOR_CAPS.entries }, (_, i) => ({
        walaId: "op-ghar-1",
        date: `20${String(i % 90).padStart(2, "0")}-01-01`,
        status: "nagha" as const
      }))
    };
    expect(confirmRoute(full, "2026-12-20").entries.length).toBe(OPERATOR_CAPS.entries);
  });
});
