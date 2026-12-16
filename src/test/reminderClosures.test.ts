import { describe, it, expect, vi } from "vitest";
// Codice esatto usato dalla funzione dei promemoria attiva.
import { romeToday as jobToday, splitByClosure } from "../../supabase/functions/check-overdue-tasks/closedDay";
import { getClosure, type ClosureData } from "@/lib/closures";
import { getEntryState, romeToday } from "@/lib/backfillWindow";

// Calendario di prova: sabato 12/12/2026, domenica 13, lunedì 14.
const SAT = "2026-12-12";
const SUN = "2026-12-13";
const MON = "2026-12-14";

type Task = { id: string; user_id: string; task_type: string; frequency: string };
const temp: Task = { id: "t1", user_id: "A", task_type: "temperature", frequency: "daily" };
const sanit: Task = { id: "t2", user_id: "A", task_type: "sanitation", frequency: "daily" };
const weekly: Task = { id: "t3", user_id: "A", task_type: "sanitation", frequency: "weekly" };
const other: Task = { id: "t4", user_id: "B", task_type: "temperature", frequency: "daily" };

// Stessa regola di public.is_closed_day, letta dai dati dell'azienda al momento della chiamata.
const checker = (byCompany: Record<string, ClosureData>) => async (userId: string, date: string) =>
  getClosure(date, byCompany[userId]) !== null;

const sundayClosed: ClosureData = { weeklyRules: [{ weekdays: [7], valid_from: "2026-01-01" }], periods: [] };
const ferie: ClosureData = {
  weeklyRules: [],
  periods: [{ id: "p", start_date: "2026-12-24", end_date: "2026-12-27", label: "Ferie" }],
};

describe("promemoria nei giorni di chiusura", () => {
  it("chiusura settimanale: nessun promemoria temperature/sanificazioni", async () => {
    const r = await splitByClosure([temp, sanit, weekly], SUN, checker({ A: sundayClosed }));
    expect(r.open).toEqual([]);
    expect(r.suppressed).toEqual([temp, sanit, weekly]);
  });

  it("periodo di ferie: nessun promemoria in ogni giorno del periodo, estremi compresi", async () => {
    for (const d of ["2026-12-24", "2026-12-25", "2026-12-27"]) {
      const r = await splitByClosure([temp, sanit], d, checker({ A: ferie }));
      expect(r.open).toEqual([]);
      expect(r.suppressed).toHaveLength(2);
    }
    expect((await splitByClosure([temp], "2026-12-23", checker({ A: ferie }))).open).toEqual([temp]);
    expect((await splitByClosure([temp], "2026-12-28", checker({ A: ferie }))).open).toEqual([temp]);
  });

  it("chiusura aggiunta dopo: il controllo è all'invio, quindi il promemoria già previsto salta", async () => {
    const companies: Record<string, ClosureData> = { A: { weeklyRules: [], periods: [] } };
    const isClosed = checker(companies);
    expect((await splitByClosure([temp], MON, isClosed)).open).toEqual([temp]);
    companies.A = { weeklyRules: [], periods: [{ id: "x", start_date: MON, end_date: MON, label: null }] };
    const after = await splitByClosure([temp], MON, isClosed);
    expect(after.open).toEqual([]);
    expect(after.suppressed).toEqual([temp]);
  });

  it("riapertura: nessun arretrato né duplicati per i giorni chiusi", async () => {
    const isClosed = checker({ A: sundayClosed });
    const sat = await splitByClosure([temp, sanit], SAT, isClosed);
    const sun = await splitByClosure([temp, sanit], SUN, isClosed);
    const mon = await splitByClosure([temp, sanit], MON, isClosed);
    expect(sat.open).toHaveLength(2);
    expect(sun.open).toHaveLength(0);
    // Lunedì: solo i promemoria di lunedì, una volta ciascuno
    expect(mon.open).toEqual([temp, sanit]);
    expect(mon.suppressed).toEqual([]);
  });

  it("un compito settimanale non fatto prima della chiusura torna dovuto alla riapertura", async () => {
    const isClosed = checker({ A: sundayClosed });
    expect((await splitByClosure([weekly], SUN, isClosed)).open).toEqual([]);
    expect((await splitByClosure([weekly], MON, isClosed)).open).toEqual([weekly]);
  });

  it("giorno aperto mancante prima della chiusura: resta mancante e recuperabile alla riapertura", () => {
    // Sabato aperto senza registrazioni, domenica chiusa, lunedì si riapre.
    expect(getClosure(SAT, sundayClosed)).toBeNull();
    expect(getClosure(SUN, sundayClosed)).not.toBeNull();
    const mondayMorning = new Date("2026-12-14T07:00:00Z");
    expect(getEntryState(SAT, { isOwner: true, now: mondayMorning }).mode).toBe("backfill");
  });

  it("giorno aperto: comportamento invariato, anche per le aziende senza chiusure", async () => {
    const r = await splitByClosure([temp, sanit, other], SAT, checker({ A: sundayClosed }));
    expect(r.open).toEqual([temp, sanit, other]);
    expect(r.suppressed).toEqual([]);
  });

  it("vale per singola azienda: una chiusa non silenzia le altre", async () => {
    const r = await splitByClosure([temp, other], SUN, checker({ A: sundayClosed }));
    expect(r.suppressed).toEqual([temp]);
    expect(r.open).toEqual([other]);
  });

  it("un controllo per azienda; se fallisce i promemoria partono comunque e le altre aziende restano invariate", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const isClosed = vi.fn(async (userId: string) => {
      if (userId === "A") throw new Error("db");
      return userId === "C";
    });
    const closedOther: Task = { id: "t5", user_id: "C", task_type: "temperature", frequency: "daily" };
    const r = await splitByClosure([temp, sanit, other, closedOther], SUN, isClosed);
    expect(isClosed).toHaveBeenCalledTimes(3);
    // A: controllo fallito -> promemoria inviati e errore registrato
    expect(r.open).toEqual([temp, sanit, other]);
    expect(spy).toHaveBeenCalledTimes(1);
    // C: chiusa davvero -> resta soppressa, l'errore di A non la tocca
    expect(r.suppressed).toEqual([closedOther]);
    expect(r).not.toHaveProperty("unknown");
    spy.mockRestore();
  });

  it("la data è quella di Roma, come nel resto delle chiusure", async () => {
    // Sabato 23:30 UTC = domenica 00:30 a Roma: l'azienda è già chiusa.
    const lateSat = new Date("2026-12-12T23:30:00Z");
    expect(jobToday(lateSat)).toBe(SUN);
    expect((await splitByClosure([temp], jobToday(lateSat), checker({ A: sundayClosed }))).open).toEqual([]);
    // Domenica 23:30 UTC = lunedì 00:30 a Roma: si riapre. Vale anche con l'ora legale.
    expect(jobToday(new Date("2026-12-13T23:30:00Z"))).toBe(MON);
    for (const iso of ["2026-12-12T22:59:00Z", "2026-12-12T23:00:00Z", "2026-06-20T21:59:00Z", "2026-06-20T22:00:00Z"]) {
      expect(jobToday(new Date(iso))).toBe(romeToday(new Date(iso)));
    }
  });
});
