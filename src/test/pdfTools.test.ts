import { describe, expect, it } from "vitest";
import { loadPdfTools } from "@/lib/pdfTools";

describe("loadPdfTools", () => {
  it("carica una sola volta le librerie e crea un PDF con tabella", async () => {
    const tools = await loadPdfTools();
    const doc = new tools.jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
    tools.autoTable(doc, { head: [["Campo", "Valore"]], body: [["Prova", "OK"]] });

    expect(doc.output("datauristring")).toMatch(/^data:application\/pdf/);
    expect(await loadPdfTools()).toBe(tools);
  });
});
