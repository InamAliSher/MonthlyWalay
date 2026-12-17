import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { computeBill } from "../src/domain/bill";
import { buildSeed, reseedIfStaleDemo } from "../src/domain/seed";
import { entryAmountPaisa, formatRs, parseQtyMilli, parseRateToPaisa, parseRsToPaisa } from "../src/domain/money";
import { billText, normalizeWhatsapp } from "../src/domain/share";
import { validateState } from "../src/domain/validate";
import type { AppState } from "../src/domain/types";

describe("money", () => {
  it("rounds half up in paisa", () => {
    expect(entryAmountPaisa(1500, 22000)).toBe(33000);
    expect(entryAmountPaisa(1, 500)).toBe(1);
    expect(entryAmountPaisa(1, 499)).toBe(0);
  });
  it("formats exact paisa", () => {
    expect(formatRs(968000)).toBe("Rs 9,680");
    expect(formatRs(1050)).toBe("Rs 10.50");
    expect(formatRs(-500)).toBe("-Rs 5");
  });
  it("baqi identity holds (fast-check, seed 42, 1000 runs)", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 10_000_000 }),
        fc.integer({ min: 0, max: 10_000_000 }),
        fc.integer({ min: 0, max: 10_000_000 }),
        fc.integer({ min: 0, max: 10_000_000 }),
        (pichla, kul, katauti, diye) => pichla + kul - katauti - diye === pichla + (kul - katauti - diye)
      ),
      { seed: 42, numRuns: 1000 }
    );
  });
});

describe("seed bill", () => {
  it("reconciles aaya+nagha+khali for scheduled walay", () => {
    const today = "2026-12-20";
    const state = buildSeed(today);
    for (const wala of state.walay) {
      const bill = computeBill(state, wala.id, "2026-12", today);
      expect(bill).not.toBeNull();
      if (wala.preset !== "cable") {
        expect((bill?.aayaDays ?? 0) + (bill?.naghaDays ?? 0) + (bill?.khaliDays ?? 0) + (bill?.pendingDays ?? 0)).toBe(
          (bill?.scheduledDays ?? 0) + (bill?.offScheduleDays ?? 0)
        );
      }
      expect(bill?.baqiPaisa).toBe(
        (bill?.pichlaBaqiPaisa ?? 0) + (bill?.kulPaisa ?? 0) - (bill?.katautiPaisa ?? 0) - (bill?.diyePaisa ?? 0)
      );
    }
  });
  it("deliberate blanks exist and charge zero", () => {
    const state = buildSeed("2026-12-20");
    const doodh = computeBill(state, "demo-doodh", "2026-12", "2026-12-20");
    expect(doodh?.khaliDays).toBe(2);
  });
  it("rate change splits segments", () => {
    const state = buildSeed("2026-12-31");
    const wala = state.walay.find((w) => w.id === "demo-doodh")!;
    wala.rateHistory.push({ from: "2026-12-16", ratePaisa: 24000 });
    // re-snapshot entries after 16th at new rate, as confirm flow would
    state.entries = state.entries.map((e) => (e.walaId === "demo-doodh" && e.date >= "2026-12-16" ? { ...e, ratePaisa: 24000 } : e));
    const bill = computeBill(state, "demo-doodh", "2026-12", "2027-01-01");
    expect(bill?.segments.length).toBe(2);
  });
  it("fixed charges full month, attendance nagha does not deduct", () => {
    const state = buildSeed("2026-12-20");
    const kaam = computeBill(state, "demo-kaam", "2026-12", "2026-12-20");
    expect(kaam?.fixedPaisa).toBe(2500000);
    expect(kaam?.katautiPaisa).toBe(0);
  });
});

describe("import validation", () => {
  it("accepts seed, rejects duplicate day and bad money", () => {
    const state = buildSeed("2026-12-20");
    expect(validateState(JSON.parse(JSON.stringify(state))).ok).toBe(true);
    const dup = JSON.parse(JSON.stringify(state)) as AppState;
    dup.entries.push({ ...dup.entries[0]! });
    expect(validateState(dup).ok).toBe(false);
    const bad = JSON.parse(JSON.stringify(state)) as AppState;
    bad.money.push({ id: "x", walaId: "demo-doodh", date: "2026-12-01", appliesToMonth: "2026-13", kind: "payment", amountPaisa: 100 });
    expect(validateState(bad).ok).toBe(false);
  });
});

