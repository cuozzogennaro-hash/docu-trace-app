import { describe, it, expect } from "vitest";
import {
  buildSupplierOverview, checkEmail, checkVat, ensureSupplier, findNameCollision,
  isSupplierIncomplete, resolveSupplierByName, supplierAddressLine, supplierContactsLine, supplierMatcher,
  type Supplier, type SupplierAlias, type SupplierRef, type SupplierStore,
} from "@/lib/suppliers";
import { cleanSupplierName } from "@/lib/supplierNames";

// Finta anagrafica in memoria con la stessa regola anti-doppione del database.
function fakeStore(initial: SupplierRef[] = [], opts: { raceWith?: SupplierRef; failCreate?: string; failList?: string } = {}) {
  const rows = [...initial];
  const created: string[] = [];
  let lists = 0;
  const store: SupplierStore = {
    list: async () => {
      lists++;
      if (opts.failList) throw new Error(opts.failList);
      return [...rows];
    },
    create: async (name) => {
      if (opts.failCreate) throw new Error(opts.failCreate);
      if (opts.raceWith) {
        // un altro salvataggio ha appena creato lo stesso fornitore
        rows.push(opts.raceWith);
        throw Object.assign(new Error("duplicate key value violates unique constraint"), { code: "23505" });
      }
      const row = { id: `new-${rows.length + 1}`, name };
      rows.push(row);
      created.push(name);
      return row;
    },
  };
  return { store, rows, created, lists: () => lists };
}

describe("cleanSupplierName", () => {
  it("toglie gli spazi agli estremi e riduce quelli multipli, senza cambiare le maiuscole", () => {
    expect(cleanSupplierName("  Di   Somma ")).toBe("Di Somma");
    expect(cleanSupplierName(null)).toBe("");
    expect(cleanSupplierName("   ")).toBe("");
  });
});

describe("ensureSupplier (fornitore creato o riusato a ogni ingresso merce)", () => {
  it("riusa il fornitore esistente anche con maiuscole e spazi diversi, senza crearne un altro", async () => {
    const f = fakeStore([{ id: "s1", name: "Di somma" }]);
    expect(await ensureSupplier(f.store, "  DI  SOMMA ")).toEqual({ id: "s1", name: "DI SOMMA" });
    expect(f.created).toEqual([]);
  });

  it("crea il fornitore nuovo con il solo nome ripulito", async () => {
    const f = fakeStore([{ id: "s1", name: "Di somma" }]);
    const r = await ensureSupplier(f.store, " Tommaso ");
    expect(r).toEqual({ id: "new-2", name: "Tommaso" });
    expect(f.created).toEqual(["Tommaso"]);
  });

  it("non unisce nomi simili: «Disomma» è un fornitore diverso da «Di somma»", async () => {
    const f = fakeStore([{ id: "s1", name: "Di somma" }]);
    const r = await ensureSupplier(f.store, "Disomma");
    expect(r?.id).not.toBe("s1");
    expect(f.rows).toHaveLength(2);
  });

  it("nome vuoto: nessun fornitore e nessuna lettura", async () => {
    const f = fakeStore();
    expect(await ensureSupplier(f.store, "   ")).toBeNull();
    expect(await ensureSupplier(f.store, null)).toBeNull();
    expect(f.lists()).toBe(0);
  });

  it("se un altro salvataggio crea lo stesso fornitore nello stesso istante, riusa quello", async () => {
    const f = fakeStore([], { raceWith: { id: "other", name: "Tommaso" } });
    expect(await ensureSupplier(f.store, "tommaso ")).toEqual({ id: "other", name: "tommaso" });
    expect(f.rows).toHaveLength(1);
  });

  it("un errore reale di creazione viene mostrato in italiano, non ignorato", async () => {
    const f = fakeStore([], { failCreate: "permission denied" });
    await expect(ensureSupplier(f.store, "Tommaso")).rejects.toThrow(/Fornitore «Tommaso» non salvato nella lista fornitori \(permission denied\)/);
  });

  it("un errore di lettura della lista ferma tutto con un messaggio", async () => {
    const f = fakeStore([], { failList: "timeout" });
    await expect(ensureSupplier(f.store, "Tommaso")).rejects.toThrow(/non salvato/);
  });
});

describe("checkVat (partita IVA facoltativa, 11 cifre)", () => {
  it("accetta 11 cifre", () => expect(checkVat("01234567890")).toEqual({ ok: true, value: "01234567890" }));
  it("toglie spazi e prefisso IT", () => {
    expect(checkVat(" IT 012 345 678 90 ")).toEqual({ ok: true, value: "01234567890" });
    expect(checkVat("it01234567890")).toEqual({ ok: true, value: "01234567890" });
  });
  it("vuota è ammessa", () => {
    expect(checkVat("")).toEqual({ ok: true, value: null });
    expect(checkVat(null)).toEqual({ ok: true, value: null });
  });
  it("rifiuta formati chiaramente errati", () => {
    expect(checkVat("123")).toMatchObject({ ok: false });
    expect(checkVat("0123456789A")).toMatchObject({ ok: false });
    expect(checkVat("012345678901")).toMatchObject({ ok: false });
  });
});

