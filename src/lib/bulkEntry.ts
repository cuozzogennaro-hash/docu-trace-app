// Inserimento in blocco di temperature e sanificazioni: si compila l'intera
// pagina e si conferma una sola volta.

/** Nome salvato nel registro quando registra il titolare (nessun operatore attivo). */
export const OWNER_OPERATOR_NAME = "Amministratore";

export type TemperatureEntry = { assetId: string; temperature: number };

/** Legge i valori digitati: i campi vuoti si saltano, la virgola vale come punto. */
export function parseTemperatureEntries(values: Record<string, string>): {
  entries: TemperatureEntry[];
  invalid: string[];
} {
  const entries: TemperatureEntry[] = [];
  const invalid: string[] = [];
  for (const [assetId, raw] of Object.entries(values)) {
    const text = (raw ?? "").trim().replace(",", ".");
    if (!text) continue;
    const n = Number(text);
    if (Number.isFinite(n)) entries.push({ assetId, temperature: n });
    else invalid.push(assetId);
  }
  return { entries, invalid };
}
