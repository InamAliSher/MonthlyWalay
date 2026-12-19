import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { computeBill } from "../src/domain/bill";
import { addDays, addMonths, daysBetween, daysInMonth, eachDate, isRealDate, monthEnd, weekday } from "../src/domain/dates";
import { formatQty, parseQtyMilli } from "../src/domain/money";
import { buildSeed } from "../src/domain/seed";
import { validateState } from "../src/domain/validate";
import { billText, normalizeWhatsapp, whatsappUrl } from "../src/domain/share";
import type { AppState, Wala } from "../src/domain/types";

describe("date boundaries", () => {
  it("leap years, month and year rollover", () => {
    expect(isRealDate("2000-02-29")).toBe(true);
    expect(isRealDate("2100-02-29")).toBe(false);
    expect(isRealDate("2026-02-29")).toBe(false);
    expect(isRealDate("2028-02-29")).toBe(true);
    expect(daysInMonth("2028-02")).toBe(29);
    expect(monthEnd("2026-12")).toBe("2026-12-31");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2027-01-01", -1)).toBe("2026-12-31");
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(addMonths("2027-01", -1)).toBe("2026-12");
    expect(addMonths("2026-01", -13)).toBe("2024-12");
    expect(daysBetween("2028-02-28", "2028-03-01")).toBe(2);
    expect(eachDate("2028-02-27", "2028-03-01")).toEqual(["2028-02-27", "2028-02-28", "2028-02-29", "2028-03-01"]);
    expect(eachDate("2026-12-02", "2026-12-01")).toEqual([]);
    expect(weekday("2026-12-18")).toBe(5); // Friday
  });
  it("addDays/daysBetween roundtrip (fast-check)", () => {
    fc.assert(
      fc.property(fc.integer({ min: -2000, max: 2000 }), (n) => daysBetween("2026-12-18", addDays("2026-12-18", n)) === n),
      { seed: 18, numRuns: 300 }
    );
  });
});

describe("qty formatting exactness", () => {
  it("formatQty never floats, parse roundtrips", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 10_000_000 }), (milli) => {
        const text = formatQty(milli);
        return !/[eE]/.test(text) && parseQtyMilli(text) === milli;
      }),
      { seed: 19, numRuns: 1000 }
    );
    expect(formatQty(2675)).toBe("2.675");
    expect(formatQty(10010)).toBe("10.01");
    expect(formatQty(10000)).toBe("10");
  });
});

describe("random bill invariants across walay shapes", () => {
  it("reconciliation, segment sum, baqi continuity hold", () => {
    fc.assert(
      fc.property(
        fc.record({
          fixed: fc.boolean(),
          schedule: fc.uniqueArray(fc.integer({ min: 0, max: 6 }), { maxLength: 7 }),
          archived: fc.boolean(),
          rate2: fc.integer({ min: 0, max: 50000 }),
          entries: fc.array(
            fc.record({
              day: fc.integer({ min: 1, max: 31 }),
              nagha: fc.boolean(),
              qty: fc.integer({ min: 1, max: 5000 })
            }),
            { maxLength: 31 }
          ),
          money: fc.array(
            fc.record({
              kind: fc.constantFrom("advance", "payment", "bonus", "deduction"),
              amount: fc.integer({ min: 1, max: 900000 }),
              month: fc.constantFrom("2026-11", "2026-12", "2027-01")
            }),
            { maxLength: 10 }
          )
        }),
        (g) => {
          const state = buildSeed("2026-12-20");
          const wala: Wala = {
            id: "fuzz",
            preset: "other",
            name: "Fuzz",
            rateType: g.fixed ? "fixed" : "perUnit",
            unitLabel: "daffa",
            rateHistory: [
              { from: "2026-11-01", ratePaisa: 22000 },
              { from: "2026-12-16", ratePaisa: g.rate2 }
            ],
            defaultQtyMilli: 1500,
            qtyStepMilli: 500,
            schedule: g.schedule,
            scheduleHistory: [{ from: "2026-11-01", days: g.schedule }],
            sentMonths: [],
            startDate: "2026-11-01",
            ...(g.archived ? { archivedAt: "2026-12-20" } : {}),
            sortOrder: 1
          };
          state.walay = [wala];
          const seen = new Set<number>();
          state.entries = g.entries
            .filter((e) => !seen.has(e.day) && seen.add(e.day))
            .map((e) => ({
              walaId: "fuzz",
              date: `2026-12-${String(e.day).padStart(2, "0")}`,
              status: e.nagha ? ("nagha" as const) : ("aaya" as const),
              ...(e.nagha ? {} : { qtyMilli: e.qty, ratePaisa: e.day >= 16 ? g.rate2 : 22000 })
            }));
          state.money = g.money.map((m, i) => ({
            id: `fm-${i}`,
            walaId: "fuzz",
            date: "2026-12-10",
            appliesToMonth: m.month,
            kind: m.kind as AppState["money"][number]["kind"],
            amountPaisa: m.amount
          }));
          const today = "2027-01-20";
          const dec = computeBill(state, "fuzz", "2026-12", today)!;
          const jan = computeBill(state, "fuzz", "2027-01", today)!;
          const segSum = dec.segments.reduce((s, x) => s + x.amountPaisa, 0);
          return (
            dec.aayaDays + dec.naghaDays + dec.khaliDays + dec.pendingDays === dec.scheduledDays + dec.offScheduleDays &&
            (g.fixed ? dec.chargesPaisa === dec.fixedPaisa : segSum === dec.chargesPaisa) &&
            dec.kulPaisa === dec.chargesPaisa + dec.bonusPaisa &&
            dec.baqiPaisa === dec.pichlaBaqiPaisa + dec.kulPaisa - dec.katautiPaisa - dec.diyePaisa &&
            jan.pichlaBaqiPaisa === dec.baqiPaisa &&
            dec.diyePaisa === dec.advancePaisa + dec.paymentPaisa
          );
        }
      ),
      { seed: 20, numRuns: 400 }
    );
  });
});

