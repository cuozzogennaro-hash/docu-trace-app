// Accesso al database per l'anagrafica fornitori dell'azienda (sessione del titolare).
import { supabase } from "@/integrations/supabase/client";
import { fetchAllPages } from "@/lib/fetchAllPages";
import { ensureSupplier, type SupplierAlias, type SupplierRef, type SupplierStore } from "@/lib/suppliers";

/** La tabella non c'è ancora: la modifica al database della Fase 3 non è stata applicata. */
function isMissingTable(error: any): boolean {
  return ["PGRST205", "42P01"].includes(String(error?.code ?? ""));
}

/**
 * Alias dei fornitori dell'azienda, letti per intero.
 * null = unione, alias e archiviazione non sono ancora attivi nel database (nessun alias può esistere);
 * ogni altro errore di lettura viene rilanciato.
 */
export async function fetchSupplierAliases(userId: string): Promise<SupplierAlias[] | null> {
  const probe = await (supabase as any).from("supplier_aliases").select("id").limit(1);
  if (probe.error && isMissingTable(probe.error)) return null;
  return fetchAllPages<SupplierAlias>("Alias dei fornitori", () => (supabase as any)
    .from("supplier_aliases")
    .select("id, supplier_id, alias_name, source, created_at")
    .eq("user_id", userId)
    .order("alias_name")
    .order("id", { ascending: true }));
}

export function supplierStoreFor(userId: string): SupplierStore {
  return {
    list: () => fetchAllPages<SupplierRef>("Lista fornitori", () => supabase
      .from("suppliers")
      .select("*")
      .eq("user_id", userId)
      .order("name")
      .order("id", { ascending: true }) as any),
    aliases: async () => (await fetchSupplierAliases(userId)) ?? [],
    create: async (name) => {
      const { data, error } = await supabase
        .from("suppliers")
        .insert({ user_id: userId, name })
        .select("id, name")
        .single();
      if (error) throw error;
      return data as SupplierRef;
    },
  };
}

/** Trova o crea il fornitore dell'azienda con questo nome; null se il nome è vuoto. */
export function ensureSupplierFor(userId: string, rawName: string | null | undefined): Promise<SupplierRef | null> {
  return ensureSupplier(supplierStoreFor(userId), rawName);
}

/** Coppie di possibili doppioni che il titolare ha scelto di ignorare (chiavi di pairKey). Vuoto se la funzione non è ancora attiva. */
export async function fetchIgnoredDuplicatePairs(userId: string): Promise<string[]> {
  const probe = await (supabase as any).from("supplier_ignored_duplicates").select("id").limit(1);
  if (probe.error && isMissingTable(probe.error)) return [];
  const rows = await fetchAllPages<{ supplier_a_id: string; supplier_b_id: string }>("Possibili doppioni ignorati", () => (supabase as any)
    .from("supplier_ignored_duplicates")
    .select("supplier_a_id, supplier_b_id")
    .eq("user_id", userId)
    .order("id", { ascending: true }));
  return rows.map((r) => `${r.supplier_a_id}|${r.supplier_b_id}`);
}
