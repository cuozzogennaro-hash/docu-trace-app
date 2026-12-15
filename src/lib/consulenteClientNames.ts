export const NO_CLIENT_NAME = "—";

export type ConsulenteClientNameRow = {
  client_id: string | null;
  business_name: string | null;
};

function clean(value: string | null | undefined): string | null {
  const v = (value ?? "").trim();
  return v === "" ? null : v;
}

/** Mappa id cliente → ragione sociale dalle righe di consulente_client_names(). */
export function buildClientNameMap(
  rows: ConsulenteClientNameRow[] | null | undefined,
): Map<string, string> {
  const map = new Map<string, string>();
  for (const r of rows ?? []) {
    const name = clean(r?.business_name);
    if (r?.client_id && name) map.set(r.client_id, name);
  }
  return map;
}

/** Priorità: 1) nome dalla RPC, 2) profiles.business_name, 3) nessun nome (null). */
export function resolveClientName(
  clientId: string,
  rpcNames: Map<string, string>,
  profileName: string | null | undefined,
): string | null {
  return rpcNames.get(clientId) ?? clean(profileName);
}

export function displayClientName(name: string | null | undefined): string {
  return clean(name) ?? NO_CLIENT_NAME;
}