describe("import future guard", () => {
  const today = "2026-12-18";
  const clone = () => JSON.parse(JSON.stringify(buildSeed(today))) as AppState;

  it("accepts a same-day backup with archive schedule point, rejects future advance cash", () => {
    const state = clone();
    state.money.push({
      id: "adv-future",
      walaId: "demo-doodh",
      date: "2026-12-28",
      appliesToMonth: "2027-01",
      kind: "advance",
      amountPaisa: 1000
    });
    const kaam = state.walay.find((w) => w.id === "demo-kaam")!;
    kaam.archivedAt = today;
    kaam.scheduleHistory = [
      { from: kaam.startDate, days: kaam.schedule },
      { from: "2026-12-19", days: [] }
    ];
    expect(validateState(state, today).ok).toBe(false); // future advance cash date
    state.money = state.money.filter((m) => m.id !== "adv-future");
    expect(validateState(state, today).ok).toBe(true);
  });
  it("rejects future entry, future rate, future non-advance money, future start", () => {
    const futureEntry = clone();
    futureEntry.entries.push({ walaId: "demo-doodh", date: "2026-12-25", status: "aaya", qtyMilli: 1500, ratePaisa: 22000 });
    expect(validateState(futureEntry, today).ok).toBe(false);

    const futureRate = clone();
    futureRate.walay[0]!.rateHistory.push({ from: "2027-01-01", ratePaisa: 99900 });
    expect(validateState(futureRate, today).ok).toBe(false);

    const futureMoney = clone();
    futureMoney.money.push({
      id: "pay-future",
      walaId: "demo-doodh",
      date: "2026-12-28",
      appliesToMonth: "2026-12",
      kind: "payment",
      amountPaisa: 1000
    });
    expect(validateState(futureMoney, today).ok).toBe(false);

    const futureStart = clone();
    futureStart.walay[0]!.startDate = "2027-01-01";
    futureStart.walay[0]!.rateHistory = [{ from: "2027-01-01", ratePaisa: 22000 }];
    expect(validateState(futureStart, today).ok).toBe(false);
  });
  it("rejects entries outside wala lifespan and future sent month", () => {
    const beforeStart = clone();
    beforeStart.entries.push({ walaId: "demo-doodh", date: "2026-10-01", status: "aaya", qtyMilli: 1500, ratePaisa: 22000 });
    expect(validateState(beforeStart, today).ok).toBe(false);

    const afterArchive = clone();
    const doodh = afterArchive.walay.find((w) => w.id === "demo-doodh")!;
    doodh.archivedAt = "2026-12-10";
    expect(validateState(afterArchive, today).ok).toBe(false); // seed entries after 10th

    const futureSent = clone();
    futureSent.walay[0]!.sentMonths = ["2027-02"];
    expect(validateState(futureSent, today).ok).toBe(false);
  });
  it("strips qty/rate from nagha entries on rebuild", () => {
    const state = clone();
    const nagha = state.entries.find((e) => e.status === "nagha")!;
    nagha.qtyMilli = 9999;
    nagha.ratePaisa = 99900;
    const v = validateState(state, today);
    expect(v.ok).toBe(true);
    if (v.ok) {
      const cleaned = v.state.entries.find((e) => e.walaId === nagha.walaId && e.date === nagha.date)!;
      expect(cleaned.qtyMilli).toBeUndefined();
      expect(cleaned.ratePaisa).toBeUndefined();
    }
  });
});