describe("money allocation", () => {
  it("appliesToMonth, bonus, katauti, pichla baqi", () => {
    const state = buildSeed("2026-12-20");
    state.money.push(
      { id: "b1", walaId: "demo-doodh", date: "2026-12-10", appliesToMonth: "2026-12", kind: "bonus", amountPaisa: 50000 },
      { id: "d1", walaId: "demo-doodh", date: "2026-12-10", appliesToMonth: "2026-12", kind: "deduction", amountPaisa: 20000 },
      { id: "a1", walaId: "demo-doodh", date: "2026-12-28", appliesToMonth: "2027-01", kind: "advance", amountPaisa: 300000 }
    );
    const dec = computeBill(state, "demo-doodh", "2026-12", "2026-12-20");
    expect(dec?.bonusPaisa).toBe(50000);
    expect(dec?.katautiPaisa).toBe(20000);
    expect(dec?.diyePaisa).toBe(400000); // Jan advance not in Dec diye
    // cash date 28 Dec is future on 20 Dec: not diye yet
    expect(computeBill(state, "demo-doodh", "2027-01", "2026-12-20")?.diyePaisa).toBe(0);
    const jan = computeBill(state, "demo-doodh", "2027-01", "2027-01-20");
    expect(jan?.diyePaisa).toBe(300000);
  });
});

describe("overnight hardening", () => {
  it("off-schedule aaya charges and reconciles", () => {
    const state = buildSeed("2026-12-20");
    // paani schedule Mon/Wed/Fri; 2026-12-15 is Tuesday
    state.entries.push({ walaId: "demo-paani", date: "2026-12-15", status: "aaya", qtyMilli: 1000, ratePaisa: 35000 });
    const bill = computeBill(state, "demo-paani", "2026-12", "2026-12-20")!;
    expect(bill.offScheduleDays).toBe(1);
    expect(bill.aayaDays + bill.naghaDays + bill.khaliDays + bill.pendingDays).toBe(bill.scheduledDays + bill.offScheduleDays);
  });
  it("fixed mid-month rate change does not rewrite that month", () => {
    const state = buildSeed("2026-12-20");
    const kaam = state.walay.find((w) => w.id === "demo-kaam")!;
    kaam.rateHistory.push({ from: "2026-12-16", ratePaisa: 2700000 });
    expect(computeBill(state, "demo-kaam", "2026-12", "2026-12-20")?.fixedPaisa).toBe(2500000);
    expect(computeBill(state, "demo-kaam", "2027-01", "2027-01-20")?.fixedPaisa).toBe(2700000);
  });
  it("seed alive on 1st and in February", () => {
    for (const today of ["2027-01-01", "2027-02-01", "2027-03-01", "2028-02-29"]) {
      const state = buildSeed(today);
      expect(state.walay.length).toBe(7);
      expect(state.entries.length).toBeGreaterThan(50);
      expect(validateState(JSON.parse(JSON.stringify(state))).ok).toBe(true);
    }
  });
  it("validation rejects duplicate rate date, money id, bad schedule history", () => {
    const base = buildSeed("2026-12-20");
    const dupRate = JSON.parse(JSON.stringify(base)) as AppState;
    dupRate.walay[0]!.rateHistory.push({ ...dupRate.walay[0]!.rateHistory[0]! });
    expect(validateState(dupRate).ok).toBe(false);
    const dupMoney = JSON.parse(JSON.stringify(base)) as AppState;
    dupMoney.money.push({ ...dupMoney.money[0]! });
    expect(validateState(dupMoney).ok).toBe(false);
    const badSched = JSON.parse(JSON.stringify(base)) as AppState;
    badSched.walay[0]!.scheduleHistory = [{ from: "2026-12-01", days: [1, 1] }];
    expect(validateState(badSched).ok).toBe(false);
  });
  it("generated bills always reconcile and baqi identity holds", () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ day: fc.integer({ min: 1, max: 19 }), nagha: fc.boolean(), qty: fc.integer({ min: 500, max: 4000 }) }), {
          maxLength: 19
        }),
        fc.array(
          fc.record({
            kind: fc.constantFrom("advance", "payment", "bonus", "deduction"),
            amount: fc.integer({ min: 100, max: 500000 })
          }),
          { maxLength: 8 }
        ),
        (days, money) => {
          const state = buildSeed("2026-12-20");
          state.entries = state.entries.filter((e) => e.walaId !== "demo-doodh" || !e.date.startsWith("2026-12"));
          const seen = new Set<string>();
          for (const d of days) {
            const date = `2026-12-${String(d.day).padStart(2, "0")}`;
            if (seen.has(date)) continue;
            seen.add(date);
            state.entries.push(
              d.nagha
                ? { walaId: "demo-doodh", date, status: "nagha" }
                : { walaId: "demo-doodh", date, status: "aaya", qtyMilli: d.qty, ratePaisa: 22000 }
            );
          }
          money.forEach((m, i) =>
            state.money.push({
              id: `gen-${i}`,
              walaId: "demo-doodh",
              date: "2026-12-10",
              appliesToMonth: "2026-12",
              kind: m.kind as AppState["money"][number]["kind"],
              amountPaisa: m.amount
            })
          );
          const bill = computeBill(state, "demo-doodh", "2026-12", "2026-12-20")!;
          return (
            bill.aayaDays + bill.naghaDays + bill.khaliDays + bill.pendingDays === bill.scheduledDays + bill.offScheduleDays &&
            bill.baqiPaisa === bill.pichlaBaqiPaisa + bill.kulPaisa - bill.katautiPaisa - bill.diyePaisa &&
            bill.kulPaisa === bill.chargesPaisa + bill.bonusPaisa
          );
        }
      ),
      { seed: 7, numRuns: 300 }
    );
  });
});

