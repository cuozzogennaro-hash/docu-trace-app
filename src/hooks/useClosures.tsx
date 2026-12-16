import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useOperatorSession } from "@/hooks/useOperatorSession";
import { EMPTY_CLOSURES, type ClosureData } from "@/lib/closures";

// ready = dati letti; unavailable = la funzione non è ancora attiva nel database
// (tabelle assenti): nessun giorno risulta chiuso e le pagine restano come prima.
export type ClosuresStatus = "ready" | "unavailable" | "error";
export type ClosuresResult = { data: ClosureData; status: ClosuresStatus };

function isMissing(error: any): boolean {
  const code = String(error?.code ?? "");
  const msg = String(error?.message ?? "");
  return (
    code === "PGRST205" || code === "PGRST202" || code === "42P01" || code === "42883" ||
    /could not find the (table|function)|does not exist|schema cache/i.test(msg)
  );
}

function failed(error: any): ClosuresResult {
  return { data: EMPTY_CLOSURES, status: isMissing(error) ? "unavailable" : "error" };
}

/**
 * Legge i giorni di chiusura dell'azienda. Con sessione titolare legge le tabelle
 * (protette per azienda); con il solo accesso operatore usa la funzione di sola lettura.
 * In caso di errore non risulta mai chiuso alcun giorno.
 */
export async function loadClosures(opts: { userId?: string | null; operatorId?: string | null }): Promise<ClosuresResult> {
  try {
    if (opts.userId) {
      const [rules, periods] = await Promise.all([
        supabase.from("closure_weekly_rules" as any).select("weekdays, valid_from").eq("user_id", opts.userId).order("valid_from"),
        supabase.from("closure_periods" as any).select("id, start_date, end_date, label").eq("user_id", opts.userId).order("start_date"),
      ]);
      if (rules.error) return failed(rules.error);
      if (periods.error) return failed(periods.error);
      return {
        status: "ready",
        data: {
          weeklyRules: ((rules.data as any[]) ?? []).map((r) => ({ weekdays: (r.weekdays ?? []).map(Number), valid_from: r.valid_from })),
          periods: ((periods.data as any[]) ?? []).map((p) => ({ id: p.id, start_date: p.start_date, end_date: p.end_date, label: p.label ?? null })),
        },
      };
    }
    if (opts.operatorId) {
      const { data, error } = await supabase.rpc("operator_closures" as any, { p_operator_id: opts.operatorId });
      if (error) return failed(error);
      const payload = data as any;
      if (!payload?.ok) return { data: EMPTY_CLOSURES, status: "ready" };
      return {
        status: "ready",
        data: {
          weeklyRules: (payload.weekly_rules ?? []).map((r: any) => ({ weekdays: (r.weekdays ?? []).map(Number), valid_from: r.valid_from })),
          periods: (payload.periods ?? []).map((p: any) => ({ id: p.id, start_date: p.start_date, end_date: p.end_date, label: p.label ?? null })),
        },
      };
    }
  } catch (e) {
    return failed(e);
  }
  return { data: EMPTY_CLOSURES, status: "ready" };
}

export const closuresKey = (userId?: string | null, operatorId?: string | null) =>
  ["closures", userId ?? null, userId ? null : operatorId ?? null] as const;

export function useClosures() {
  const { user } = useAuth();
  const { operator } = useOperatorSession();
  const userId = user?.id ?? null;
  const operatorId = operator?.id ?? null;
  const query = useQuery({
    queryKey: closuresKey(userId, operatorId),
    queryFn: () => loadClosures({ userId, operatorId }),
    enabled: !!userId || !!operatorId,
    staleTime: 60_000,
    retry: false,
  });
  return {
    data: query.data?.data ?? EMPTY_CLOSURES,
    status: (query.isLoading ? "loading" : query.data?.status ?? "ready") as ClosuresStatus | "loading",
    /** Solo il titolare, senza operatore attivo, può modificare le chiusure. */
    canEdit: !!userId && !operator,
    userId,
    refetch: query.refetch,
  };
}
