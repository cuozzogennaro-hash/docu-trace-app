// Collega a ogni riga la sua attrezzatura cercandola per identificativo.
// Serve per i registri la cui colonna asset_id non ha un legame dichiarato nel
// database (non conformità, abbattimenti, mantenimenti, controllo olio): lì il
// server rifiuta la lettura "assets:asset_id(...)", quindi il collegamento va
// fatto qui, dopo aver letto le attrezzature a parte.

export type AssetInfo = {
  id: string;
  name: string | null;
  target_temp_min: number | null;
  target_temp_max: number | null;
};

export type LinkedAsset = Omit<AssetInfo, "id">;

/** Aggiunge `assets` a ogni riga; null se la riga non ha attrezzatura o l'attrezzatura non esiste più. */
export function attachAssets<T extends { asset_id?: string | null }>(
  rows: T[],
  assets: AssetInfo[],
): Array<T & { assets: LinkedAsset | null }> {
  const byId = new Map(assets.map((a) => [a.id, a]));
  return rows.map((r) => {
    const a = r.asset_id ? byId.get(r.asset_id) : undefined;
    return {
      ...r,
      assets: a
        ? { name: a.name, target_temp_min: a.target_temp_min ?? null, target_temp_max: a.target_temp_max ?? null }
        : null,
    };
  });
}
