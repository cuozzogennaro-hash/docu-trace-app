// Anagrafica fornitori: regole pure (nessun accesso al database).
// - Un fornitore per azienda per nome normalizzato (vedi supplierNames.ts): stessa
//   regola dell'indice univoco e del collegamento automatico nel database.
// - Nessuna unione per somiglianza: due fornitori si uniscono solo con «Unisci», su conferma del titolare.
// - Un fornitore non si cancella mai: può essere attivo, archiviato (ripristinabile) o unito a un altro.
//   Il nome di un fornitore unito e il vecchio nome dopo una rinomina restano come alias del principale.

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
  user_id?: string | null;
  /** Assente = attivo (database non ancora aggiornato). */
  status?: SupplierStatus | null;
  merged_into_supplier_id?: string | null;
  merged_at?: string | null;
  archived_at?: string | null;
};

export type SupplierStatus = "active" | "archived" | "merged";

export type SupplierRef = { id: string; name: string; status?: SupplierStatus | null; merged_into_supplier_id?: string | null };

/** Altro nome di un fornitore: nome di un fornitore unito o vecchio nome dopo una rinomina. */
export type SupplierAlias = { id?: string; supplier_id: string; alias_name: string; source?: string | null; created_at?: string | null };

export function supplierStatus(s: { status?: SupplierStatus | null } | null | undefined): SupplierStatus {
  return s?.status === "archived" || s?.status === "merged" ? s.status : "active";
}
export const isActiveSupplier = (s: { status?: SupplierStatus | null }) => supplierStatus(s) === "active";

/** Segue le unioni fino al fornitore principale (non unito). */
export function principalOf<T extends SupplierRef>(list: T[], s: T): T {
  const byId = new Map(list.map((x) => [x.id, x]));
  let cur = s;
  for (let hops = 0; hops < 10 && supplierStatus(cur) === "merged" && cur.merged_into_supplier_id; hops++) {
    const next = byId.get(cur.merged_into_supplier_id);
    if (!next) break;
    cur = next;
  }
  return cur;
}

export type SupplierMatch<T> = {
  /** Fornitore principale a cui va collegato l'ingresso. */
  supplier: T;
  /** name: stesso nome; alias: altro nome del principale; merged: nome di un fornitore unito. */
  via: "name" | "alias" | "merged";
  /** Il fornitore è archiviato: al salvataggio dell'ingresso torna attivo. */
  reactivates: boolean;
};

/**
 * Fornitore a cui appartiene un nome: prima i fornitori, poi gli alias della stessa azienda.
 * Stessa regola del collegamento automatico nel database; null se il nome è nuovo.
 */
export function resolveSupplierByName<T extends SupplierRef>(list: T[], aliases: SupplierAlias[], name: string | null | undefined): SupplierMatch<T> | null {
  const key = normalizeSupplierName(name);
  if (!key) return null;
  let via: SupplierMatch<T>["via"] = "name";
  let found = list.find((s) => normalizeSupplierName(s.name) === key);
  if (!found) {
    const alias = (aliases ?? []).find((a) => normalizeSupplierName(a.alias_name) === key);
    found = alias ? list.find((s) => s.id === alias.supplier_id) : undefined;
    via = "alias";
  }
  if (!found) return null;
  const principal = principalOf(list, found);
  if (principal.id !== found.id && via === "name") via = "merged";
  return { supplier: principal, via, reactivates: supplierStatus(principal) === "archived" };
}

/** Accesso ai fornitori dell'azienda, iniettabile nei test. */
export type SupplierStore = {
  list(): Promise<SupplierRef[]>;
  /** Alias dell'azienda; assente o vuoto se non ce ne sono. */
  aliases?(): Promise<SupplierAlias[]>;
  /** Crea il fornitore con il solo nome; in caso di doppione l'errore ha code "23505". */
  create(name: string): Promise<SupplierRef>;
};

export function isUniqueViolation(error: any): boolean {
  return String(error?.code ?? "") === "23505" || /duplicate key|unique constraint/i.test(String(error?.message ?? ""));
}

