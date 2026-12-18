import { describe, it, expect } from "vitest";
import { groupSuppliers, normalizeSupplierName } from "@/lib/supplierNames";

describe("normalizeSupplierName", () => {
  it("toglie spazi iniziali e finali", () => {
    expect(normalizeSupplierName("Di somma ")).toBe("di somma");
    expect(normalizeSupplierName("  Tommaso")).toBe("tommaso");
  });
  it("ignora maiuscole e minuscole", () => {
    expect(normalizeSupplierName("Di Somma")).toBe(normalizeSupplierName("di somma"));
  });
  it("riduce gli spazi multipli a uno", () => {
    expect(normalizeSupplierName("Le   delizie")).toBe("le delizie");
  });
  it("nome vuoto o nullo dà chiave vuota", () => {
    expect(normalizeSupplierName(null)).toBe("");
    expect(normalizeSupplierName(undefined)).toBe("");
    expect(normalizeSupplierName("")).toBe("");
    expect(normalizeSupplierName("   ")).toBe("");
  });
});

describe("groupSuppliers (sezione Fornitori del pacchetto ASL ed elenco fornitori)", () => {
  it("unisce le scritture che differiscono solo per spazi e maiuscole, con conteggio e ultima data", () => {
    const r = groupSuppliers([
      { supplier_name: "Di somma ", document_date: "2026-11-03" },
      { supplier_name: "Di somma ", document_date: "2026-12-10" },
      { supplier_name: "Di Somma", document_date: "2026-10-01" },
      { supplier_name: " di  somma", document_date: "2026-11-20" },
    ]);
    expect(r.suppliers).toEqual([{ key: "di somma", name: "Di somma", total: 4, last_date: "2026-12-10" }]);
    expect(r.withoutSupplier).toBe(0);
  });

  it("mostra la scrittura più frequente, senza spazi agli estremi", () => {
    const r = groupSuppliers([
      { supplier_name: "DOLITA" },
      { supplier_name: "Dolita " },
      { supplier_name: "Dolita" },
    ]);
    expect(r.suppliers[0].name).toBe("Dolita");
    expect(r.suppliers[0].total).toBe(3);
  });

  it("non unisce scritture diverse per somiglianza", () => {
    const r = groupSuppliers([
      { supplier_name: "Di somma" },
      { supplier_name: "Disomma" },
      { supplier_name: "Le delizie" },
      { supplier_name: "Le delizie del sud srl" },
    ]);
    expect(r.suppliers.map((s) => s.name)).toEqual(["Di somma", "Disomma", "Le delizie", "Le delizie del sud srl"]);
    expect(r.suppliers.every((s) => s.total === 1)).toBe(true);
  });

  it("conta a parte gli ingressi senza fornitore", () => {
    const r = groupSuppliers([
      { supplier_name: null },
      { supplier_name: "" },
      { supplier_name: "   " },
      {},
      { supplier_name: "Tommaso " },
    ]);
    expect(r.withoutSupplier).toBe(4);
    expect(r.suppliers).toHaveLength(1);
    expect(r.suppliers[0]).toMatchObject({ name: "Tommaso", total: 1 });
  });

  it("senza data documento usa la data di inserimento; senza date l'ultima data è nulla", () => {
    const r = groupSuppliers([
      { supplier_name: "Tommaso", document_date: null, created_at: "2026-12-05T08:30:00+00:00" },
      { supplier_name: "Tommaso", document_date: "2026-12-01" },
      { supplier_name: "Dolita" },
    ]);
    expect(r.suppliers.find((s) => s.name === "Tommaso")?.last_date).toBe("2026-12-05");
    expect(r.suppliers.find((s) => s.name === "Dolita")?.last_date).toBeNull();
  });

  it("elenco vuoto: nessun fornitore e nessun ingresso senza nome", () => {
    expect(groupSuppliers([])).toEqual({ suppliers: [], withoutSupplier: 0 });
  });

  it("ordina i fornitori in ordine alfabetico", () => {
    const r = groupSuppliers([{ supplier_name: "tommaso" }, { supplier_name: "Dolita" }, { supplier_name: "Di somma" }]);
    expect(r.suppliers.map((s) => s.name)).toEqual(["Di somma", "Dolita", "tommaso"]);
  });
});
