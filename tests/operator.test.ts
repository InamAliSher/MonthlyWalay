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
