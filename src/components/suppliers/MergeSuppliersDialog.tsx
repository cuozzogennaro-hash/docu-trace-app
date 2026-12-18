import { useEffect, useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import type { Supplier, SupplierWithEntries } from "@/lib/suppliers";
import { MERGE_FIELDS, planMerge, type FieldChoice, type MergeField } from "@/lib/supplierMaintenance";

const entriesLabel = (n: number) => `${n} ingress${n === 1 ? "o" : "i"}`;

/**
 * Unione guidata di due fornitori: scelta dei due nomi, scelta del principale, anteprima e conferma.
 * Nulla viene unito senza la conferma; il fornitore unito non viene cancellato.
 */
export default function MergeSuppliersDialog({
  open, onOpenChange, items, startId, otherId, onMerged,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Fornitori attivi con il numero di ingressi collegati. */
  items: SupplierWithEntries<Supplier>[];
  /** Fornitore da cui parte l'unione. */
  startId: string | null;
  /** Secondo fornitore già scelto (da un possibile doppione). */
  otherId?: string | null;
  onMerged?: (targetId: string) => void;
}) {
  const qc = useQueryClient();
  const [other, setOther] = useState<string | null>(null);
  const [principal, setPrincipal] = useState<string | null>(null);
  const [choices, setChoices] = useState<Partial<Record<MergeField, FieldChoice>>>({});
  const [filter, setFilter] = useState("");

  const byId = useMemo(() => new Map(items.map((i) => [i.supplier.id, i])), [items]);
  const first = startId ? byId.get(startId) ?? null : null;
  const second = other ? byId.get(other) ?? null : null;

  useEffect(() => {
    if (!open) return;
    setOther(otherId ?? null);
    setPrincipal(null);
    setChoices({});
    setFilter("");
  }, [open, startId, otherId]);

  // Proposta iniziale: resta principale il nome con più ingressi (si può cambiare).
  useEffect(() => {
    if (!first || !second) { setPrincipal(null); return; }
    setPrincipal(second.total > first.total ? second.supplier.id : first.supplier.id);
    setChoices({});
  }, [first?.supplier.id, second?.supplier.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const target = first && second ? (principal === second.supplier.id ? second : first) : null;
  const source = first && second ? (target === first ? second : first) : null;
  const plan = source && target
    ? planMerge({ source: source.supplier, target: target.supplier, sourceEntries: source.total, targetEntries: target.total, choices })
    : null;

  const candidates = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return items
      .filter((i) => i.supplier.id !== startId)
      .filter((i) => !q || [i.supplier.name, i.supplier.vat, i.supplier.city].some((v) => String(v ?? "").toLowerCase().includes(q)));
  }, [items, startId, filter]);

  const merge = useMutation({
    mutationFn: async () => {
      if (!plan || plan.ok === false || !source || !target) throw new Error(plan && plan.ok === false ? plan.error : "Scegli i due fornitori da unire.");
      const { data, error } = await (supabase as any).rpc("supplier_merge", {
        p_source_id: source.supplier.id,
        p_target_id: target.supplier.id,
        p_field_choices: plan.choices,
      });
      if (error) throw new Error(`Unione non riuscita: ${error.message ?? "errore sconosciuto"}. Nessun dato è stato modificato.`);
      return { moved: Number(data?.moved ?? 0), already: !!data?.already_merged, targetId: target.supplier.id, targetName: target.supplier.name };
    },
    onSuccess: (r) => {
      for (const key of ["suppliers", "supplier-entries", "supplier-aliases", "supplier-audit", "supplier-ignored"]) {
        qc.invalidateQueries({ queryKey: [key] });
      }
      toast.success(r.already
        ? "Questi due fornitori erano già uniti."
        : `Unione completata: ${entriesLabel(r.moved)} spostat${r.moved === 1 ? "o" : "i"} sotto «${r.targetName}».`);
      onOpenChange(false);
      onMerged?.(r.targetId);
    },
    onError: (e: any) => toast.error(e?.message ?? "Unione non riuscita. Nessun dato è stato modificato."),
  });

  const conflicts = source && target && plan
    ? (plan.ok ? plan.conflicts : MERGE_FIELDS
      .map(({ field, label }) => ({ field, label, source: String(source.supplier[field] ?? "").trim(), target: String(target.supplier[field] ?? "").trim() }))
      .filter((c) => c.source && c.target && c.source !== c.target))
    : [];

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!merge.isPending) onOpenChange(o); }}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Unisci due fornitori</DialogTitle>
          <DialogDescription>
            Da usare quando due nomi in lista sono lo stesso fornitore. Gli ingressi passano tutti sotto un solo nome; l'altro non viene cancellato, resta come altro nome (alias).
          </DialogDescription>
        </DialogHeader>

        {!first ? (
          <div className="text-sm text-muted-foreground">Fornitore non disponibile per l'unione.</div>
        ) : (
          <div className="space-y-4">
            <div className="rounded-lg border p-3">
              <div className="text-[11px] uppercase tracking-wide text-muted-foreground">Primo fornitore</div>
              <div className="font-semibold">{first.supplier.name}</div>
              <div className="text-xs text-muted-foreground">{entriesLabel(first.total)} collegat{first.total === 1 ? "o" : "i"}</div>
            </div>

            {!second ? (
              <div className="space-y-2">
                <Label htmlFor="merge-filter">Con quale fornitore va unito?</Label>
                <Input id="merge-filter" placeholder="Cerca per nome, partita IVA o città…" value={filter} onChange={(e) => setFilter(e.target.value)} autoComplete="off" />
                <div className="max-h-56 overflow-y-auto rounded-lg border divide-y">
                  {candidates.length === 0 ? (
                    <div className="p-3 text-sm text-muted-foreground">Nessun altro fornitore attivo trovato.</div>
                  ) : candidates.map((i) => (
                    <button
                      key={i.supplier.id}
                      type="button"
                      onClick={() => setOther(i.supplier.id)}
                      className="w-full text-left px-3 py-2 hover:bg-muted/50 flex items-center justify-between gap-3"
                    >
                      <span className="truncate text-sm font-medium">{i.supplier.name}</span>
                      <span className="text-xs text-muted-foreground shrink-0">{entriesLabel(i.total)}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <>
                <div className="rounded-lg border p-3 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[11px] uppercase tracking-wide text-muted-foreground">Secondo fornitore</div>
                    <div className="font-semibold truncate">{second.supplier.name}</div>
                    <div className="text-xs text-muted-foreground">{entriesLabel(second.total)} collegat{second.total === 1 ? "o" : "i"}</div>
                  </div>
                  <Button type="button" variant="ghost" size="sm" onClick={() => setOther(null)} disabled={merge.isPending}>Cambia</Button>
                </div>

                <div className="space-y-2">
                  <Label>Quale nome resta in lista come principale?</Label>
                  <RadioGroup value={principal ?? ""} onValueChange={(v) => { setPrincipal(v); setChoices({}); }} className="gap-2">
                    {[first, second].map((i) => (
                      <label key={i.supplier.id} htmlFor={`principal-${i.supplier.id}`} className="flex items-center gap-3 rounded-lg border p-3 cursor-pointer">
                        <RadioGroupItem value={i.supplier.id} id={`principal-${i.supplier.id}`} />
                        <span className="min-w-0">
                          <span className="block font-medium truncate">{i.supplier.name}</span>
                          <span className="block text-xs text-muted-foreground">Resta il nome principale · {entriesLabel(i.total)} oggi</span>
                        </span>
                      </label>
                    ))}
                  </RadioGroup>
                </div>

                {source && target && (
                  <div className="rounded-lg border bg-muted/40 p-3 space-y-2 text-sm">
                    <div className="font-semibold">Cosa succede se confermi</div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <div><div className="text-[11px] uppercase tracking-wide text-muted-foreground">Principale</div>{target.supplier.name}<div className="text-xs text-muted-foreground">{entriesLabel(target.total)}</div></div>
                      <div><div className="text-[11px] uppercase tracking-wide text-muted-foreground">Diventa alias</div>{source.supplier.name}<div className="text-xs text-muted-foreground">{entriesLabel(source.total)}</div></div>
                      <div><div className="text-[11px] uppercase tracking-wide text-muted-foreground">Totale dopo l'unione</div><span className="font-semibold">{entriesLabel(target.total + source.total)}</span><div className="text-xs text-muted-foreground">sotto «{target.supplier.name}»</div></div>
                    </div>
                    <p>
                      Sposto {entriesLabel(source.total)} da «{source.supplier.name}» a «{target.supplier.name}». «{source.supplier.name}» non verrà cancellato: resterà archiviato come alias di «{target.supplier.name}».
                    </p>
                    <ul className="list-disc pl-5 text-xs text-muted-foreground space-y-0.5">
                      <li>Sugli ingressi spostati il nome del fornitore diventa «{target.supplier.name}». Nessun ingresso viene cancellato o resta senza fornitore.</li>
                      <li>Un futuro ingresso scritto «{source.supplier.name}» finirà da solo sotto «{target.supplier.name}», senza ricreare il doppione.</li>
                      <li>L'operazione viene annotata nello storico del fornitore. Dall'app non si può annullare.</li>
                    </ul>
                  </div>
                )}

                {conflicts.length > 0 && (
                  <div className="space-y-3">
                    <div>
                      <div className="font-semibold text-sm">Dati diversi sulle due schede</div>
                      <div className="text-xs text-muted-foreground">Scegli per ogni dato quale valore tenere sul fornitore principale. Niente viene sovrascritto senza la tua scelta.</div>
                    </div>
                    {conflicts.map((c) => (
                      <div key={c.field} className="rounded-lg border p-3">
                        <div className="text-sm font-medium mb-2">{c.label}</div>
                        <RadioGroup
                          value={choices[c.field] ?? ""}
                          onValueChange={(v) => setChoices((prev) => ({ ...prev, [c.field]: v as FieldChoice }))}
                          className="gap-2"
                        >
                          <label htmlFor={`${c.field}-target`} className="flex items-start gap-2 cursor-pointer text-sm">
                            <RadioGroupItem value="target" id={`${c.field}-target`} className="mt-0.5" />
                            <span className="min-w-0 break-words">{c.target}<span className="block text-xs text-muted-foreground">da «{target?.supplier.name}»</span></span>
                          </label>
                          <label htmlFor={`${c.field}-source`} className="flex items-start gap-2 cursor-pointer text-sm">
                            <RadioGroupItem value="source" id={`${c.field}-source`} className="mt-0.5" />
                            <span className="min-w-0 break-words">{c.source}<span className="block text-xs text-muted-foreground">da «{source?.supplier.name}»</span></span>
                          </label>
                        </RadioGroup>
                      </div>
                    ))}
                  </div>
                )}

                {plan?.ok && plan.fromSource.length > 0 && (
                  <div className="text-xs text-muted-foreground">
                    Dati mancanti sul principale e presi da «{source?.supplier.name}»: {MERGE_FIELDS.filter((f) => plan.fromSource.includes(f.field)).map((f) => f.label).join(", ")}.
                  </div>
                )}
                {plan && plan.ok === false && <div className="text-sm text-destructive">{plan.error}</div>}
              </>
            )}
          </div>
        )}

        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={merge.isPending}>Annulla</Button>
          <Button type="button" onClick={() => merge.mutate()} disabled={!plan?.ok || merge.isPending} className="gap-2">
            {merge.isPending && <Loader2 className="animate-spin" size={14} />}
            Conferma unione
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
