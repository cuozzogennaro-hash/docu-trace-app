import { describe, it, expect } from "vitest";
import { fetchAllPages } from "@/lib/fetchAllPages";

// Finto registro in memoria: applica .range() come il server, con un tetto di righe per risposta.
function fakeTable(total: number, serverCap = 1000, failFrom?: number) {
  const all = Array.from({ length: total }, (_, i) => ({ id: i }));
  const calls: Array<[number, number]> = [];
  let built = 0;
  const make = () => {
    built++;
    return {
      range: async (from: number, to: number) => {
        calls.push([from, to]);
        if (failFrom !== undefined && from >= failFrom) return { data: null, error: { message: "timeout" } };
        return { data: all.slice(from, Math.min(to + 1, from + serverCap)), error: null };
      },
    };
  };
  return { make, calls, built: () => built };
}

describe("fetchAllPages", () => {
  it("legge tutte le 1267 righe oltre il limite di 1000", async () => {
    const t = fakeTable(1267);
    const rows = await fetchAllPages("Registro sanificazioni", t.make);
    expect(rows).toHaveLength(1267);
    expect(rows[1266]).toEqual({ id: 1266 });
    expect(new Set(rows.map((r) => r.id)).size).toBe(1267);
    expect(t.calls[0]).toEqual([0, 999]);
    expect(t.calls[1]).toEqual([1000, 1999]);
  });

  it("ricostruisce la query a ogni pagina", async () => {
    const t = fakeTable(1267);
    await fetchAllPages("x", t.make);
    expect(t.built()).toBe(t.calls.length);
  });

  it("non perde righe con 1000 o 2000 righe esatte", async () => {
    expect(await fetchAllPages("x", fakeTable(1000).make)).toHaveLength(1000);
    expect(await fetchAllPages("x", fakeTable(2000).make)).toHaveLength(2000);
  });

  it("registro vuoto: nessuna riga e nessun errore", async () => {
    expect(await fetchAllPages("x", fakeTable(0).make)).toEqual([]);
  });

  it("tetto del server più basso del blocco richiesto: legge comunque tutto", async () => {
    const rows = await fetchAllPages("x", fakeTable(1267, 500).make);
    expect(rows).toHaveLength(1267);
    expect(new Set(rows.map((r) => r.id)).size).toBe(1267);
  });

  it("errore in una pagina successiva: si ferma e nomina il registro, niente dati parziali", async () => {
    const t = fakeTable(1267, 1000, 1000);
    await expect(fetchAllPages("Registro sanificazioni", t.make)).rejects.toThrow(/Registro sanificazioni.*timeout/);
  });

  it("eccezione di rete: stesso errore con il nome del registro", async () => {
    const make = () => ({ range: async () => { throw new Error("Failed to fetch"); } });
    await expect(fetchAllPages("Registro temperature", make as any)).rejects.toThrow(/Registro temperature.*Failed to fetch/);
  });

  it("oltre il tetto di sicurezza fallisce, non tronca", async () => {
    await expect(fetchAllPages("x", fakeTable(50).make, { pageSize: 10, maxRows: 30 })).rejects.toThrow(/più di 30 righe/);
  });
});