/**
 * Trova il fornitore con lo stesso nome (a meno di spazi e maiuscole) o lo crea con il solo nome.
 * Un alias o il nome di un fornitore unito portano al fornitore principale (con il suo nome):
 * non si ricrea mai il doppione. Un fornitore archiviato viene riusato e torna attivo al salvataggio.
 * Restituisce l'identificativo e il nome da scrivere sull'ingresso; null se il nome è vuoto.
 * Se un altro salvataggio crea lo stesso fornitore nello stesso istante, riusa quello.
 * Un errore reale viene rilanciato con un messaggio in italiano: mai un fallimento silenzioso.
 */
export async function ensureSupplier(store: SupplierStore, rawName: string | null | undefined): Promise<SupplierRef | null> {
  const name = cleanSupplierName(rawName);
  if (!name) return null;
  const find = async () => {
    const [list, aliases] = await Promise.all([store.list(), store.aliases ? store.aliases() : Promise.resolve([])]);
    const m = resolveSupplierByName(list, aliases, name);
    return m ? { id: m.supplier.id, name: m.via === "name" ? name : m.supplier.name } : null;
  };
  try {
    const existing = await find();
    if (existing) return existing;
    try {
      const created = await store.create(name);
      return { id: created.id, name };
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      const again = await find();
      if (again) return again;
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

/**
 * Altro fornitore della stessa azienda che ha già questo nome (a meno di spazi e maiuscole),
 * come nome proprio o come alias. Per un alias o un fornitore unito restituisce il principale.
 */
export function findNameCollision<T extends SupplierRef>(list: T[], selfId: string | null, newName: string, aliases: SupplierAlias[] = []): T | null {
  const m = resolveSupplierByName(list, aliases.filter((a) => a.supplier_id !== selfId), newName);
  if (!m || m.supplier.id === selfId) {
    // stesso nome di un fornitore unito a questo: resta un doppione da non ricreare
    const key = normalizeSupplierName(newName);
    return (key && list.find((s) => s.id !== selfId && normalizeSupplierName(s.name) === key)) || null;
  }
  return m.supplier;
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
  /** Fornitori attivi in anagrafica, in ordine alfabetico, con ingressi e ultima data. */
  items: SupplierWithEntries<S>[];
  /** Fornitori archiviati (di norma senza ingressi). I fornitori uniti non compaiono: i loro ingressi sono del principale. */
  archived: SupplierWithEntries<S>[];
  /** Nomi presenti solo sugli ingressi, senza fornitore in anagrafica. */
  legacy: SupplierGroup[];
  /** Ingressi senza nome fornitore e senza collegamento. */
  withoutSupplier: number;
};

function entryDate(e: SupplierEntry): string | null {
  const d = e.document_date || e.created_at;
  return d ? String(d).slice(0, 10) : null;
}

/**
 * Indice per attribuire un ingresso al suo fornitore principale: prima il collegamento, poi il nome
 * normalizzato, poi gli alias. Un fornitore unito rimanda sempre al principale.
 */
export function supplierMatcher<S extends Supplier>(suppliers: S[], aliases: SupplierAlias[] = []): (e: SupplierEntry) => S | null {
  const principal = new Map(suppliers.map((s) => [s.id, principalOf(suppliers, s)]));
  const byId = principal;
  const byKey = new Map<string, S>();
  for (const a of aliases ?? []) {
    const p = principal.get(a.supplier_id);
    if (p) byKey.set(normalizeSupplierName(a.alias_name), p);
  }
  // il nome di un fornitore ha la precedenza sugli alias
  for (const s of suppliers) byKey.set(normalizeSupplierName(s.name), principal.get(s.id)!);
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
export function buildSupplierOverview<S extends Supplier>(suppliers: S[], entries: SupplierEntry[], aliases: SupplierAlias[] = []): SupplierOverview<S> {
  const match = supplierMatcher(suppliers, aliases);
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
  const withStats = (status: SupplierStatus) => suppliers
    .filter((s) => supplierStatus(s) === status)
    .map((supplier) => ({ supplier, ...(stats.get(supplier.id) ?? { total: 0, last_date: null }) }))
    .sort((a, b) => a.supplier.name.localeCompare(b.supplier.name, "it", { sensitivity: "base" }) || a.supplier.id.localeCompare(b.supplier.id));
  return { items: withStats("active"), archived: withStats("archived"), legacy, withoutSupplier };
}
