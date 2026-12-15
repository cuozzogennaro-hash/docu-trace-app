import { supabase } from "@/integrations/supabase/client";

/**
 * Definizione unica di «articolo da riordinare» (Lista Acquisti = fonte di verità):
 * materia prima esaurita e non ancora segnata come riordinata.
 * Lo scoping per azienda è garantito dalla RLS di raw_materials.
 */
export function shoppingListQuery(columns: string, options?: { count?: "exact"; head?: boolean }) {
  return supabase
    .from("raw_materials")
    .select(columns as "*", options)
    .eq("is_out_of_stock", true)
    .is("reordered_at", null);
}

/** Conteggio esatto lato server, indipendente dal limite di 1000 righe. */
export function shoppingListCount() {
  return shoppingListQuery("id", { count: "exact", head: true });
}