describe("share text all presets", () => {
  it("every preset, every language, hidden amounts leak no digits of money", () => {
    const state = buildSeed("2026-12-20");
    for (const wala of state.walay) {
      const bill = computeBill(state, wala.id, "2026-12", "2026-12-20")!;
      for (const lang of ["roman", "ur", "en"] as const) {
        const text = billText(wala, bill, lang, false, "2026-12-20");
        expect(text).toContain("Monthly Walay");
        expect(text.split("\n").length).toBeGreaterThan(4);
        const hidden = billText(wala, bill, lang, true, "2026-12-20");
        expect(hidden).toContain("Rs ••••");
        expect(hidden).not.toMatch(/Rs [0-9]/);
        const url = whatsappUrl(text, wala.whatsapp);
        expect(decodeURIComponent(url.split("?text=")[1]!)).toBe(text);
      }
    }
  });
});

describe("share/import audit regressions", () => {
  it("lone surrogate and ZWSP names cannot crash or blank share", () => {
    const state = buildSeed("2026-12-20");
    const wala = state.walay[0]!;
    wala.name = "Ali\ud83d";
    const bill = computeBill(state, wala.id, "2026-12", "2026-12-20")!;
    expect(() => whatsappUrl(billText(wala, bill, "roman", false, "2026-12-20"))).not.toThrow();
    wala.name = "\u200b";
    expect(billText(wala, bill, "ur", false, "2026-12-20")).toContain("دودھ والا");
    const v = validateState(JSON.parse(JSON.stringify(state)), "2026-12-20");
    expect(v.ok).toBe(true);
  });
  it("default preset name localizes in share text", () => {
    const state = buildSeed("2026-12-20");
    const wala = state.walay[0]!;
    const bill = computeBill(state, wala.id, "2026-12", "2026-12-20")!;
    expect(billText(wala, bill, "ur", false, "2026-12-20")).toContain("دودھ والا");
    expect(billText(wala, bill, "en", false, "2026-12-20")).toContain("Milk:");
  });
  it("whatsapp mobile only, trunk and Urdu digits accepted, letters rejected", () => {
    expect(normalizeWhatsapp("04235712345")).toBeNull();
    expect(normalizeWhatsapp("call 0300 1234567")).toBeNull();
    expect(normalizeWhatsapp("+92 (0)300 1234567")).toBe("923001234567");
    expect(normalizeWhatsapp("۰۳۰۰۱۲۳۴۵۶۷")).toBe("923001234567");
  });
  it("preset/rateType mismatch and far-future applies month rejected on import", () => {
    const today = "2026-12-18";
    const mismatch = JSON.parse(JSON.stringify(buildSeed(today))) as AppState;
    mismatch.walay.find((w) => w.id === "demo-cable")!.rateType = "perUnit";
    expect(validateState(mismatch, today).ok).toBe(false);
    const far = JSON.parse(JSON.stringify(buildSeed(today))) as AppState;
    far.money.push({ id: "far", walaId: "demo-doodh", date: today, appliesToMonth: "2100-12", kind: "deduction", amountPaisa: 100 });
    expect(validateState(far, today).ok).toBe(false);
  });
  it("attendance line reconciles in current month", () => {
    const state = buildSeed("2026-12-20");
    const wala = state.walay[0]!;
    const bill = computeBill(state, wala.id, "2026-12", "2026-12-20")!;
    const line = billText(wala, bill, "roman", false, "2026-12-20")
      .split("\n")
      .find((l) => l.startsWith("Aaya"))!;
    const nums = line.match(/\d+/g)!.map(Number);
    // Line now names today-pending too, so the parts add up to the
    // routine-day denominator exactly.
    expect(nums[nums.length - 1]).toBe(bill.scheduledDays + bill.offScheduleDays);
    expect(nums.slice(0, -1).reduce((s, n) => s + n, 0)).toBe(nums[nums.length - 1]);
  });
});