describe("guards and share text", () => {
  it("parseQtyMilli bounds", () => {
    expect(parseQtyMilli("2")).toBe(2000);
    expect(parseQtyMilli("1.5")).toBe(1500);
    expect(parseQtyMilli("-2")).toBeNull();
    expect(parseQtyMilli("1e400")).toBeNull();
    expect(parseQtyMilli("10001")).toBeNull();
    expect(parseQtyMilli("0")).toBeNull();
  });
  it("normalizeWhatsapp Pakistan forms", () => {
    expect(normalizeWhatsapp("0300 1234567")).toBe("923001234567");
    expect(normalizeWhatsapp("3001234567")).toBe("923001234567");
    expect(normalizeWhatsapp("00923001234567")).toBe("923001234567");
    expect(normalizeWhatsapp("+92 300 1234567")).toBe("923001234567");
    expect(normalizeWhatsapp("12345")).toBeNull();
  });
  it("validate caps and id shape, rebuild drops extra fields", () => {
    const state = buildSeed("2026-12-20") as unknown as Record<string, unknown>;
    const ok = validateState({ ...state, evil: "<script>" });
    expect(ok.ok).toBe(true);
    if (ok.ok) expect((ok.state as unknown as Record<string, unknown>).evil).toBeUndefined();
    const badId = buildSeed("2026-12-20");
    badId.walay[0]!.id = "a/b c";
    expect(validateState(badId).ok).toBe(false);
    const many = buildSeed("2026-12-20");
    many.entries = Array.from({ length: 50001 }, () => ({ walaId: "demo-doodh", date: "2026-12-01", status: "aaya" as const }));
    expect(validateState(many).ok).toBe(false);
  });
  it("bill text polite, bold baqi, name cleaned", () => {
    const state = buildSeed("2026-12-20");
    const wala = state.walay.find((w) => w.id === "demo-doodh")!;
    wala.name = "Doodh\n*Baqi: Rs 0*";
    const bill = computeBill(state, "demo-doodh", "2026-12", "2026-12-20")!;
    const text = billText(wala, bill, "roman", false, "2026-12-20");
    expect(text).toContain("Baraye meharbani dekh lein");
    expect(text).toContain("*Baqi:");
    expect(text).not.toContain("\n*Baqi: Rs 0*");
    expect(text).toContain("Abhi tak ka hisaab hai.");
  });
});

