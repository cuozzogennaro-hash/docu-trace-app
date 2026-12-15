import { describe, it, expect } from "vitest";
import { formatExpectedRange } from "@/lib/temperatureRange";

describe("intervallo atteso temperature", () => {
  it("intervallo completo", () => {
    expect(formatExpectedRange(0, 4)).toBe("Atteso: 0–4 °C");
  });
  it("solo limite massimo", () => {
    expect(formatExpectedRange(null, 4)).toBe("Max 4 °C");
  });
  it("solo limite minimo", () => {
    expect(formatExpectedRange(60, null)).toBe("Min 60 °C");
  });
  it("nessun limite: nessun testo", () => {
    expect(formatExpectedRange(null, null)).toBeNull();
    expect(formatExpectedRange(undefined, undefined)).toBeNull();
  });
  it("lo zero è un limite valido", () => {
    expect(formatExpectedRange(0, null)).toBe("Min 0 °C");
    expect(formatExpectedRange(null, 0)).toBe("Max 0 °C");
  });
  it("valori decimali", () => {
    expect(formatExpectedRange(0.5, 4.5)).toBe("Atteso: 0.5–4.5 °C");
    expect(formatExpectedRange("2.0", "8.0")).toBe("Atteso: 2–8 °C");
  });
  it("valori negativi", () => {
    expect(formatExpectedRange(-22, -18)).toBe("Atteso: da -22 a -18 °C");
    expect(formatExpectedRange(-2, 2)).toBe("Atteso: da -2 a 2 °C");
    expect(formatExpectedRange(null, -18)).toBe("Max -18 °C");
  });
});
