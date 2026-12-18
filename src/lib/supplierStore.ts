// Accesso al database per l'anagrafica fornitori dell'azienda (sessione del titolare).
import { supabase } from "@/integrations/supabase/client";
import { fetchAllPages } from "@/lib/fetchAllPages";
import { ensureSupplier, type SupplierRef, type SupplierStore } from "@/lib/suppliers";

export function supplierStoreFor(userId: string): SupplierStore {
  return {
    list: () => fetchAllPages<SupplierRef>("Lista fornitori", () => supabase
      .from("suppliers")
      .select("id, name")
      .eq("user_id", userId)
      .order("name")
      .order("id", { ascending: true })),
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
