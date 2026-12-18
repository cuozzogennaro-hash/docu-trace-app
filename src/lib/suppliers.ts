// Anagrafica fornitori: regole pure (nessun accesso al database).
// - Un fornitore per azienda per nome normalizzato (vedi supplierNames.ts): stessa
//   regola dell'indice univoco e del collegamento automatico nel database.
// - Nessuna unione per somiglianza.

import { cleanSupplierName, normalizeSupplierName, type SupplierGroup } from "@/lib/supplierNames";

export type Supplier = {
  id: string;
  name: string;
  vat?: string | null;
  address?: string | null;
  postal_code?: string | null;
  city?: string | null;
  province?: string | null;
  fiscal_code?: string | null;
  phone?: string | null;
  email?: string | null;
  contact_person?: string | null;
  notes?: string | null;
};

export type SupplierRef = { id: string; name: string };

/** Accesso ai fornitori dell'azienda, iniettabile nei test. */
export type SupplierStore = {
  list(): Promise<SupplierRef[]>;
  /** Crea il fornitore con il solo nome; in caso di doppione l'errore ha code "23505". */
  create(name: string): Promise<SupplierRef>;
};

export function isUniqueViolation(error: any): boolean {
  return String(error?.code ?? "") === "23505" || /duplicate key|unique constraint/i.test(String(error?.message ?? ""));
}

function findByName<T extends { name: string }>(list: T[], name: string): T | undefined {
  const key = normalizeSupplierName(name);
  return key ? list.find((s) => normalizeSupplierName(s.name) === key) : undefined;
}

/**
 * Trova il fornitore con lo stesso nome (a meno di spazi e maiuscole) o lo crea con il solo nome.
 * Restituisce l'identificativo e il nome ripulito da scrivere sull'ingresso; null se il nome è vuoto.
 * Se un altro salvataggio crea lo stesso fornitore nello stesso istante, riusa quello.
 * Un errore reale viene rilanciato con un messaggio in italiano: mai un fallimento silenzioso.
 */
export async function ensureSupplier(store: SupplierStore, rawName: string | null | undefined): Promise<SupplierRef | null> {
  const name = cleanSupplierName(rawName);
  if (!name) return null;
  try {
    const existing = findByName(await store.list(), name);
    if (existing) return { id: existing.id, name };
    try {
      const created = await store.create(name);
      return { id: created.id, name };
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      const again = findByName(await store.list(), name);
      if (again) return { id: again.id, name };
      throw e;
    }
  } catch (e: any) {
    throw new Error(`Fornitore «${name}» non salvato nella lista fornitori${e?.message ? ` (${e.message})` : ""}. Riprova.`);
  }
}

export type FieldCheck = { ok: true; value: string | null } | { ok: false; error: string };

/** Partita IVA italiana: facoltativa; toglie spazi e prefisso IT; se compilata deve avere 11 cifre. */
export function checkVat(raw: string | null | undefined): FieldCheck {
  const v = String(raw ?? "").replace(/\s+/g, "").toUpperCase().replace(/^IT/, "");
  if (!v) return { ok: true, value: null };
  if (!/^\d{11}$/.test(v)) return { ok: false, error: "Partita IVA non valida: deve avere 11 cifre." };
  return { ok: true, value: v };
}

/** Email: facoltativa; se compilata deve avere un formato valido. */
export function checkEmail(raw: string | null | undefined): FieldCheck {
  const v = String(raw ?? "").trim();
  if (!v) return { ok: true, value: null };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return { ok: false, error: "Email non valida." };
  return { ok: true, value: v };
}

/** Altro fornitore della stessa azienda che ha già questo nome (a meno di spazi e maiuscole). */
export function findNameCollision<T extends SupplierRef>(list: T[], selfId: string | null, newName: string): T | null {
  const key = normalizeSupplierName(newName);
  if (!key) return null;
  return list.find((s) => s.id !== selfId && normalizeSupplierName(s.name) === key) ?? null;
}

/** Scheda da completare: manca la partita IVA o l'indirizzo. */
export function isSupplierIncomplete(s: Supplier): boolean {
  return !String(s.vat ?? "").trim() || !String(s.address ?? "").trim();
}

