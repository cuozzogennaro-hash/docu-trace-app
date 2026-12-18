import { describe, it, expect } from "vitest";
import type { Supplier } from "@/lib/suppliers";
import { findPossibleDuplicates, pairKey, supplierSimilarityKey } from "@/lib/supplierDuplicates";

const sup = (id: string, name: string, extra: Partial<Supplier> = {}): Supplier => ({ id, name, ...extra });
const pairs = (list: Supplier[], ignored: string[] = []) =>
  findPossibleDuplicates(list, ignored).map((d) => [d.a.name, d.b.name]);

describe("supplierSimilarityKey", () => {
  it("ignora maiuscole, accenti, punteggiatura e forma societaria", () => {
    expect(supplierSimilarityKey("Caseificio  Rossi S.r.l.")).toBe("caseificio rossi");
    expect(supplierSimilarityKey("CASEIFICIO ROSSI SRL")).toBe("caseificio rossi");
    expect(supplierSimilarityKey("Caseificio Rossi S.p.A.")).toBe("caseificio rossi");
    expect(supplierSimilarityKey("Rossi & C. s.n.c.")).toBe("rossi c");
    expect(supplierSimilarityKey("Ditta individuale Bianchi Mario")).toBe("bianchi mario");
    expect(supplierSimilarityKey("Società Agricola Perù")).toBe("peru");
  });
  it("un nome fatto solo di forma societaria non diventa vuoto", () => {
    expect(supplierSimilarityKey("S.r.l.")).toBe("srl");
  });
});

describe("findPossibleDuplicates (solo suggerimenti)", () => {
  it("segnala la stessa azienda scritta con o senza forma societaria", () => {
    const d = findPossibleDuplicates([sup("1", "Caseificio Rossi"), sup("2", "Caseificio Rossi S.r.l.")]);
    expect(d).toHaveLength(1);
    expect(d[0].reasons).toEqual(["Stesso nome a meno di punteggiatura e forma societaria"]);
  });

  it("segnala spazi diversi e piccole differenze di scrittura", () => {
    expect(pairs([sup("1", "Di Somma"), sup("2", "Disomma")])).toEqual([["Di Somma", "Disomma"]]);
    expect(pairs([sup("1", "Tommaso Carni"), sup("2", "Tomaso Carni")])).toEqual([["Tommaso Carni", "Tomaso Carni"]]);
  });

  it("segnala la stessa partita IVA anche con nomi diversi", () => {
    const d = findPossibleDuplicates([sup("1", "Alfa", { vat: "01234567890" }), sup("2", "Beta Distribuzione", { vat: "01234567890" })]);
    expect(d.map((x) => x.reasons)).toEqual([["Stessa partita IVA"]]);
  });

  it("due aziende diverse con lo stesso cognome non vengono segnalate", () => {
    expect(pairs([sup("1", "Rossi Mario"), sup("2", "Rossi Carni")])).toEqual([]);
    expect(pairs([sup("1", "Rossi"), sup("2", "Rossi Carni Srl")])).toEqual([]);
    expect(pairs([sup("1", "Caseificio Rossi"), sup("2", "Macelleria Rossi")])).toEqual([]);
  });

  it("nomi corti diversi non vengono confusi", () => {
    expect(pairs([sup("1", "Coop"), sup("2", "Conad"), sup("3", "Metro"), sup("4", "Retro")])).toEqual([]);
  });

  it("non unisce nulla: restituisce solo le coppie e lascia i fornitori come sono", () => {
    const list = [sup("1", "Di Somma"), sup("2", "Disomma")];
    const before = JSON.stringify(list);
    Object.freeze(list); list.forEach(Object.freeze);
    const d = findPossibleDuplicates(list);
    expect(d).toHaveLength(1);
    expect(JSON.stringify(list)).toBe(before);
    expect(d[0].a).toBe(list[0]);
    expect(d[0].b).toBe(list[1]);
  });

  it("una coppia ignorata non viene riproposta, in qualunque ordine", () => {
    const list = [sup("1", "Di Somma"), sup("2", "Disomma"), sup("3", "Di Soma")];
    expect(pairs(list, [pairKey("2", "1")])).toEqual([["Di Somma", "Di Soma"], ["Disomma", "Di Soma"]]);
  });

  it("fornitori uniti o archiviati non entrano nei suggerimenti", () => {
    expect(pairs([sup("1", "Di Somma"), sup("2", "Disomma", { status: "merged", merged_into_supplier_id: "1" })])).toEqual([]);
    expect(pairs([sup("1", "Di Somma"), sup("2", "Disomma", { status: "archived" })])).toEqual([]);
  });
});
