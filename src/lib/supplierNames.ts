// Fornitori ricavati dal nome scritto negli ingressi merce (testo libero).
// Si uniscono solo le scritture identiche dopo aver tolto spazi iniziali/finali,
// ridotto gli spazi multipli e ignorato maiuscole/minuscole. Nessuna unione per
// somiglianza: «Disomma» e «Di somma» restano due fornitori distinti.

export type SupplierSourceRow = {
  supplier_name?: string | null;
  document_date?: string | null;
  created_at?: string | null;
};

export type SupplierGroup = {
  /** Chiave di confronto (nome normalizzato). */
  key: string;
  /** Scrittura più usata, senza spazi iniziali/finali. */
  name: string;
  /** Numero di ingressi. */
  total: number;
  /** Data dell'ultimo ingresso (AAAA-MM-GG): data documento, altrimenti data di inserimento. */
  last_date: string | null;
};

export type SupplierGrouping = {
  suppliers: SupplierGroup[];
  /** Ingressi senza nome fornitore. */
  withoutSupplier: number;
};

/** Nome ripulito da salvare: niente spazi agli estremi, spazi multipli ridotti a uno; stringa vuota se manca. */
export function cleanSupplierName(name: string | null | undefined): string {
  if (name == null) return "";
  return String(name).replace(/\s+/g, " ").trim();
}

/** Chiave di confronto del nome fornitore; stringa vuota se il nome manca. */
export function normalizeSupplierName(name: string | null | undefined): string {
  return cleanSupplierName(name).toLocaleLowerCase("it");
}

function entryDate(r: SupplierSourceRow): string | null {
  const d = r.document_date || r.created_at;
  return d ? String(d).slice(0, 10) : null;
}

/** Raggruppa gli ingressi per fornitore, in ordine alfabetico. */
export function groupSuppliers(rows: SupplierSourceRow[]): SupplierGrouping {
  const groups = new Map<string, { spellings: Map<string, number>; total: number; last_date: string | null }>();
  let withoutSupplier = 0;
  for (const r of rows ?? []) {
    const key = normalizeSupplierName(r.supplier_name);
    if (!key) { withoutSupplier++; continue; }
    let g = groups.get(key);
    if (!g) { g = { spellings: new Map(), total: 0, last_date: null }; groups.set(key, g); }
    const spelling = String(r.supplier_name).trim();
    g.spellings.set(spelling, (g.spellings.get(spelling) ?? 0) + 1);
    g.total++;
    const d = entryDate(r);
    if (d && (!g.last_date || d > g.last_date)) g.last_date = d;
  }
  const suppliers = Array.from(groups.entries()).map(([key, g]) => {
    const name = Array.from(g.spellings.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "it"))[0][0];
    return { key, name, total: g.total, last_date: g.last_date };
  });
  suppliers.sort((a, b) => a.name.localeCompare(b.name, "it", { sensitivity: "base" }) || a.key.localeCompare(b.key));
  return { suppliers, withoutSupplier };
}