export function supplierAddressLine(s: Supplier): string {
  const cityPart = [s.postal_code, s.city].map((x) => String(x ?? "").trim()).filter(Boolean).join(" ");
  const prov = String(s.province ?? "").trim();
  return [String(s.address ?? "").trim(), [cityPart, prov ? `(${prov})` : ""].filter(Boolean).join(" ")].filter(Boolean).join(", ");
}

export function supplierContactsLine(s: Supplier): string {
  return [s.phone, s.email, s.contact_person].map((x) => String(x ?? "").trim()).filter(Boolean).join(" · ");
}

export type SupplierEntry = {
  supplier_id?: string | null;
  supplier_name?: string | null;
  document_date?: string | null;
  created_at?: string | null;
};

export type SupplierWithEntries<S extends Supplier = Supplier> = { supplier: S; total: number; last_date: string | null };

export type SupplierOverview<S extends Supplier = Supplier> = {
  /** Fornitori in anagrafica, in ordine alfabetico, con ingressi e ultima data. */
  items: SupplierWithEntries<S>[];
  /** Nomi presenti solo sugli ingressi, senza fornitore in anagrafica. */
  legacy: SupplierGroup[];
  /** Ingressi senza nome fornitore e senza collegamento. */
  withoutSupplier: number;
};

function entryDate(e: SupplierEntry): string | null {
  const d = e.document_date || e.created_at;
  return d ? String(d).slice(0, 10) : null;
}

/** Indice per attribuire un ingresso al suo fornitore: prima il collegamento, poi il nome normalizzato. */
export function supplierMatcher<S extends Supplier>(suppliers: S[]): (e: SupplierEntry) => S | null {
  const byId = new Map(suppliers.map((s) => [s.id, s]));
  const byKey = new Map(suppliers.map((s) => [normalizeSupplierName(s.name), s]));
  return (e) => {
    const linked = e.supplier_id ? byId.get(e.supplier_id) : undefined;
    if (linked) return linked;
    const key = normalizeSupplierName(e.supplier_name);
    return (key && byKey.get(key)) || null;
  };
}

/**
 * Unisce anagrafica e ingressi: per ogni fornitore numero di ingressi e ultima data;
 * gli ingressi con un nome che non è in anagrafica restano visibili a parte, così nessun fornitore sparisce.
 */
export function buildSupplierOverview<S extends Supplier>(suppliers: S[], entries: SupplierEntry[]): SupplierOverview<S> {
  const match = supplierMatcher(suppliers);
  const stats = new Map<string, { total: number; last_date: string | null }>();
  const unlinked: SupplierEntry[] = [];
  for (const e of entries ?? []) {
    const s = match(e);
    if (!s) { unlinked.push(e); continue; }
    const st = stats.get(s.id) ?? { total: 0, last_date: null };
    st.total++;
    const d = entryDate(e);
    if (d && (!st.last_date || d > st.last_date)) st.last_date = d;
    stats.set(s.id, st);
  }
  // Raggruppamento dei nomi non in anagrafica: stessa regola della Fase 1.
  const groups = new Map<string, { spellings: Map<string, number>; total: number; last_date: string | null }>();
  let withoutSupplier = 0;
  for (const e of unlinked) {
    const key = normalizeSupplierName(e.supplier_name);
    if (!key) { withoutSupplier++; continue; }
    const g = groups.get(key) ?? { spellings: new Map<string, number>(), total: 0, last_date: null };
    const spelling = cleanSupplierName(e.supplier_name);
    g.spellings.set(spelling, (g.spellings.get(spelling) ?? 0) + 1);
    g.total++;
    const d = entryDate(e);
    if (d && (!g.last_date || d > g.last_date)) g.last_date = d;
    groups.set(key, g);
  }
  const legacy = Array.from(groups.entries()).map(([key, g]) => ({
    key,
    name: Array.from(g.spellings.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "it"))[0][0],
    total: g.total,
    last_date: g.last_date,
  })).sort((a, b) => a.name.localeCompare(b.name, "it", { sensitivity: "base" }) || a.key.localeCompare(b.key));
  const items = suppliers
    .map((supplier) => ({ supplier, ...(stats.get(supplier.id) ?? { total: 0, last_date: null }) }))
    .sort((a, b) => a.supplier.name.localeCompare(b.supplier.name, "it", { sensitivity: "base" }) || a.supplier.id.localeCompare(b.supplier.id));
  return { items, legacy, withoutSupplier };
}
