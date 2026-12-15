import { describe, it, expect } from "vitest";
import {
  buildClientNameMap,
  resolveClientName,
  displayClientName,
} from "@/lib/consulenteClientNames";

describe("nome cliente nella dashboard consulente", () => {
  it("il nome dalla RPC vince su quello del profilo", () => {
    const map = buildClientNameMap([{ client_id: "a", business_name: "Azienda RPC" }]);
    expect(resolveClientName("a", map, "Vecchio profilo")).toBe("Azienda RPC");
  });

  it("ripiega su profiles.business_name se la RPC non ha il cliente", () => {
    const map = buildClientNameMap([{ client_id: "a", business_name: "Azienda RPC" }]);
    expect(resolveClientName("b", map, "Nome profilo")).toBe("Nome profilo");
  });

  it("ripiega sul profilo se la RPC è assente o restituisce un nome vuoto", () => {
    expect(resolveClientName("a", buildClientNameMap(null), "Nome profilo")).toBe("Nome profilo");
    const map = buildClientNameMap([{ client_id: "a", business_name: "   " }]);
    expect(resolveClientName("a", map, "Nome profilo")).toBe("Nome profilo");
  });

  it("mostra «—» se mancano entrambi", () => {
    const name = resolveClientName("a", buildClientNameMap([]), null);
    expect(name).toBeNull();
    expect(displayClientName(name)).toBe("—");
    expect(displayClientName(resolveClientName("a", buildClientNameMap([]), "  "))).toBe("—");
  });

  it("ripulisce gli spazi attorno ai nomi", () => {
    const map = buildClientNameMap([{ client_id: "a", business_name: "  Azienda  " }]);
    expect(resolveClientName("a", map, null)).toBe("Azienda");
    expect(resolveClientName("b", map, "  Profilo ")).toBe("Profilo");
  });
});
