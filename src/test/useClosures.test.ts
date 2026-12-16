import { describe, it, expect, vi } from "vitest";

let response: any = { data: null, error: null };
vi.mock("@/integrations/supabase/client", () => {
  const builder: any = {
    select: () => builder,
    eq: () => builder,
    order: () => Promise.resolve(response),
  };
  return { supabase: { from: () => builder, rpc: () => Promise.resolve(response) } };
});
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: null }) }));
vi.mock("@/hooks/useOperatorSession", () => ({ useOperatorSession: () => ({ operator: null }) }));

import { loadClosures } from "@/hooks/useClosures";

describe("lettura giorni di chiusura", () => {
  it("funzione non ancora attiva nel database: nessun giorno chiuso, nessun errore", async () => {
    response = { data: null, error: { code: "PGRST205", message: "Could not find the table 'public.closure_periods' in the schema cache" } };
    expect(await loadClosures({ userId: "u1" })).toEqual({ status: "unavailable", data: { weeklyRules: [], periods: [] } });
    response = { data: null, error: { code: "PGRST202", message: "Could not find the function public.operator_closures" } };
    expect(await loadClosures({ operatorId: "o1" })).toEqual({ status: "unavailable", data: { weeklyRules: [], periods: [] } });
  });
  it("errore di lettura: nessun giorno risulta chiuso", async () => {
    response = { data: null, error: { code: "500", message: "boom" } };
    expect(await loadClosures({ userId: "u1" })).toEqual({ status: "error", data: { weeklyRules: [], periods: [] } });
  });
  it("account senza chiusure: elenco vuoto", async () => {
    response = { data: [], error: null };
    expect(await loadClosures({ userId: "u1" })).toEqual({ status: "ready", data: { weeklyRules: [], periods: [] } });
  });
});
