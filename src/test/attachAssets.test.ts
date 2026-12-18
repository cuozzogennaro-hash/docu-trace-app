import { describe, it, expect } from "vitest";
import { attachAssets } from "@/lib/attachAssets";

const assets = [
  { id: "a1", name: "Frigo carni", target_temp_min: 0, target_temp_max: 4 },
  { id: "a2", name: "Abbattitore", target_temp_min: null, target_temp_max: null },
];

describe("attachAssets (non conformità e registri senza legame dichiarato con le attrezzature)", () => {
  it("collega la non conformità alla sua attrezzatura per identificativo", () => {
    const rows = [
      { asset_id: "a1", title: "Guasto frigo", status: "open", corrective_action: "Chiamato tecnico" },
      { asset_id: "a2", title: "Sonda rotta", status: "resolved", corrective_action: null },
    ];
    const out = attachAssets(rows, assets);
    expect(out).toHaveLength(2);
    expect(out[0].assets).toEqual({ name: "Frigo carni", target_temp_min: 0, target_temp_max: 4 });
    expect(out[1].assets).toEqual({ name: "Abbattitore", target_temp_min: null, target_temp_max: null });
    // i dati della non conformità restano intatti
    expect(out[0]).toMatchObject({ title: "Guasto frigo", status: "open", corrective_action: "Chiamato tecnico" });
  });

  it("zero non conformità: elenco vuoto, nessun errore", () => {
    expect(attachAssets([], assets)).toEqual([]);
    expect(attachAssets([], [])).toEqual([]);
  });

  it("non conformità senza attrezzatura o con attrezzatura eliminata: la riga resta, senza attrezzatura", () => {
    const out = attachAssets(
      [{ asset_id: null, title: "Merce scaduta" }, { asset_id: "eliminata", title: "Vecchio banco" }, { title: "Senza campo" } as any],
      assets,
    );
    expect(out.map((r) => r.assets)).toEqual([null, null, null]);
    expect(out.map((r) => r.title)).toEqual(["Merce scaduta", "Vecchio banco", "Senza campo"]);
  });

  it("mantiene l'ordine delle righe e non modifica gli originali", () => {
    const rows = [{ asset_id: "a2", n: 1 }, { asset_id: "a1", n: 2 }, { asset_id: "a2", n: 3 }];
    const out = attachAssets(rows, assets);
    expect(out.map((r) => r.n)).toEqual([1, 2, 3]);
    expect(rows[0]).not.toHaveProperty("assets");
  });
});
