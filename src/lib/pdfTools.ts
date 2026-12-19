import type jsPDF from "jspdf";
import type autoTable from "jspdf-autotable";

export type PdfTools = {
  jsPDF: typeof jsPDF;
  autoTable: typeof autoTable;
};

let toolsPromise: Promise<PdfTools> | null = null;

// Le librerie PDF servono solo dopo un'azione esplicita di esportazione.
export function loadPdfTools(): Promise<PdfTools> {
  toolsPromise ??= Promise.all([import("jspdf"), import("jspdf-autotable")]).then(
    ([pdfModule, tableModule]) => ({
      jsPDF: pdfModule.default,
      autoTable: tableModule.default,
    }),
  );
  return toolsPromise;
}
