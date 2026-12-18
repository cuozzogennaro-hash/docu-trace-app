// Possibili doppioni tra i fornitori attivi: SOLO suggerimenti da verificare.
// Qui non si unisce nulla: ogni suggerimento porta all'anteprima di «Unisci», che richiede
// la conferma del titolare. Due aziende diverse con un nome simile restano due fornitori.

import type { Supplier } from "@/lib/suppliers";

/** Forme societarie e parole generiche ignorate nel confronto. */
const COMPANY_WORDS = new Set([
  "srl", "srls", "spa", "snc", "sas", "ss", "sapa", "scarl", "scrl", "scpa", "sc", "coop", "cooperativa",
  "societa", "soc", "ditta", "individuale", "unipersonale", "impresa", "azienda", "agricola",
]);

function baseTokens(name: string | null | undefined): string[] {
  const s = String(name ?? "")
    .toLocaleLowerCase("it")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    // sigle puntate: «S.r.l.», «S.p.A.» -> «srl», «spa»
    .replace(/\b([a-z])\.(?=[a-z]\b)/g, "$1")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  return s ? s.split(" ") : [];
}

/** Parole del nome senza maiuscole, accenti, punteggiatura e forma societaria. */
export function supplierNameTokens(name: string | null | undefined): string[] {
  const all = baseTokens(name);
  const kept = all.filter((t) => !COMPANY_WORDS.has(t));
  return kept.length > 0 ? kept : all;
}

/** Nome ridotto all'essenziale, per confronti «a occhio»: non è la chiave usata per unire. */
export function supplierSimilarityKey(name: string | null | undefined): string {
  return supplierNameTokens(name).join(" ");
}

function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (cur[j] < best) best = cur[j];
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

export type DuplicateSuggestion<S extends Supplier = Supplier> = {
  a: S;
  b: S;
  /** Perché i due nomi potrebbero indicare lo stesso fornitore. */
  reasons: string[];
};

/** Chiave della coppia, indipendente dall'ordine. */
export function pairKey(idA: string, idB: string): string {
  return idA < idB ? `${idA}|${idB}` : `${idB}|${idA}`;
}

function reasonsFor(a: Supplier, b: Supplier): string[] {
  const reasons: string[] = [];
  const vatA = String(a.vat ?? "").replace(/\s+/g, "");
  const vatB = String(b.vat ?? "").replace(/\s+/g, "");
  if (vatA && vatA === vatB) reasons.push("Stessa partita IVA");

  const ta = supplierNameTokens(a.name);
  const tb = supplierNameTokens(b.name);
  const ka = ta.join(" ");
  const kb = tb.join(" ");
  const ca = ta.join("");
  const cb = tb.join("");
  if (!ca || !cb) return reasons;

  if (ka === kb) reasons.push("Stesso nome a meno di punteggiatura e forma societaria");
  else if (ca === cb) reasons.push("Stesso nome scritto con spazi diversi");
  else {
    const shorter = Math.min(ca.length, cb.length);
    const max = shorter >= 10 ? 2 : shorter >= 6 ? 1 : 0;
    if (max > 0 && editDistance(ca, cb, max) <= max) reasons.push("Nomi quasi uguali (una o due lettere di differenza)");
    else {
      // parole in comune: almeno due parole significative condivise, e la maggior parte delle parole
      const sa = new Set(ta.filter((t) => t.length >= 3));
      const sb = new Set(tb.filter((t) => t.length >= 3));
      const shared = [...sa].filter((t) => sb.has(t)).length;
      const union = new Set([...sa, ...sb]).size;
      if (shared >= 2 && shared / union >= 0.6) reasons.push("Più parole del nome in comune");
    }
  }
  return reasons;
}

/**
 * Coppie di fornitori attivi che potrebbero essere lo stesso fornitore, escluse quelle ignorate.
 * È solo un elenco da verificare: un cognome in comune da solo non basta a segnalare la coppia.
 */
export function findPossibleDuplicates<S extends Supplier>(suppliers: S[], ignoredPairs: Iterable<string> = []): DuplicateSuggestion<S>[] {
  const ignored = new Set(ignoredPairs);
  const active = suppliers.filter((s) => !s.status || s.status === "active");
  const out: DuplicateSuggestion<S>[] = [];
  for (let i = 0; i < active.length; i++) {
    for (let j = i + 1; j < active.length; j++) {
      const a = active[i];
      const b = active[j];
      if (ignored.has(pairKey(a.id, b.id))) continue;
      const reasons = reasonsFor(a, b);
      if (reasons.length > 0) out.push({ a, b, reasons });
    }
  }
  return out.sort((x, y) => x.a.name.localeCompare(y.a.name, "it", { sensitivity: "base" }) || x.b.name.localeCompare(y.b.name, "it", { sensitivity: "base" }));
}
