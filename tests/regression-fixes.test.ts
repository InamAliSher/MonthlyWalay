import { describe, expect, it } from "vitest";
import { archivedWala, computeBill, fillBlankEntries, restoredWala, scheduleEditedWala, toggledClosedMonths } from "../src/domain/bill";
import { mergeStates } from "../src/domain/merge";
import { milao, milaoPartKey, milaoText } from "../src/domain/milao";
import { parseClaimedToPaisa, parseQtyMilli, parseRateToPaisa, parseRsToPaisa } from "../src/domain/money";
import { buildSeed } from "../src/domain/seed";
import { validateState } from "../src/domain/validate";
import type { AppState } from "../src/domain/types";

const today = "2026-12-18";
const clone = () => JSON.parse(JSON.stringify(buildSeed(today))) as AppState;

describe("sat money fixes", () => {
  it("milao payment part labels with existing adaigi, never blank", () => {
    const seed = clone();
    const bill = computeBill(seed, "demo-akhbar", "2026-12", today)!;
    const r = milao(seed, "demo-akhbar", "2026-12", today, bill.baqiPaisa + bill.paymentPaisa)!;
    const part = r.parts.find((p) => p.kind === "payment")!;
    expect(milaoPartKey(part)).toBe("adaigi");
    expect(
      milaoText(
        seed.walay.find((w) => w.id === "demo-akhbar")!,
        "2026-12",
        r,
        "roman"
      )
    ).toContain("Adaigi");
  });

  it("cable archive-restore gap month charges nothing, no retrocharge", () => {
    const seed = clone();
    const cable = seed.walay.find((w) => w.id === "demo-cable")!;
    cable.startDate = "2026-11-01";
    cable.rateHistory = [{ from: "2026-11-01", ratePaisa: 150000 }];
    cable.schedule = [];
    cable.scheduleHistory = [];
    seed.money = seed.money.filter((m) => m.walaId !== "demo-cable");
    const archived = archivedWala(cable, "2026-12-10");
    const restored = restoredWala(archived, "2027-02-10");
    seed.walay = seed.walay.map((w) => (w.id === cable.id ? restored : w));
    expect(computeBill(seed, cable.id, "2026-12", "2027-02-20")?.fixedPaisa).toBe(150000);
    expect(computeBill(seed, cable.id, "2027-01", "2027-02-20")?.fixedPaisa).toBe(0);
    expect(computeBill(seed, cable.id, "2027-02", "2027-02-20")?.fixedPaisa).toBe(150000);
  });

  it("schedule edit while archived does not close the gap early", () => {
    const seed = clone();
    const kaam = seed.walay.find((w) => w.id === "demo-kaam")!;
    kaam.startDate = "2026-11-01";
    kaam.rateHistory = [{ from: "2026-11-01", ratePaisa: 2500000 }];
    kaam.scheduleHistory = [];
    seed.money = seed.money.filter((m) => m.walaId !== "demo-kaam");
    const archived = archivedWala(kaam, "2026-12-10");
    const edited = scheduleEditedWala(archived, [1, 2, 3], "2027-01-05");
    expect(edited.schedule).toEqual([1, 2, 3]);
    expect(edited.scheduleHistory).toEqual(archived.scheduleHistory);
    const restored = restoredWala(edited, "2027-02-10");
    seed.walay = seed.walay.map((w) => (w.id === kaam.id ? restored : w));
    expect(computeBill(seed, kaam.id, "2027-01", "2027-02-20")?.fixedPaisa).toBe(0);
  });

  it("milao pichla credit forgotten raises farq by the credit", () => {
    const seed = clone();
    seed.money = seed.money.filter((m) => m.walaId !== "demo-cable");
    seed.money.push({
      id: "over",
      walaId: "demo-cable",
      date: "2026-11-05",
      appliesToMonth: "2026-11",
      kind: "payment",
      amountPaisa: 200000
    });
    const bill = computeBill(seed, "demo-cable", "2026-12", today)!;
    expect(bill.pichlaBaqiPaisa).toBeLessThan(0);
    const r = milao(seed, "demo-cable", "2026-12", today, bill.baqiPaisa + Math.abs(bill.pichlaBaqiPaisa))!;
    expect(r.exact).toBe(true);
    const part = r.parts.find((p) => p.kind === "pichla")!;
    expect(part.amountPaisa).toBe(Math.abs(bill.pichlaBaqiPaisa));
    expect(milaoPartKey(part)).toBe("zyadaDiye");
  });

  it("import rejects future cash of every kind, advance included", () => {
    for (const kind of ["advance", "payment", "bonus", "deduction"] as const) {
      const seed = clone();
      seed.money.push({
        id: `future-${kind}`,
        walaId: "demo-doodh",
        date: "2026-12-28",
        appliesToMonth: "2027-01",
        kind,
        amountPaisa: 1000
      });
      expect(validateState(seed, today).ok).toBe(false);
    }
    const ok = clone();
    ok.money.push({
      id: "adv-today",
      walaId: "demo-doodh",
      date: today,
      appliesToMonth: "2027-01",
      kind: "advance",
      amountPaisa: 1000
    });
    expect(validateState(ok, today).ok).toBe(true);
  });

  it("band toggle never duplicates a closed month", () => {
    const wala = clone().walay[0]!;
    wala.closedMonths = ["2026-12"];
    expect(toggledClosedMonths(wala, "2026-12")).toEqual([]);
    wala.closedMonths = [];
    const once = toggledClosedMonths(wala, "2026-12");
    wala.closedMonths = once;
    expect(toggledClosedMonths(wala, "2026-11")).toEqual(["2026-11", "2026-12"]);
  });

  it("fixed milao candidates: new rate whole month and nagha deduction", () => {
    const seed = clone();
    const kaam = seed.walay.find((w) => w.id === "demo-kaam")!;
    kaam.rateHistory.push({ from: "2026-12-16", ratePaisa: 2700000 });
    seed.entries = seed.entries.filter((e) => !(e.walaId === "demo-kaam" && e.date === "2026-12-17"));
    seed.entries.push({ walaId: "demo-kaam", date: "2026-12-17", status: "nagha" });
    const bill = computeBill(seed, "demo-kaam", "2026-12", today)!;
    expect(bill.fixedPaisa).toBe(2500000);
    expect(bill.naghaDays).toBeGreaterThan(0);
    const probe = milao(seed, "demo-kaam", "2026-12", today, bill.baqiPaisa)!;
    const newRate = probe.candidates.find((c) => c.kind === "newRate")!;
    expect(newRate.amountPaisa).toBe(200000);
    const nagha = probe.candidates.find((c) => c.kind === "nagha")!;
    // Full-month denominator: Dec 2026 has 27 Mon-Sat routine days.
    expect(nagha.amountPaisa).toBe(-Math.round((bill.fixedPaisa * bill.naghaDays) / 27));
    const r = milao(seed, "demo-kaam", "2026-12", today, bill.baqiPaisa + nagha.amountPaisa)!;
    expect(r.exact).toBe(true);
  });

  it("urdu digits parse in money, rate, qty and claimed; claimed zero allowed", () => {
    expect(parseRsToPaisa("۲۲۰")).toBe(22000);
    expect(parseRsToPaisa("١٬٢٣٤٫٥٠")).toBe(123450);
    expect(parseRateToPaisa("۰")).toBe(0);
    expect(parseQtyMilli("۱٫۵")).toBe(1500);
    expect(parseClaimedToPaisa("0")).toBe(0);
    expect(parseClaimedToPaisa("۰")).toBe(0);
    expect(parseRsToPaisa("0")).toBeNull();
  });

  it("milaoText cleans the wala name like the bill text", () => {
    const seed = clone();
    const wala = seed.walay.find((w) => w.id === "demo-doodh")!;
    wala.name = "*Doodh* https://example.com @x";
    const bill = computeBill(seed, wala.id, "2026-12", today)!;
    const r = milao(seed, wala.id, "2026-12", today, bill.baqiPaisa)!;
    const text = milaoText(wala, "2026-12", r, "roman");
    expect(text).not.toContain("*Doodh*");
    expect(text).not.toContain("https://");
    expect(text).not.toContain("@x");
  });

  it("fixBlanks filter never duplicates an existing day", () => {
    const seed = clone();
    const wala = seed.walay.find((w) => w.id === "demo-doodh")!;
    const existing = seed.entries.find((e) => e.walaId === wala.id)!;
    const out = fillBlankEntries(seed, wala, [existing.date, "2026-12-02"]);
    const keys = out.filter((e) => e.walaId === wala.id).map((e) => e.date);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("cross-tab merge: rename in one tab, archive in the other, both survive", () => {
    const base = clone();
    const local = clone();
    local.walay[0]!.name = "Naya naam";
    local.updatedAt = "2026-12-18T10:00:00Z";
    const remote = clone();
    remote.walay[0] = archivedWala(remote.walay[0]!, today);
    remote.updatedAt = "2026-12-18T11:00:00Z";
    const merged = mergeStates(base, local, remote);
    expect(merged.walay[0]!.name).toBe("Naya naam");
    expect(merged.walay[0]!.archivedAt).toBe(today);
  });
});
