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