describe("checkEmail (facoltativa)", () => {
  it("accetta un indirizzo valido e toglie gli spazi", () => expect(checkEmail(" ordini@fornitore.it ")).toEqual({ ok: true, value: "ordini@fornitore.it" }));
  it("vuota è ammessa", () => expect(checkEmail("  ")).toEqual({ ok: true, value: null }));
  it("rifiuta un indirizzo senza dominio o con spazi", () => {
    expect(checkEmail("ordini@")).toMatchObject({ ok: false });
    expect(checkEmail("ordini fornitore.it")).toMatchObject({ ok: false });
    expect(checkEmail("a b@c.it")).toMatchObject({ ok: false });
  });
});

describe("findNameCollision (rinomina senza doppioni)", () => {
  const list = [{ id: "s1", name: "Di somma" }, { id: "s2", name: "Tommaso" }];
  it("blocca la rinomina verso il nome di un altro fornitore, anche con maiuscole e spazi diversi", () => {
    expect(findNameCollision(list, "s2", "  di  SOMMA")?.id).toBe("s1");
  });
  it("blocca un nuovo fornitore con un nome già presente", () => {
    expect(findNameCollision(list, null, "tommaso")?.id).toBe("s2");
  });
  it("lascia cambiare maiuscole o spazi del proprio nome", () => {
    expect(findNameCollision(list, "s1", "Di Somma")).toBeNull();
  });
  it("nessuna collisione con un nome nuovo", () => {
    expect(findNameCollision(list, "s1", "Di Somma S.r.l.")).toBeNull();
  });
});

describe("scheda fornitore", () => {
  it("è da completare se manca la partita IVA o l'indirizzo", () => {
    expect(isSupplierIncomplete({ id: "s", name: "A" })).toBe(true);
    expect(isSupplierIncomplete({ id: "s", name: "A", vat: "01234567890" })).toBe(true);
    expect(isSupplierIncomplete({ id: "s", name: "A", address: "Via Roma 1", vat: " " })).toBe(true);
    expect(isSupplierIncomplete({ id: "s", name: "A", vat: "01234567890", address: "Via Roma 1" })).toBe(false);
  });
  it("compone indirizzo e contatti solo con i dati presenti", () => {
    const s = { id: "s", name: "A", address: "Via Roma 1", postal_code: "80100", city: "Napoli", province: "NA", phone: "081 123", email: null, contact_person: "Mario" };
    expect(supplierAddressLine(s)).toBe("Via Roma 1, 80100 Napoli (NA)");
    expect(supplierContactsLine(s)).toBe("081 123 · Mario");
    expect(supplierAddressLine({ id: "s", name: "A" })).toBe("");
    expect(supplierContactsLine({ id: "s", name: "A" })).toBe("");
  });
});

describe("buildSupplierOverview (lista fornitori e sezione del pacchetto ASL)", () => {
  const suppliers = [{ id: "s1", name: "Di somma", vat: "01234567890" }, { id: "s2", name: "Tommaso" }];

  it("conta gli ingressi collegati e l'ultima data per fornitore", () => {
    const o = buildSupplierOverview(suppliers, [
      { supplier_id: "s1", supplier_name: "Di somma", document_date: "2026-11-03" },
      { supplier_id: "s1", supplier_name: "Di Somma", document_date: "2026-12-10" },
      { supplier_id: "s2", supplier_name: "Tommaso", document_date: null, created_at: "2026-10-05T07:00:00Z" },
    ]);
    expect(o.items.map((i) => [i.supplier.name, i.total, i.last_date])).toEqual([
      ["Di somma", 2, "2026-12-10"],
      ["Tommaso", 1, "2026-10-05"],
    ]);
    expect(o.legacy).toEqual([]);
    expect(o.withoutSupplier).toBe(0);
  });

  it("attribuisce per nome gli ingressi non ancora collegati", () => {
    const o = buildSupplierOverview(suppliers, [{ supplier_id: null, supplier_name: " DI  somma ", document_date: "2026-12-01" }]);
    expect(o.items.find((i) => i.supplier.id === "s1")?.total).toBe(1);
    expect(o.legacy).toEqual([]);
  });

  it("un ingresso collegato segue il collegamento anche se il nome scritto è diverso", () => {
    const o = buildSupplierOverview(suppliers, [{ supplier_id: "s2", supplier_name: "Vecchio nome" }]);
    expect(o.items.find((i) => i.supplier.id === "s2")?.total).toBe(1);
    expect(o.legacy).toEqual([]);
  });

  it("i nomi che non sono in anagrafica restano visibili a parte, senza unioni per somiglianza", () => {
    const o = buildSupplierOverview(suppliers, [
      { supplier_name: "Disomma", document_date: "2026-12-02" },
      { supplier_name: "Dolita " },
      { supplier_name: "dolita" },
      { supplier_name: "Dolita" },
      { supplier_name: null },
      { supplier_name: "  " },
    ]);
    expect(o.legacy.map((g) => [g.name, g.total])).toEqual([["Disomma", 1], ["Dolita", 3]]);
    expect(o.withoutSupplier).toBe(2);
    expect(o.items.every((i) => i.total === 0)).toBe(true);
  });

  it("un collegamento a un fornitore non più presente ricade sul nome", () => {
    const o = buildSupplierOverview(suppliers, [{ supplier_id: "gone", supplier_name: "Tommaso" }]);
    expect(o.items.find((i) => i.supplier.id === "s2")?.total).toBe(1);
  });

  it("anagrafica e ingressi vuoti", () => {
    expect(buildSupplierOverview([], [])).toEqual({ items: [], archived: [], legacy: [], withoutSupplier: 0 });
  });
});