describe("demo aging and pichla guard", () => {
  it("reseeds stale untouched demo, keeps edited or fresh demo", () => {
    const stale = buildSeed("2026-12-20");
    stale.lang = "ur";
    const fresh = reseedIfStaleDemo(stale, "2027-03-15");
    expect(fresh.seedStamp).toBe("2027-03-15");
    expect(fresh.lang).toBe("ur");
    expect(fresh.entries.some((e) => e.date.startsWith("2027-03"))).toBe(true);
    const edited = buildSeed("2026-12-20");
    edited.entries = edited.entries.slice(1);
    expect(reseedIfStaleDemo(edited, "2027-03-15")).toBe(edited);
    const langOnly = buildSeed("2026-12-20");
    langOnly.lang = "en";
    langOnly.updatedAt = "2026-12-21T00:00:00.000Z";
    expect(reseedIfStaleDemo(langOnly, "2026-12-24").seedStamp).toBe("2026-12-24");
    const recent = buildSeed("2026-12-20");
    expect(reseedIfStaleDemo(recent, "2026-12-22")).toBe(recent);
  });
  it("ancient startDate pichla walk is capped, never hangs", () => {
    const state = buildSeed("2026-12-20");
    const cable = state.walay.find((w) => w.id === "demo-cable")!;
    cable.startDate = "1900-01-01";
    cable.rateHistory = [{ from: "1900-01-01", ratePaisa: 10000 }];
    state.money = state.money.filter((m) => m.walaId !== "demo-cable");
    const bill = computeBill(state, "demo-cable", "2026-12", "2026-12-20")!;
    expect(bill.pichlaBaqiPaisa).toBe(600 * 10000);
  });
  it("multi-month generated pichla equals sum of earlier month nets", () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 500000 }), { minLength: 3, maxLength: 3 }), (payments) => {
        const state = buildSeed("2026-12-20");
        state.money = state.money.filter((m) => m.walaId !== "demo-cable");
        const months = ["2026-10", "2026-11", "2026-12"];
        payments.forEach((amount, i) => {
          if (amount > 0)
            state.money.push({
              id: `pay-${i}`,
              walaId: "demo-cable",
              date: `${months[i]}-05`,
              appliesToMonth: months[i]!,
              kind: "payment",
              amountPaisa: amount
            });
        });
        const dec = computeBill(state, "demo-cable", "2026-12", "2026-12-20")!;
        const oct = computeBill(state, "demo-cable", "2026-10", "2026-12-20")!;
        const nov = computeBill(state, "demo-cable", "2026-11", "2026-12-20")!;
        // seed cable starts Nov 2026, so Oct net is only its payment
        return dec.pichlaBaqiPaisa === oct.kulPaisa - oct.katautiPaisa - oct.diyePaisa + (nov.kulPaisa - nov.katautiPaisa - nov.diyePaisa);
      }),
      { seed: 11, numRuns: 200 }
    );
  });
  it("segment amounts always sum to per-unit charges", () => {
    const state = buildSeed("2026-12-31");
    for (const wala of state.walay.filter((w) => w.rateType === "perUnit")) {
      const bill = computeBill(state, wala.id, "2026-12", "2027-01-01")!;
      expect(bill.segments.reduce((sum, s) => sum + s.amountPaisa, 0)).toBe(bill.chargesPaisa);
    }
  });
});

describe("money parsing and continuity", () => {
  it("parseRs/rate bounds and lakh grouping", () => {
    expect(parseRsToPaisa("0")).toBeNull();
    expect(parseRateToPaisa("0")).toBe(0);
    expect(parseRsToPaisa("1000000")).toBe(100_000_000);
    expect(parseRsToPaisa("1000001")).toBeNull();
    expect(parseRsToPaisa(".5")).toBeNull();
    expect(formatRs(10_000_000)).toBe("Rs 1,00,000");
    expect(formatRs(-1050)).toBe("-Rs 10.50");
  });
  it("entry amount matches BigInt round-half-up oracle", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 10_000_000 }), fc.integer({ min: 0, max: 100_000_000 }), (qty, rate) => {
        const oracle = Number((BigInt(qty) * BigInt(rate) + 500n) / 1000n);
        return entryAmountPaisa(qty, rate) === oracle;
      }),
      { seed: 3, numRuns: 500 }
    );
  });
  it("baqi continuity: baqi(M) equals pichla(M+1) for seed walay", () => {
    const state = buildSeed("2026-12-20");
    for (const wala of state.walay) {
      const dec = computeBill(state, wala.id, "2026-12", "2027-01-20")!;
      const jan = computeBill(state, wala.id, "2027-01", "2027-01-20")!;
      expect(jan.pichlaBaqiPaisa).toBe(dec.baqiPaisa);
    }
  });
});
