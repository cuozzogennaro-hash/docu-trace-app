// Gestione errori dell'anagrafica fornitori: regole pure di Unisci, Rinomina e Archivia.
// Nessun fornitore viene mai cancellato. Le stesse regole sono applicate dal database
// (funzioni supplier_merge, supplier_archive, supplier_restore e guardie sulla tabella):
// qui servono per l'anteprima e per i messaggi, il database resta l'autorità.

import { cleanSupplierName, normalizeSupplierName } from "@/lib/supplierNames";
import { findNameCollision, supplierStatus, type Supplier, type SupplierAlias } from "@/lib/suppliers";

export type MergeField =
  | "vat" | "fiscal_code" | "address" | "postal_code" | "city" | "province"
  | "phone" | "email" | "contact_person" | "notes";

/** Campi della scheda confrontati nell'unione, con l'etichetta mostrata al titolare. */
export const MERGE_FIELDS: { field: MergeField; label: string }[] = [
  { field: "vat", label: "Partita IVA" },
  { field: "fiscal_code", label: "Codice fiscale" },
  { field: "address", label: "Indirizzo" },
  { field: "postal_code", label: "CAP" },
  { field: "city", label: "Città" },
  { field: "province", label: "Provincia" },
  { field: "phone", label: "Telefono" },
  { field: "email", label: "Email" },
  { field: "contact_person", label: "Referente" },
  { field: "notes", label: "Note" },
];

export type FieldChoice = "source" | "target";
export type MergeConflict = { field: MergeField; label: string; source: string; target: string };

const val = (v: unknown) => String(v ?? "").trim();

/** Motivo per cui i due fornitori non si possono unire; null se l'unione è possibile. */
export function checkMergePair(source: Supplier | null | undefined, target: Supplier | null | undefined): string | null {
  if (!source || !target) return "Scegli i due fornitori da unire.";
  if (source.id === target.id) return "Un fornitore non può essere unito a se stesso.";
  if (source.user_id && target.user_id && source.user_id !== target.user_id) {
    return "I due fornitori appartengono ad aziende diverse: non si possono unire.";
  }
  if (supplierStatus(source) !== "active") return `«${source.name}» è già unito o archiviato e non può essere unito di nuovo.`;
  if (supplierStatus(target) !== "active") return `«${target.name}» è unito o archiviato: come principale serve un fornitore attivo.`;
  return null;
}

/** Campi compilati in modo diverso sui due fornitori: per ognuno decide il titolare. */
export function mergeConflicts(source: Supplier, target: Supplier): MergeConflict[] {
  return MERGE_FIELDS
    .map(({ field, label }) => ({ field, label, source: val(source[field]), target: val(target[field]) }))
    .filter((c) => c.source && c.target && c.source !== c.target);
}

export type MergePlan =
  | { ok: false; error: string; missing: MergeField[] }
  | {
    ok: true;
    /** Ingressi che passano dall'origine al principale. */
    moved: number;
    /** Ingressi del principale dopo l'unione. */
    totalAfter: number;
    /** Scheda del principale dopo l'unione. */
    fields: Record<MergeField, string | null>;
    /** Campi vuoti sul principale e presi dall'origine. */
    fromSource: MergeField[];
    conflicts: MergeConflict[];
    /** Scelte da inviare al database: solo i campi in conflitto. */
    choices: Partial<Record<MergeField, FieldChoice>>;
    /** Frase mostrata prima della conferma. */
    summary: string;
  };

/**
 * Anteprima dell'unione di «source» dentro «target». Un campo compilato da una sola parte vince;
 * se i valori sono diversi serve la scelta del titolare, campo per campo: mai una sovrascrittura silenziosa.
 */
