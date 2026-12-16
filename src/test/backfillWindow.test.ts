import { describe, it, expect } from "vitest";
import { getEntryState, romeToday, addDays } from "@/lib/backfillWindow";

// 16/12/2026 ore 10:00 a Roma
const now = new Date("2026-12-16T09:00:00Z");
const owner = { isOwner: true, now };
const operator = { isOwner: false, now };

describe("recupero registrazioni entro 72 ore", () => {
  it("giornata corrente: invariata per titolare e operatore", () => {
    expect(getEntryState("2026-12-16", owner).mode).toBe("today");
    expect(getEntryState("2026-12-16", operator).mode).toBe("today");
  });
  it("titolare: le 3 date precedenti a oggi sono recuperabili", () => {
    for (const d of ["2026-12-15", "2026-12-14", "2026-12-13"]) {
      expect(getEntryState(d, owner).mode).toBe("backfill");
    }
  });
  it("titolare: il quarto giorno indietro è fuori finestra", () => {
    expect(getEntryState("2026-12-12", owner)).toEqual({ mode: "readonly", reason: "out_of_window" });
  });
  it("data futura: mai inseribile", () => {
    expect(getEntryState("2026-12-17", owner)).toEqual({ mode: "readonly", reason: "future" });
    expect(getEntryState("2026-12-17", operator)).toEqual({ mode: "readonly", reason: "future" });
  });
  it("operatore: date passate in sola lettura anche dentro la finestra", () => {
    expect(getEntryState("2026-12-15", operator)).toEqual({ mode: "readonly", reason: "not_owner" });
    expect(getEntryState("2026-12-13", operator).mode).toBe("readonly");
  });
  it("data non valida: sola lettura", () => {
    expect(getEntryState("", owner).mode).toBe("readonly");
  });
  it("il confine di giornata segue Europe/Rome, non UTC", () => {
    // 15/12 23:30 UTC = 16/12 00:30 a Roma
    const late = new Date("2026-12-15T23:30:00Z");
    expect(romeToday(late)).toBe("2026-12-16");
    expect(getEntryState("2026-12-16", { isOwner: false, now: late }).mode).toBe("today");
    expect(getEntryState("2026-12-12", { isOwner: true, now: late }).mode).toBe("readonly");
  });
  it("addDays attraversa mesi e anni", () => {
    expect(addDays("2027-01-02", -3)).toBe("2026-12-30");
  });
});
