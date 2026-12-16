import { describe, it, expect } from "vitest";
import { parseTemperatureEntries } from "@/lib/bulkEntry";

describe("inserimento in blocco delle temperature", () => {
  it("salva solo le attrezzature compilate, con una sola conferma", () => {
    const { entries, invalid } = parseTemperatureEntries({ a: "3.5", b: "", c: "  ", d: "-18" });
    expect(entries).toEqual([
      { assetId: "a", temperature: 3.5 },
      { assetId: "d", temperature: -18 },
    ]);
    expect(invalid).toEqual([]);
  });
  it("accetta la virgola e segnala i valori non numerici", () => {
    const { entries, invalid } = parseTemperatureEntries({ a: "2,5", b: "abc" });
    expect(entries).toEqual([{ assetId: "a", temperature: 2.5 }]);
    expect(invalid).toEqual(["b"]);
  });
});