export function planMerge(input: {
  source: Supplier | null | undefined;
  target: Supplier | null | undefined;
  sourceEntries: number;
  targetEntries: number;
  choices?: Partial<Record<MergeField, FieldChoice>>;
}): MergePlan {
  const { source, target, sourceEntries, targetEntries } = input;
  const blocked = checkMergePair(source, target);
  if (blocked || !source || !target) return { ok: false, error: blocked ?? "Scegli i due fornitori da unire.", missing: [] };
  const conflicts = mergeConflicts(source, target);
  const picked = input.choices ?? {};
  const missing = conflicts.filter((c) => picked[c.field] !== "source" && picked[c.field] !== "target").map((c) => c.field);
  if (missing.length > 0) {
    return { ok: false, error: "Scegli quale valore tenere per ogni dato diverso tra i due fornitori.", missing };
  }
  const fields = {} as Record<MergeField, string | null>;
  const fromSource: MergeField[] = [];
  const choices: Partial<Record<MergeField, FieldChoice>> = {};
  for (const { field } of MERGE_FIELDS) {
    const s = val(source[field]);
    const t = val(target[field]);
    if (s && !t) { fields[field] = s; fromSource.push(field); }
    else if (s && t && s !== t) { choices[field] = picked[field]; fields[field] = picked[field] === "source" ? s : t; }
    else fields[field] = t || null;
  }
  const moved = Math.max(0, sourceEntries);
  return {
    ok: true,
    moved,
    totalAfter: Math.max(0, targetEntries) + moved,
    fields,
    fromSource,
    conflicts,
    choices,
    summary: `Sposto ${moved} ingress${moved === 1 ? "o" : "i"} da «${source.name}» a «${target.name}». «${source.name}» non verrà cancellato: resterà archiviato come alias di «${target.name}».`,
  };
}

/** Motivo per cui il fornitore non si può archiviare; null se si può. Solo fornitori senza ingressi collegati. */
export function checkArchive(supplier: Supplier, linkedEntries: number): string | null {
  const status = supplierStatus(supplier);
  if (status === "merged") return `«${supplier.name}» è già unito a un altro fornitore.`;
  if (status === "archived") return `«${supplier.name}» è già archiviato.`;
  if (linkedEntries > 0) {
    return `«${supplier.name}» ha ${linkedEntries} ingress${linkedEntries === 1 ? "o collegato" : "i collegati"} e non può essere archiviato. Se è un doppione usa Unisci; se il nome è sbagliato usa Rinomina.`;
  }
  return null;
}

/** Motivo per cui il fornitore non si può ripristinare; null se si può. */
export function checkRestore(supplier: Supplier): string | null {
  const status = supplierStatus(supplier);
  if (status === "active") return `«${supplier.name}» è già nella lista attiva.`;
  if (status === "merged") return `«${supplier.name}» è unito a un altro fornitore e non si ripristina: i suoi ingressi sono sotto il principale.`;
  return null;
}

export type RenameCheck =
  | { ok: false; error: string; collision: Supplier | null }
  | {
    ok: true;
    name: string;
    /** Il nome scritto cambia (anche solo maiuscole o spazi). */
    changed: boolean;
    /** Il vecchio nome resta come alias (cambia anche a meno di spazi e maiuscole). */
    aliasSaved: boolean;
  };

/**
 * Controllo della rinomina: il nuovo nome non può coincidere (a meno di spazi e maiuscole) con un altro
 * fornitore della stessa azienda o con un suo alias. In quel caso si usa Unisci, non un doppione mascherato.
 */
export function checkRename(suppliers: Supplier[], aliases: SupplierAlias[], self: Supplier | null, newName: string): RenameCheck {
  const name = cleanSupplierName(newName);
  if (!name) return { ok: false, error: "Il nome del fornitore è obbligatorio.", collision: null };
  if (self && supplierStatus(self) !== "active" && name !== self.name) {
    return { ok: false, error: "Un fornitore archiviato o unito non può essere rinominato: prima va ripristinato.", collision: null };
  }
  const collision = findNameCollision(suppliers, self?.id ?? null, name, aliases);
  if (collision && self && supplierStatus(collision) === "merged") {
    return {
      ok: false,
      error: `«${collision.name}» è il nome di un fornitore già unito a questo: resta come altro nome (alias) e non può tornare a essere il nome principale.`,
      collision,
    };
  }
  if (collision) {
    const how = normalizeSupplierName(collision.name) === normalizeSupplierName(name)
      ? `Esiste già il fornitore «${collision.name}»`
      : `«${name}» è già un altro nome del fornitore «${collision.name}»`;
    const state = supplierStatus(collision) === "archived" ? " (archiviato: puoi ripristinarlo dalla vista Archiviati)" : "";
    return {
      ok: false,
      error: self
        ? `${how}${state}. Se sono lo stesso fornitore usa «Unisci» invece di rinominare.`
        : `${how}${state}. Non serve aggiungerlo di nuovo.`,
      collision,
    };
  }
  const changed = !!self && name !== self.name;
  return { ok: true, name, changed, aliasSaved: changed && normalizeSupplierName(self!.name) !== normalizeSupplierName(name) };
}