describe("alias e fornitori uniti o archiviati (nessun doppione ricreato)", () => {
  const list: Supplier[] = [
    { id: "p", name: "Di Somma" },
    { id: "m", name: "Disomma", status: "merged", merged_into_supplier_id: "p" },
    { id: "a", name: "Vecchio Caseificio", status: "archived" },
    { id: "t", name: "Tommaso" },
  ];
  const aliases: SupplierAlias[] = [
    { supplier_id: "p", alias_name: "Disomma", source: "merge" },
    { supplier_id: "t", alias_name: "Tomaso  Carni", source: "rename" },
  ];
  const storeWith = (rows: Supplier[], al: SupplierAlias[]) => {
    const created: string[] = [];
    const store: SupplierStore = {
      list: async () => rows,
      aliases: async () => al,
      create: async (name) => { created.push(name); return { id: "new", name }; },
    };
    return { store, created };
  };

  it("un ingresso con il nome di un fornitore unito va sotto il principale, con il nome del principale", async () => {
    const { store, created } = storeWith(list, []);
    expect(await ensureSupplier(store, "  DISOMMA ")).toEqual({ id: "p", name: "Di Somma" });
    expect(created).toEqual([]);
  });

  it("un ingresso con un vecchio nome (alias) va sotto lo stesso fornitore, senza crearne uno nuovo", async () => {
    const { store, created } = storeWith(list, aliases);
    expect(await ensureSupplier(store, "tomaso carni")).toEqual({ id: "t", name: "Tommaso" });
    expect(created).toEqual([]);
  });

  it("un ingresso con il nome di un fornitore archiviato riusa quello (torna attivo al salvataggio)", async () => {
    const { store, created } = storeWith(list, aliases);
    expect(await ensureSupplier(store, "vecchio caseificio")).toEqual({ id: "a", name: "vecchio caseificio" });
    expect(resolveSupplierByName(list, aliases, "Vecchio Caseificio")).toMatchObject({ via: "name", reactivates: true });
    expect(created).toEqual([]);
  });

  it("un nome davvero nuovo crea ancora il fornitore", async () => {
    const { store, created } = storeWith(list, aliases);
    expect(await ensureSupplier(store, "Nuovo Fornitore")).toEqual({ id: "new", name: "Nuovo Fornitore" });
    expect(created).toEqual(["Nuovo Fornitore"]);
  });

  it("il nome di un altro fornitore o un suo alias è una collisione, e rimanda al principale", () => {
    expect(findNameCollision(list, "t", "disomma", aliases)?.id).toBe("p");
    expect(findNameCollision(list, "p", "Tomaso Carni", aliases)?.id).toBe("t");
    expect(findNameCollision(list, "t", "Tomaso Carni", aliases)).toBeNull();
  });

  it("lista e pacchetto ASL: solo i principali attivi, gli ingressi del fornitore unito sono del principale", () => {
    const entries = [
      { supplier_id: "p", supplier_name: "Di Somma", document_date: "2026-10-01" },
      { supplier_id: "m", supplier_name: "Disomma", document_date: "2026-11-05" },
      { supplier_id: null, supplier_name: "disomma", document_date: "2026-11-06" },
      { supplier_id: null, supplier_name: "Tomaso Carni", document_date: "2026-11-07" },
    ];
    const o = buildSupplierOverview(list, entries, aliases);
    expect(o.items.map((i) => [i.supplier.name, i.total])).toEqual([["Di Somma", 3], ["Tommaso", 1]]);
    expect(o.items.find((i) => i.supplier.id === "p")?.last_date).toBe("2026-11-06");
    expect(o.archived.map((i) => [i.supplier.name, i.total])).toEqual([["Vecchio Caseificio", 0]]);
    expect(o.legacy).toEqual([]);
    expect(supplierMatcher(list, aliases)({ supplier_id: "m" })?.id).toBe("p");
  });
});
