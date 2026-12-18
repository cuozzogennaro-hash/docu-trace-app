import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useOperatorSession } from "@/hooks/useOperatorSession";

export type ActivityProfile = "laboratorio" | "ristorazione" | "misto";

const KEY = "haccp.activityProfile";

export const ACTIVITY_LABELS: Record<ActivityProfile, { label: string; description: string; emoji: string }> = {
  laboratorio: {
    label: "Laboratorio / Negozio",
    description: "Macelleria, salumeria, gastronomia, ortofrutta, supermercato",
    emoji: "🥩",
  },
  ristorazione: {
    label: "Ristorazione",
    description: "Ristorante, pizzeria, bar, mensa, catering",
    emoji: "🍽️",
  },
  misto: {
    label: "Attività mista",
    description: "Combinazione (es. macelleria con cucina, gastronomia con somministrazione)",
    emoji: "🏪",
  },
};

function read(): ActivityProfile | null {
  try {
    const v = localStorage.getItem(KEY);
    return isProfile(v) ? v : null;
  } catch {
    return null;
  }
}

function isProfile(v: unknown): v is ActivityProfile {
  return v === "laboratorio" || v === "ristorazione" || v === "misto";
}

function writeCache(p: ActivityProfile) {
  try { localStorage.setItem(KEY, p); } catch { /* ignore */ }
}

/**
 * Fonte di verità: company_settings.activity_profile (per azienda).
 * localStorage è solo cache locale per evitare cambi di etichette al caricamento.
 */
type Status = "idle" | "loading" | "ready" | "error";
type State = { profile: ActivityProfile | null; status: Status; key: string | null };

let state: State = { profile: read(), status: "idle", key: null };
const listeners = new Set<() => void>();
function setState(patch: Partial<State>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

async function load(userId: string | null, operatorId: string | null, force = false) {
  const key = `${userId ?? ""}|${operatorId ?? ""}`;
  if (!userId && !operatorId) { setState({ key, status: "idle" }); return; }
  if (!force && state.key === key && state.status !== "idle") return;
  setState({ key, status: "loading" });
  try {
    let dbValue: unknown = null;
    if (userId) {
      const { data, error } = await supabase
        .from("company_settings")
        .select("activity_profile")
        .eq("user_id", userId)
        .maybeSingle();
      if (error) throw error;
      dbValue = (data as any)?.activity_profile ?? null;
    } else {
      const { data, error } = await supabase.rpc("operator_company" as any, { p_operator_id: operatorId });
      if (error || !(data as any)?.ok) throw error ?? new Error("operator_company");
      dbValue = (data as any)?.company?.activity_profile ?? null;
    }
    if (state.key !== key) return;
    if (isProfile(dbValue)) {
      writeCache(dbValue);
      setState({ profile: dbValue, status: "ready" });
      return;
    }
    // DB vuoto: migrazione silenziosa dalla cache locale (solo titolare, senza operatore attivo)
    const cached = read();
    if (userId && !operatorId && cached) {
      const { error } = await supabase
        .from("company_settings")
        .upsert({ user_id: userId, activity_profile: cached } as any, { onConflict: "user_id" });
      if (!error) { setState({ profile: cached, status: "ready" }); return; }
    }
    setState({ profile: null, status: "ready" });
  } catch {
    if (state.key === key) setState({ status: "error" });
  }
}

export function useActivityProfile() {
  const { user } = useAuth();
  const { operator } = useOperatorSession();
  const [, force] = useState(0);
  const userId = user?.id ?? null;
  const operatorId = operator?.id ?? null;

  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    return () => { listeners.delete(l); };
  }, []);

  useEffect(() => { load(userId, operatorId); }, [userId, operatorId]);

  /** Solo il titolare (sessione autenticata, nessun operatore attivo) può impostarlo. */
  const canEdit = !!userId && !operatorId;

  const setProfile = useCallback(async (p: ActivityProfile) => {
    if (!userId || operatorId) throw new Error("Solo il titolare può impostare il tipo di attività");
    const { error } = await supabase
      .from("company_settings")
      .upsert({ user_id: userId, activity_profile: p } as any, { onConflict: "user_id" });
    if (error) throw error;
    writeCache(p);
    setState({ profile: p, status: "ready" });
  }, [userId, operatorId]);

  const retry = useCallback(() => load(userId, operatorId, true), [userId, operatorId]);

  return { profile: state.profile, status: state.status, canEdit, setProfile, retry };
}

/**
 * Voci sidebar visibili per ogni profilo.
 * Le rotte rimangono SEMPRE accessibili: questo filtro influisce solo
 * sulla sidebar per ridurre il rumore visivo.
 */
export const NAV_VISIBILITY: Record<ActivityProfile, Set<string>> = {
  laboratorio: new Set([
    "/", "/sanificazione", "/temperature",
    "/ingresso", "/fornitori", "/produzione", "/archivio", "/ricorrenti", "/scadenze",
    "/clienti", "/acquisti",
    "/non-conformita", "/report", "/impostazioni", "/contatti",
  ]),
  ristorazione: new Set([
    "/", "/sanificazione", "/temperature",
    "/ingresso", "/fornitori", "/archivio", "/scadenze",
    "/produzione", "/ricorrenti", "/menu",
    "/abbattimenti", "/mantenimento", "/frittura",
    "/acquisti",
    "/non-conformita", "/report", "/impostazioni", "/contatti",
  ]),
  misto: new Set([
    "/", "/sanificazione", "/temperature",
    "/ingresso", "/fornitori", "/produzione", "/archivio", "/ricorrenti", "/scadenze",
    "/menu",
    "/abbattimenti", "/mantenimento", "/frittura",
    "/clienti", "/acquisti",
    "/non-conformita", "/report", "/impostazioni", "/contatti",
  ]),
};

/**
 * Etichetta dinamica della voce "Produzione" in base al profilo.
 * - ristorazione → "Ricette"
 * - altri → "Lavorazioni"
 */
export function productionLabel(profile: ActivityProfile | null): string {
  return profile === "ristorazione" ? "Ricette" : "Lavorazioni";
}

export function recurringLabel(profile: ActivityProfile | null): string {
  return profile === "ristorazione" ? "Ricette ricorrenti" : "Lavorazioni ricorrenti";
}

/**
 * Etichetta dinamica della voce "Prodotti" in Archivio in base al profilo.
 * - ristorazione → "Ricette"
 * - misto → "Lavorazioni/Ricette"
 * - laboratorio → "Prodotti"
 */
export function archiveProductsLabel(profile: ActivityProfile | null): string {
  if (profile === "ristorazione") return "Ricette";
  if (profile === "misto") return "Lavorazioni/Ricette";
  return "Prodotti";
}

/** I profili in cui il reparto Cucina è un reparto a tutti gli effetti. */
export function hasKitchen(profile: ActivityProfile | null): boolean {
  return profile === "ristorazione" || profile === "misto";
}