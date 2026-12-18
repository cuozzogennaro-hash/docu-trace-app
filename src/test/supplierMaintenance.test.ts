import { describe, it, expect } from "vitest";
import type { Supplier, SupplierAlias } from "@/lib/suppliers";
import { checkArchive, checkMergePair, checkRename, checkRestore, mergeConflicts, planMerge } from "@/lib/supplierMaintenance";

// Regole mostrate nell'anteprima; le stesse regole sono applicate dal database
// (provate con drizzle/pending/suppliers_phase3.check.sql su un database di prova).
const A: Supplier = { id: "a", user_id: "u1", name: "Disomma" };
const B: Supplier = { id: "b", user_id: "u1", name: "Di Somma" };

describe("Unisci: anteprima", () => {
  it("sposta tutti gli ingressi dell'origine: il totale dei due fornitori non cambia", () => {
    const plan = planMerge({ source: A, target: B, sourceEntries: 12, targetEntries: 30 });
    expect(plan).toMatchObject({ ok: true, moved: 12, totalAfter: 42 });
  });

  it("dice in chiaro direzione e conseguenze: l'origine non viene cancellata, resta come alias", () => {
    const plan = planMerge({ source: A, target: B, sourceEntries: 2, targetEntries: 5 });
    expect(plan.ok && plan.summary).toBe("Sposto 2 ingressi da «Disomma» a «Di Somma». «Disomma» non verrà cancellato: resterà archiviato come alias di «Di Somma».");
    const one = planMerge({ source: A, target: B, sourceEntries: 1, targetEntries: 0 });
    expect(one.ok && one.summary).toContain("Sposto 1 ingresso da");
  });

  it("niente unione con se stesso", () => {
    expect(checkMergePair(A, A)).toBe("Un fornitore non può essere unito a se stesso.");
    expect(planMerge({ source: A, target: A, sourceEntries: 1, targetEntries: 1 })).toMatchObject({ ok: false });
  });

  it("niente unione tra aziende diverse", () => {
    const other: Supplier = { id: "x", user_id: "u2", name: "Di Somma" };
    expect(checkMergePair(A, other)).toMatch(/aziende diverse/);
    expect(planMerge({ source: A, target: other, sourceEntries: 1, targetEntries: 1 })).toMatchObject({ ok: false });
  });

  it("niente unione se origine o destinazione sono già unite o archiviate", () => {
    const merged: Supplier = { ...A, status: "merged", merged_into_supplier_id: "z" };
    const archived: Supplier = { ...B, status: "archived" };
    expect(checkMergePair(merged, B)).toMatch(/già unito o archiviato/);
    expect(checkMergePair(A, archived)).toMatch(/serve un fornitore attivo/);
    expect(checkMergePair(A, null)).toBe("Scegli i due fornitori da unire.");
  });
});

describe("Unisci: dati della scheda", () => {
  const source: Supplier = { ...A, vat: "11111111111", city: "Napoli", phone: " 081 111 ", notes: "consegna il lunedì" };
  const target: Supplier = { ...B, vat: "22222222222", phone: "081 111", email: "ordini@disomma.it", notes: "consegna il martedì" };

  it("un campo compilato da una sola parte vince, senza chiedere", () => {
    const plan = planMerge({ source: { ...A, city: "Napoli" }, target: { ...B, email: "ordini@disomma.it" }, sourceEntries: 1, targetEntries: 1 });
    expect(plan).toMatchObject({ ok: true, fromSource: ["city"], conflicts: [], choices: {} });
    expect(plan.ok && plan.fields).toMatchObject({ city: "Napoli", email: "ordini@disomma.it", vat: null });
  });

  it("valori diversi: sono elencati e senza una scelta l'unione non parte", () => {
    expect(mergeConflicts(source, target).map((c) => c.field)).toEqual(["vat", "notes"]);
    expect(planMerge({ source, target, sourceEntries: 1, targetEntries: 1 })).toMatchObject({ ok: false, missing: ["vat", "notes"] });
    expect(planMerge({ source, target, sourceEntries: 1, targetEntries: 1, choices: { vat: "source" } })).toMatchObject({ ok: false, missing: ["notes"] });
  });

  it("i conflitti si risolvono secondo la scelta del titolare, campo per campo", () => {
    const plan = planMerge({ source, target, sourceEntries: 1, targetEntries: 1, choices: { vat: "source", notes: "target" } });
    expect(plan.ok && plan.fields).toMatchObject({
      vat: "11111111111", notes: "consegna il martedì", city: "Napoli", phone: "081 111", email: "ordini@disomma.it",
    });
    expect(plan.ok && plan.choices).toEqual({ vat: "source", notes: "target" });
    expect(plan.ok && plan.fromSource).toEqual(["city"]);
  });

  it("valori uguali a meno di spazi agli estremi non sono un conflitto", () => {
    expect(mergeConflicts(source, target).some((c) => c.field === "phone")).toBe(false);
  });
});

