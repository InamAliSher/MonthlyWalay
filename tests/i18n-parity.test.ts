import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

// Parity is a bug class here: a missing Urdu string must fail CI,
// not silently fall back to Roman in the Urdu UI.
describe("i18n parity", () => {
  it("roman/ur/en key sets are identical", () => {
    const lines = readFileSync("src/i18n.ts", "utf8").split("\n");
    const starts = ["roman", "ur", "en"].map((lang) => lines.findIndex((l) => l === `  ${lang}: {`));
    const strEnd = lines.findIndex((l, i) => i > starts[2]! && l.startsWith("} as const"));
    const bounds = [...starts.slice(1), strEnd];
    const sections = starts.map((start, i) =>
      lines
        .slice(start, bounds[i])
        .flatMap((l) => l.match(/^    (\w+):/)?.[1] ?? [])
        .sort()
    );
    expect(sections[1]).toEqual(sections[0]);
    expect(sections[2]).toEqual(sections[0]);
    expect(sections[0]!.length).toBeGreaterThan(200);
  });
});
