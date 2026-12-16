import { describe, it, expect } from "vitest";
import {
  getClosure, isoWeekday, weeklyRuleFor, validatePeriod, periodPhase,
  closedDaysWithoutRecords, closedPdfNote, type ClosureData, type ClosurePeriod,
} from "@/lib/closures";

// Oggi: mercoledì 16/12/2026
const today = "2026-12-16";
const ferie: ClosurePeriod = { id: "p1", start_date: "2026-12-24", end_date: "2026-12-27", label: "Ferie" };

describe("chiusura settimanale", () => {
  it("riconosce il giorno della settimana (1 = lunedì, 7 = domenica)", () => {
    expect(isoWeekday("2026-12-14")).toBe(1);
    expect(isoWeekday("2026-12-16")).toBe(3);
    expect(isoWeekday("2026-12-20")).toBe(7);
  });
  it("la domenica è chiusa, gli altri giorni no", () => {
    const data: ClosureData = { weeklyRules: [{ weekdays: [7], valid_from: "2026-12-01" }], periods: [] };
    expect(getClosure("2026-12-20", data)).toEqual({ kind: "weekly", label: "Chiusura settimanale" });
    expect(getClosure("2026-12-21", data)).toBeNull();
  });
  it("vale da oggi in avanti: le domeniche precedenti alla regola non diventano chiuse", () => {
    const data: ClosureData = { weeklyRules: [{ weekdays: [7], valid_from: today }], periods: [] };
    expect(getClosure("2026-12-13", data)).toBeNull();
    expect(getClosure("2026-12-20", data)?.kind).toBe("weekly");
  });
  it("cambiare i giorni oggi non riscrive il passato", () => {
    const data: ClosureData = {
      weeklyRules: [
        { weekdays: [7], valid_from: "2026-11-01" },
        { weekdays: [1], valid_from: today }, // da oggi chiuso il lunedì, non più la domenica
      ],
      periods: [],
    };
    expect(getClosure("2026-12-13", data)?.kind).toBe("weekly"); // domenica passata: resta chiusa
    expect(getClosure("2026-12-14", data)).toBeNull(); // lunedì passato: resta aperto
    expect(getClosure("2026-12-20", data)).toBeNull(); // domenica futura: aperta
    expect(getClosure("2026-12-21", data)?.kind).toBe("weekly"); // lunedì futuro: chiuso
    expect(weeklyRuleFor(today, data.weeklyRules)?.weekdays).toEqual([1]);
  });
  it("oggi è il confine: la nuova regola si applica già a oggi", () => {
    const data: ClosureData = { weeklyRules: [{ weekdays: [3], valid_from: today }], periods: [] };
    expect(getClosure(today, data)?.kind).toBe("weekly");
    expect(getClosure("2026-12-09", data)).toBeNull();
  });
});

describe("periodi di chiusura", () => {
  const data: ClosureData = { weeklyRules: [], periods: [ferie] };
  it("inizio e fine sono inclusi", () => {
    expect(getClosure("2026-12-23", data)).toBeNull();
    expect(getClosure("2026-12-24", data)).toEqual({ kind: "period", label: "Ferie" });
    expect(getClosure("2026-12-27", data)?.kind).toBe("period");
    expect(getClosure("2026-12-28", data)).toBeNull();
  });
  it("senza etichetta e senza dati non c'è chiusura inventata", () => {
    expect(getClosure("2026-12-24", { weeklyRules: [], periods: [{ ...ferie, label: null }] })?.label).toBe("Chiusura");
    expect(getClosure("2026-12-24", { weeklyRules: [], periods: [] })).toBeNull();
    expect(getClosure("2026-12-24", null)).toBeNull();
  });
  it("un nuovo periodo può iniziare oggi ma non nel passato", () => {
    expect(validatePeriod({ start_date: today, end_date: today }, [], today)).toBeNull();
    expect(validatePeriod({ start_date: "2026-12-15", end_date: "2026-12-18" }, [], today)).toMatch(/passato/);
  });
  it("la fine non può precedere l'inizio; un solo giorno è valido", () => {
    expect(validatePeriod({ start_date: "2026-12-20", end_date: "2026-12-19" }, [], today)).toMatch(/fine/);
    expect(validatePeriod({ start_date: "2026-12-20", end_date: "2026-12-20" }, [], today)).toBeNull();
  });
  it("le sovrapposizioni sono impedite, i periodi consecutivi ammessi", () => {
    expect(validatePeriod({ start_date: "2026-12-27", end_date: "2026-12-30" }, [ferie], today)).toMatch(/sovrappone/);
    expect(validatePeriod({ start_date: "2026-12-20", end_date: "2026-12-31" }, [ferie], today)).toMatch(/sovrappone/);
    expect(validatePeriod({ start_date: "2026-12-28", end_date: "2026-12-30" }, [ferie], today)).toBeNull();
  });
  it("periodo non ancora iniziato: modificabile, ma non spostabile nel passato", () => {
    expect(periodPhase(ferie, today)).toBe("future");
    expect(validatePeriod({ start_date: "2026-12-23", end_date: "2026-12-26", label: "Natale" }, [ferie], today, ferie)).toBeNull();
    expect(validatePeriod({ start_date: "2026-12-10", end_date: "2026-12-26" }, [ferie], today, ferie)).toMatch(/passato/);
  });
  it("periodo già iniziato: solo estensione della fine", () => {
    const inCorso: ClosurePeriod = { id: "p2", start_date: "2026-12-14", end_date: "2026-12-18", label: "Ferie" };
    expect(periodPhase(inCorso, today)).toBe("ongoing");
    expect(periodPhase({ ...inCorso, start_date: today }, today)).toBe("ongoing");
    expect(validatePeriod({ ...inCorso, end_date: "2026-12-20" }, [inCorso], today, inCorso)).toBeNull();
    expect(validatePeriod({ ...inCorso, end_date: "2026-12-17" }, [inCorso], today, inCorso)).toMatch(/posticipare/);
    expect(validatePeriod({ ...inCorso, start_date: "2026-12-10" }, [inCorso], today, inCorso)).toMatch(/posticipare/);
  });
  it("periodo concluso: non modificabile", () => {
    const passato: ClosurePeriod = { id: "p3", start_date: "2026-12-01", end_date: "2026-12-15", label: null };
    expect(periodPhase(passato, today)).toBe("past");
    expect(validatePeriod({ ...passato, end_date: "2026-12-20" }, [passato], today, passato)).toMatch(/concluso/);
  });
});

describe("giorni chiusi senza registrazioni (PDF)", () => {
  const data: ClosureData = {
    weeklyRules: [{ weekdays: [7], valid_from: "2026-12-01" }],
    periods: [{ id: "p", start_date: "2026-12-08", end_date: "2026-12-09", label: "Ferie" }],
  };
  it("elenca solo i giorni chiusi senza registrazioni, fino a oggi, fine esclusa", () => {
    const days = closedDaysWithoutRecords("2026-12-01", "2027-01-01", ["2026-12-09"], data, today);
    expect(days.map((d) => d.date)).toEqual(["2026-12-06", "2026-12-08", "2026-12-13"]);
    expect(closedPdfNote(days[1].closure)).toBe("Attività chiusa — nessuna registrazione dovuta (Ferie)");
    expect(closedPdfNote(days[0].closure)).toBe("Attività chiusa — nessuna registrazione dovuta (Chiusura settimanale)");
  });
  it("senza chiusure non aggiunge nulla", () => {
    expect(closedDaysWithoutRecords("2026-12-01", "2027-01-01", [], { weeklyRules: [], periods: [] }, today)).toEqual([]);
  });
});