describe("Rinomina", () => {
  const list: Supplier[] = [
    { id: "s1", name: "Di Somma" },
    { id: "s2", name: "Tommaso" },
    { id: "s3", name: "Vecchio Caseificio", status: "archived" },
    { id: "s4", name: "Disomma", status: "merged", merged_into_supplier_id: "s1" },
  ];
  const aliases: SupplierAlias[] = [
    { supplier_id: "s1", alias_name: "Disomma", source: "merge" },
    { supplier_id: "s2", alias_name: "Tomaso", source: "rename" },
  ];

  it("nome nuovo: consentita, e il vecchio nome resta come alias", () => {
    expect(checkRename(list, aliases, list[1], "  Tommaso   Carni Srl ")).toEqual({ ok: true, name: "Tommaso Carni Srl", changed: true, aliasSaved: true });
  });

  it("solo maiuscole o spazi: consentita, senza alias (è lo stesso nome)", () => {
    expect(checkRename(list, aliases, list[1], "TOMMASO")).toEqual({ ok: true, name: "TOMMASO", changed: true, aliasSaved: false });
    expect(checkRename(list, aliases, list[1], "Tommaso")).toMatchObject({ ok: true, changed: false });
  });

  it("verso il nome di un altro fornitore attivo: bloccata, con il rimando a Unisci", () => {
    const r = checkRename(list, aliases, list[1], "di  SOMMA");
    expect(r).toMatchObject({ ok: false, collision: { id: "s1" } });
    expect(r.ok === false && r.error).toMatch(/Unisci/);
  });

  it("verso un alias di un altro fornitore: bloccata (sarebbe un doppione mascherato)", () => {
    const r = checkRename(list, aliases, list[0], "tomaso");
    expect(r).toMatchObject({ ok: false, collision: { id: "s2" } });
    expect(r.ok === false && r.error).toMatch(/altro nome del fornitore «Tommaso».*Unisci/);
  });

  it("verso il nome di un fornitore archiviato: bloccata", () => {
    expect(checkRename(list, aliases, list[1], "vecchio caseificio")).toMatchObject({ ok: false, collision: { id: "s3" } });
  });

  it("tornare a un proprio vecchio nome è consentito", () => {
    expect(checkRename(list, aliases, list[1], "Tomaso")).toMatchObject({ ok: true, changed: true, aliasSaved: true });
  });

  it("il nome di un fornitore unito a questo non può tornare nome principale", () => {
    expect(checkRename(list, aliases, list[0], "Disomma")).toMatchObject({ ok: false, collision: { id: "s4" } });
  });

  it("nome vuoto o fornitore non attivo: bloccata", () => {
    expect(checkRename(list, aliases, list[1], "   ")).toMatchObject({ ok: false });
    expect(checkRename(list, aliases, list[2], "Altro nome")).toMatchObject({ ok: false });
  });

  it("nuovo fornitore con un nome che è già un alias: bloccato", () => {
    expect(checkRename(list, aliases, null, "Disomma")).toMatchObject({ ok: false, collision: { id: "s1" } });
  });
});

describe("Archivia e Ripristina", () => {
  it("bloccata se ci sono ingressi collegati, con il rimando a Unisci o Rinomina", () => {
    expect(checkArchive(B, 3)).toMatch(/3 ingressi collegati.*Unisci.*Rinomina/);
    expect(checkArchive(B, 1)).toMatch(/1 ingresso collegato/);
  });
  it("consentita con zero ingressi collegati", () => {
    expect(checkArchive(B, 0)).toBeNull();
  });
  it("un archiviato si ripristina; un attivo o un unito no", () => {
    expect(checkRestore({ ...B, status: "archived" })).toBeNull();
    expect(checkRestore(B)).toMatch(/già nella lista attiva/);
    expect(checkRestore({ ...B, status: "merged", merged_into_supplier_id: "z" })).toMatch(/non si ripristina/);
    expect(checkArchive({ ...B, status: "merged", merged_into_supplier_id: "z" }, 0)).toMatch(/già unito/);
    expect(checkArchive({ ...B, status: "archived" }, 0)).toMatch(/già archiviato/);
  });
});
