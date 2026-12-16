import { describe, it, expect } from "vitest";
import { formatExpectedRange, getTemperatureOutcome } from "@/lib/temperatureRange";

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

describe("esito temperature per PDF e riepilogo", () => {
  it("solo massimo: sopra è fuori range, sotto o uguale è conforme", () => {
    expect(getTemperatureOutcome(5, null, 4)).toBe("out_of_range");
    expect(getTemperatureOutcome(3, null, 4)).toBe("in_range");
    expect(getTemperatureOutcome(4, null, 4)).toBe("in_range");
  });

  it("solo minimo: sotto è fuori range, sopra o uguale è conforme", () => {
    expect(getTemperatureOutcome(-1, 0, null)).toBe("out_of_range");
    expect(getTemperatureOutcome(1, 0, null)).toBe("in_range");
    expect(getTemperatureOutcome(0, 0, null)).toBe("in_range");
  });

  it("entrambi i limiti: valori dentro e sui limiti conformi, fuori non conformi", () => {
    expect(getTemperatureOutcome(2, 0, 4)).toBe("in_range");
    expect(getTemperatureOutcome(0, 0, 4)).toBe("in_range");
    expect(getTemperatureOutcome(4, 0, 4)).toBe("in_range");
    expect(getTemperatureOutcome(-1, 0, 4)).toBe("out_of_range");
    expect(getTemperatureOutcome(5, 0, 4)).toBe("out_of_range");
  });

  it("nessun limite: nessun esito", () => {
    expect(getTemperatureOutcome(2, null, null)).toBeNull();
    expect(getTemperatureOutcome(2, undefined, undefined)).toBeNull();
  });

  it("il limite zero è valido e non viene trattato come assente", () => {
    expect(getTemperatureOutcome(1, null, 0)).toBe("out_of_range");
    expect(getTemperatureOutcome(0, null, 0)).toBe("in_range");
    expect(getTemperatureOutcome(-1, 0, null)).toBe("out_of_range");
    expect(getTemperatureOutcome(0, 0, null)).toBe("in_range");
  });

  it("temperatura nulla, vuota o non numerica: nessun esito", () => {
    expect(getTemperatureOutcome(null, 0, 4)).toBeNull();
    expect(getTemperatureOutcome("", 0, 4)).toBeNull();
    expect(getTemperatureOutcome("non numerico", 0, 4)).toBeNull();
  });

  it("limiti nulli, vuoti o non numerici non producono falsi esiti", () => {
    expect(getTemperatureOutcome(2, "", "")).toBeNull();
    expect(getTemperatureOutcome(2, "non numerico", null)).toBeNull();
    expect(getTemperatureOutcome(5, "non numerico", 4)).toBe("out_of_range");
  });
});
