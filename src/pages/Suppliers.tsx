import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import PageHeader from "@/components/PageHeader";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Link, useSearchParams } from "react-router-dom";
import { Archive, ArchiveRestore, ArrowLeft, Building2, GitMerge, Loader2, Package, Pencil, Plus, Search } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { fetchAllPages } from "@/lib/fetchAllPages";
import { cleanSupplierName, normalizeSupplierName } from "@/lib/supplierNames";
import {
  buildSupplierOverview, checkEmail, checkVat, isSupplierIncomplete, isUniqueViolation, principalOf,
  supplierAddressLine, supplierContactsLine, supplierMatcher, supplierStatus, type Supplier, type SupplierAlias,
} from "@/lib/suppliers";
import { fetchIgnoredDuplicatePairs, fetchSupplierAliases } from "@/lib/supplierStore";
import { checkArchive, checkRename } from "@/lib/supplierMaintenance";
import { findPossibleDuplicates, pairKey } from "@/lib/supplierDuplicates";
import MergeSuppliersDialog from "@/components/suppliers/MergeSuppliersDialog";

const SUPPLIER_QUERY_KEYS = ["suppliers", "supplier-entries", "supplier-aliases", "supplier-audit", "supplier-ignored"];

type MaterialRow = {
  id: string;
  product_name: string;
  document_date: string | null;
  document_number: string | null;
  supplier_lot: string | null;
  internal_lot: string | null;
  quantity: string | null;
  expiry_date: string | null;
  category: string | null;
  supplier_name: string | null;
  supplier_id: string | null;
  created_at: string | null;
};

const ENTRIES_STEP = 50;

function fmtDate(d?: string | null) {
  if (!d) return "—";
  try {
    return new Date(d + "T00:00:00").toLocaleDateString("it-IT", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  } catch {
    return d;
  }
}

type FormState = {
  name: string; vat: string; fiscal_code: string; address: string; postal_code: string; city: string;
  province: string; phone: string; email: string; contact_person: string; notes: string;
};

function toForm(s: Supplier | null): FormState {
  return {
    name: s?.name ?? "",
    vat: s?.vat ?? "",
    fiscal_code: s?.fiscal_code ?? "",
    address: s?.address ?? "",
    postal_code: s?.postal_code ?? "",
    city: s?.city ?? "",
    province: s?.province ?? "",
    phone: s?.phone ?? "",
    email: s?.email ?? "",
    contact_person: s?.contact_person ?? "",
    notes: s?.notes ?? "",
  };
}

const text = (v: string) => v.trim() || null;

/** Scheda fornitore: creazione manuale o modifica dei dati aziendali. */
function SupplierDialog({
  open, onOpenChange, supplier, suppliers, aliases, entryCount, userId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  supplier: Supplier | null;
  suppliers: Supplier[];
  aliases: SupplierAlias[];
  /** Ingressi collegati al fornitore in modifica: seguono il nome della scheda. */
  entryCount: number;
  userId: string;
}) {
  const qc = useQueryClient();
  const [form, setForm] = useState<FormState>(toForm(supplier));
  // Rinomina: prima di salvare si mostra quanti ingressi collegati cambiano nome.
  const [renameConfirmed, setRenameConfirmed] = useState(false);
  useEffect(() => {
    if (open) { setForm(toForm(supplier)); setRenameConfirmed(false); }
  }, [open, supplier]);
  const set = (patch: Partial<FormState>) => {
    if (patch.name !== undefined) setRenameConfirmed(false);
    setForm((f) => ({ ...f, ...patch }));
  };
  const rename = checkRename(suppliers, aliases, supplier, form.name);
  const renaming = !!supplier && rename.ok === true && rename.changed;

  const save = useMutation({
    mutationFn: async () => {
      const check = checkRename(suppliers, aliases, supplier, form.name);
      if (check.ok === false) throw new Error(check.error);
      const name = check.name;
      const duplicate = () => new Error(supplier
        ? "Esiste già un fornitore con questo nome. Se sono lo stesso fornitore usa «Unisci» invece di rinominare."
        : "Esiste già un fornitore con questo nome. Non serve aggiungerlo di nuovo.");
      const vat = checkVat(form.vat);
      if (vat.ok === false) throw new Error(vat.error);
      const email = checkEmail(form.email);
      if (email.ok === false) throw new Error(email.error);

      const payload = {
        name,
        vat: vat.value,
        fiscal_code: text(form.fiscal_code.replace(/\s+/g, "").toUpperCase()),
        address: text(form.address),
        postal_code: text(form.postal_code),
        city: text(form.city),
        province: text(form.province.toUpperCase()),
        phone: text(form.phone),
        email: email.value,
        contact_person: text(form.contact_person),
        notes: text(form.notes),
      };
      const res = supplier
        ? await (supabase as any).from("suppliers").update(payload).eq("id", supplier.id).eq("user_id", userId)
        : await (supabase as any).from("suppliers").insert({ ...payload, user_id: userId });
      if (res.error) {
        if (isUniqueViolation(res.error)) throw duplicate();
        throw new Error(`Fornitore non salvato (${res.error.message}). Riprova.`);
      }
      // Rinomina: il nome scritto sugli ingressi collegati segue quello della scheda.
      if (supplier && name !== supplier.name) {
        const { error } = await supabase
          .from("raw_materials")
          .update({ supplier_name: name })
          .eq("supplier_id", supplier.id)
          .neq("supplier_name", name);
        if (error) return { warning: "Scheda salvata, ma alcuni ingressi collegati mostrano ancora il vecchio nome." };
      }
      return { warning: null as string | null };
    },
    onSuccess: (r) => {
      for (const key of SUPPLIER_QUERY_KEYS) qc.invalidateQueries({ queryKey: [key] });
      if (r.warning) toast.warning(r.warning);
      else toast.success(supplier ? "Scheda fornitore salvata" : "Fornitore aggiunto alla lista");
      onOpenChange(false);
    },
    onError: (e: any) => toast.error(e?.message ?? "Fornitore non salvato. Riprova."),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{supplier ? "Scheda fornitore" : "Nuovo fornitore"}</DialogTitle>
        </DialogHeader>
        <form
          className="grid grid-cols-1 md:grid-cols-6 gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (rename.ok === false) { toast.error(rename.error); return; }
            if (renaming && !renameConfirmed) { setRenameConfirmed(true); return; }
            save.mutate();
          }}
        >
          <div className="space-y-1.5 md:col-span-6">
            <Label htmlFor="sup-name">Nome / Ragione sociale *</Label>
            <Input id="sup-name" value={form.name} onChange={(e) => set({ name: e.target.value })} autoComplete="off" />
            {form.name.trim() !== "" && rename.ok === false && (
              <p className="text-xs text-destructive">{rename.error}</p>
            )}
            {renaming && supplier && rename.ok === true && (
              <div className="rounded-lg border bg-muted/40 p-3 text-xs space-y-1" role="status">
                <div className="font-semibold text-sm">Stai cambiando il nome del fornitore</div>
                <div>
                  {entryCount === 0
                    ? "Nessun ingresso collegato da aggiornare."
                    : `Il nuovo nome verrà scritto su ${entryCount} ingress${entryCount === 1 ? "o collegato" : "i collegati"}, nella lista, nei suggerimenti e nel pacchetto ASL.`}
                </div>
                {rename.aliasSaved && (
                  <div>Il vecchio nome «{supplier.name}» resta salvato come altro nome (alias): un futuro ingresso scritto così finirà sotto questo stesso fornitore.</div>
                )}
                {renameConfirmed && <div className="font-medium">Premi «Conferma rinomina e salva» per procedere.</div>}
              </div>
            )}
          </div>
          <div className="space-y-1.5 md:col-span-3">
            <Label htmlFor="sup-vat">Partita IVA</Label>
            <Input id="sup-vat" value={form.vat} onChange={(e) => set({ vat: e.target.value })} inputMode="numeric" placeholder="11 cifre" autoComplete="off" />
          </div>
          <div className="space-y-1.5 md:col-span-3">
            <Label htmlFor="sup-cf">Codice fiscale</Label>
            <Input id="sup-cf" value={form.fiscal_code} onChange={(e) => set({ fiscal_code: e.target.value })} autoComplete="off" />
          </div>
          <div className="space-y-1.5 md:col-span-6">
            <Label htmlFor="sup-address">Indirizzo (via e numero civico)</Label>
            <Input id="sup-address" value={form.address} onChange={(e) => set({ address: e.target.value })} autoComplete="off" />
          </div>
          <div className="space-y-1.5 md:col-span-1">
            <Label htmlFor="sup-cap">CAP</Label>
            <Input id="sup-cap" value={form.postal_code} onChange={(e) => set({ postal_code: e.target.value })} inputMode="numeric" autoComplete="off" />
          </div>
          <div className="space-y-1.5 md:col-span-4">
            <Label htmlFor="sup-city">Città</Label>
            <Input id="sup-city" value={form.city} onChange={(e) => set({ city: e.target.value })} autoComplete="off" />
          </div>
          <div className="space-y-1.5 md:col-span-1">
            <Label htmlFor="sup-prov">Provincia</Label>
            <Input id="sup-prov" value={form.province} onChange={(e) => set({ province: e.target.value })} maxLength={2} placeholder="NA" autoComplete="off" />
          </div>
          <div className="space-y-1.5 md:col-span-3">
            <Label htmlFor="sup-phone">Telefono</Label>
            <Input id="sup-phone" value={form.phone} onChange={(e) => set({ phone: e.target.value })} inputMode="tel" autoComplete="off" />
          </div>
          <div className="space-y-1.5 md:col-span-3">
            <Label htmlFor="sup-email">Email</Label>
            <Input id="sup-email" value={form.email} onChange={(e) => set({ email: e.target.value })} inputMode="email" autoComplete="off" />
          </div>
          <div className="space-y-1.5 md:col-span-6">
            <Label htmlFor="sup-contact">Referente</Label>
            <Input id="sup-contact" value={form.contact_person} onChange={(e) => set({ contact_person: e.target.value })} autoComplete="off" />
          </div>
          <div className="space-y-1.5 md:col-span-6">
            <Label htmlFor="sup-notes">Note</Label>
            <Textarea id="sup-notes" value={form.notes} onChange={(e) => set({ notes: e.target.value })} rows={3} />
          </div>
          <DialogFooter className="md:col-span-6 gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={save.isPending}>Annulla</Button>
            <Button type="submit" disabled={save.isPending} className="gap-2">
              {save.isPending && <Loader2 className="animate-spin" size={14} />}
              {!supplier ? "Aggiungi fornitore" : renaming ? (renameConfirmed ? "Conferma rinomina e salva" : "Continua") : "Salva scheda"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Field({ label, value }: { label: string; value?: string | null }) {
  return (
    <div>
      <div className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className="text-sm">{String(value ?? "").trim() || "—"}</div>
    </div>
  );
}

/** Ingressi di un fornitore, mostrati a blocchi. */
function EntriesList({ entries }: { entries: MaterialRow[] }) {
  const [shown, setShown] = useState(ENTRIES_STEP);
  if (entries.length === 0) {
    return (
      <div className="text-sm text-muted-foreground italic py-6 text-center">
        Nessun ingresso registrato per questo fornitore.
      </div>
    );
  }
  return (
    <div className="space-y-2">
      {entries.slice(0, shown).map((m) => (
        <Link
          key={m.id}
          to={`/archivio/materia-prima/${m.id}`}
          className="block p-3 rounded-lg border hover:bg-muted/40 transition"
        >
          <div className="font-semibold text-[15px] truncate">{m.product_name}</div>
          <div className="text-xs text-muted-foreground mt-0.5">
            DDT {m.document_number || "—"} · {fmtDate(m.document_date)}
          </div>
          <div className="flex flex-wrap gap-1.5 mt-1.5">
            {m.internal_lot && (
              <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-primary/10 text-primary text-[11px] font-mono">
                {m.internal_lot}
              </span>
            )}
            {m.supplier_lot && (
              <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-muted text-[11px]">
                Lotto forn. {m.supplier_lot}
              </span>
            )}
            {m.quantity && (
              <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-muted text-[11px]">
                {m.quantity}
              </span>
            )}
            {m.expiry_date && (
              <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 text-[11px]">
                Scad. {fmtDate(m.expiry_date)}
              </span>
            )}
          </div>
        </Link>
      ))}
      {entries.length > shown && (
        <div className="pt-2 text-center">
          <Button variant="outline" size="sm" onClick={() => setShown((n) => n + ENTRIES_STEP)}>
            Mostra altri ({entries.length - shown} rimanenti)
          </Button>
        </div>
      )}
    </div>
  );
}

type AuditRow = {
  id: string; action: string; source_supplier_id: string | null; target_supplier_id: string | null;
  old_name: string | null; new_name: string | null; entries_count: number; details: any; created_at: string;
};

function auditText(r: AuditRow, supplierId: string): string {
  const n = r.entries_count ?? 0;
  const entries = `${n} ingress${n === 1 ? "o" : "i"}`;
  if (r.action === "merge") {
    return r.target_supplier_id === supplierId
      ? `Unito qui «${r.old_name ?? "—"}»: ${entries} spostat${n === 1 ? "o" : "i"} sotto questo fornitore`
      : `Unito a «${r.new_name ?? "—"}»: ${entries} spostat${n === 1 ? "o" : "i"}`;
  }
  if (r.action === "rename") return `Rinominato da «${r.old_name ?? "—"}» a «${r.new_name ?? "—"}»: ${entries} aggiornat${n === 1 ? "o" : "i"}`;
  if (r.action === "archive") return "Archiviato";
  if (r.action === "restore") return r.details?.automatic ? "Riattivato da solo: è arrivato un nuovo ingresso con questo nome" : "Ripristinato nella lista attiva";
  return r.action;
}

/** Storico delle operazioni su un fornitore (unione, rinomina, archiviazione, ripristino). */
function SupplierHistory({ supplierId }: { supplierId: string }) {
  const q = useQuery({
    queryKey: ["supplier-audit", supplierId],
    queryFn: async () => {
      // Elenco a schermo: le ultime 50 operazioni di questo fornitore.
      const { data, error } = await (supabase as any)
        .from("supplier_audit_log")
        .select("id, action, source_supplier_id, target_supplier_id, old_name, new_name, entries_count, details, created_at")
        .or(`source_supplier_id.eq.${supplierId},target_supplier_id.eq.${supplierId}`)
        .order("created_at", { ascending: false })
        .order("id", { ascending: true })
        .limit(50);
      if (error) throw new Error(error.message);
      return (data ?? []) as AuditRow[];
    },
  });
  return (
    <Card className="p-4 mb-4 shadow-soft">
      <div className="font-display font-semibold mb-2">Storico modifiche</div>
      {q.isLoading ? (
        <div className="text-sm text-muted-foreground">Caricamento…</div>
      ) : q.isError ? (
        <div className="text-sm text-destructive">Lettura dello storico non riuscita. Ricarica la pagina per riprovare.</div>
      ) : (q.data ?? []).length === 0 ? (
        <div className="text-sm text-muted-foreground">Nessuna unione, rinomina o archiviazione registrata.</div>
      ) : (
        <ul className="space-y-1.5">
          {q.data!.map((r) => (
            <li key={r.id} className="text-sm">
              <span className="text-xs text-muted-foreground mr-2">
                {new Date(r.created_at).toLocaleString("it-IT", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}
              </span>
              {auditText(r, supplierId)}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export default function Suppliers() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const selectedId = params.get("id");
  const selectedName = params.get("nome");
  const search = params.get("q") ?? "";
  const showArchived = params.get("vista") === "archiviati";
  const qc = useQueryClient();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Supplier | null>(null);
  const [mergeState, setMergeState] = useState<{ open: boolean; startId: string | null; otherId: string | null }>({ open: false, startId: null, otherId: null });
  const [archiving, setArchiving] = useState<Supplier | null>(null);
  const [duplicatesOpen, setDuplicatesOpen] = useState(false);

  // Anagrafica fornitori dell'azienda, letta per intero.
  const suppliersQ = useQuery({
    queryKey: ["suppliers", user?.id],
    enabled: !!user,
    queryFn: () => fetchAllPages<Supplier>("Lista fornitori", () => supabase
      .from("suppliers")
      .select("*")
      .eq("user_id", user!.id)
      .order("name")
      .order("id", { ascending: true }) as any),
  });
  // Ingressi merce dell'azienda, letti per intero (a blocchi, oltre le 1000 righe per risposta).
  const entriesQ = useQuery({
    queryKey: ["supplier-entries", user?.id],
    enabled: !!user,
    queryFn: () => fetchAllPages<MaterialRow>("Ingressi dei fornitori", () => supabase
      .from("raw_materials")
      .select("id, product_name, document_date, document_number, supplier_lot, internal_lot, quantity, expiry_date, category, supplier_name, supplier_id, created_at")
      .eq("user_id", user!.id)
      .order("document_date", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: false })
      .order("id", { ascending: true }) as any),
  });

  // Altri nomi dei fornitori (alias). null = unione e archiviazione non ancora attive nel database.
  const aliasesQ = useQuery({
    queryKey: ["supplier-aliases", user?.id],
    enabled: !!user,
    queryFn: () => fetchSupplierAliases(user!.id),
  });
  const ignoredQ = useQuery({
    queryKey: ["supplier-ignored", user?.id],
    enabled: !!user,
    queryFn: () => fetchIgnoredDuplicatePairs(user!.id),
  });

  const suppliers = useMemo(() => suppliersQ.data ?? [], [suppliersQ.data]);
  const entries = useMemo(() => entriesQ.data ?? [], [entriesQ.data]);
  const aliases = useMemo(() => aliasesQ.data ?? [], [aliasesQ.data]);
  const maintenance = aliasesQ.data !== null && aliasesQ.data !== undefined;
  const loading = suppliersQ.isLoading || entriesQ.isLoading || aliasesQ.isLoading;
  const failed = suppliersQ.isError || entriesQ.isError || aliasesQ.isError;

  const overview = useMemo(() => buildSupplierOverview(suppliers, entries, aliases), [suppliers, entries, aliases]);
  const match = useMemo(() => supplierMatcher(suppliers, aliases), [suppliers, aliases]);
  const totals = useMemo(
    () => new Map([...overview.items, ...overview.archived].map((i) => [i.supplier.id, i.total])),
    [overview],
  );
  // Solo suggerimenti da verificare: nulla viene unito da qui.
  const duplicates = useMemo(
    () => (maintenance ? findPossibleDuplicates(overview.items.map((i) => i.supplier), ignoredQ.data ?? []) : []),
    [maintenance, overview.items, ignoredQ.data],
  );

  const refreshAll = () => { for (const key of SUPPLIER_QUERY_KEYS) qc.invalidateQueries({ queryKey: [key] }); };

  const archive = useMutation({
    mutationFn: async (s: Supplier) => {
      const blocked = checkArchive(s, totals.get(s.id) ?? 0);
      if (blocked) throw new Error(blocked);
      const { error } = await (supabase as any).rpc("supplier_archive", { p_supplier_id: s.id });
      if (error) throw new Error(error.message ?? "Archiviazione non riuscita. Riprova.");
      return s;
    },
    onSuccess: (s) => { refreshAll(); setArchiving(null); toast.success(`«${s.name}» archiviato. Lo ritrovi nella vista Archiviati.`); },
    onError: (e: any) => { setArchiving(null); toast.error(e?.message ?? "Archiviazione non riuscita. Riprova."); },
  });
  const restore = useMutation({
    mutationFn: async (s: Supplier) => {
      const { error } = await (supabase as any).rpc("supplier_restore", { p_supplier_id: s.id });
      if (error) throw new Error(error.message ?? "Ripristino non riuscito. Riprova.");
      return s;
    },
    onSuccess: (s) => { refreshAll(); toast.success(`«${s.name}» è di nuovo nella lista attiva.`); },
    onError: (e: any) => toast.error(e?.message ?? "Ripristino non riuscito. Riprova."),
  });
  const ignore = useMutation({
    mutationFn: async (pair: { a: string; b: string }) => {
      const [first, second] = pair.a < pair.b ? [pair.a, pair.b] : [pair.b, pair.a];
      const { error } = await (supabase as any)
        .from("supplier_ignored_duplicates")
        .insert({ user_id: user!.id, supplier_a_id: first, supplier_b_id: second });
      if (error && !isUniqueViolation(error)) throw new Error(error.message);
      return pairKey(first, second);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["supplier-ignored"] }),
    onError: (e: any) => toast.error(`Suggerimento non nascosto (${e?.message ?? "errore"}). Riprova.`),
  });

  function askArchive(s: Supplier) {
    const blocked = checkArchive(s, totals.get(s.id) ?? 0);
    if (blocked) { toast.error(blocked); return; }
    setArchiving(s);
  }

  const byRecent = <T extends { last_date: string | null }>(name: (x: T) => string) => (a: T, b: T) => {
    if (!a.last_date && !b.last_date) return name(a).localeCompare(name(b), "it");
    if (!a.last_date) return 1;
    if (!b.last_date) return -1;
    return b.last_date.localeCompare(a.last_date) || name(a).localeCompare(name(b), "it");
  };

  const q = search.trim().toLowerCase();
  const items = useMemo(() => {
    const list = [...(showArchived ? overview.archived : overview.items)].sort(byRecent((i) => i.supplier.name));
    if (!q) return list;
    // la ricerca trova un fornitore anche con un suo altro nome (alias)
    const byAlias = new Set(aliases.filter((a) => a.alias_name.toLowerCase().includes(q)).map((a) => a.supplier_id));
    return list.filter(({ supplier: s }) =>
      byAlias.has(s.id) || [s.name, s.vat, s.city].some((v) => String(v ?? "").toLowerCase().includes(q)));
  }, [overview.items, overview.archived, showArchived, aliases, q]);
  const legacy = useMemo(() => {
    if (showArchived) return [];
    const list = [...overview.legacy].sort(byRecent((g) => g.name));
    return q ? list.filter((g) => g.name.toLowerCase().includes(q)) : list;
  }, [overview.legacy, showArchived, q]);

  function openNew() { setEditing(null); setDialogOpen(true); }
  function openEdit(s: Supplier) { setEditing(s); setDialogOpen(true); }

  function openMerge(startId: string, otherId: string | null = null) { setMergeState({ open: true, startId, otherId }); }

  const dialog = user ? (
    <>
      <SupplierDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        supplier={editing}
        suppliers={suppliers}
        aliases={aliases}
        entryCount={editing ? totals.get(editing.id) ?? 0 : 0}
        userId={user.id}
      />
      <MergeSuppliersDialog
        open={mergeState.open}
        onOpenChange={(open) => setMergeState((m) => ({ ...m, open }))}
        items={overview.items}
        startId={mergeState.startId}
        otherId={mergeState.otherId}
        onMerged={(targetId) => setParams({ id: targetId })}
      />
      <AlertDialog open={!!archiving} onOpenChange={(open) => { if (!open && !archive.isPending) setArchiving(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Archiviare «{archiving?.name}»?</AlertDialogTitle>
            <AlertDialogDescription>
              Il fornitore non ha ingressi collegati. Sparisce dalla lista attiva e dai suggerimenti, ma non viene cancellato:
              lo ritrovi nella vista Archiviati e puoi ripristinarlo. Se arriva un ingresso con questo nome torna attivo da solo.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={archive.isPending}>Annulla</AlertDialogCancel>
            <AlertDialogAction
              disabled={archive.isPending}
              onClick={(e) => { e.preventDefault(); if (archiving) archive.mutate(archiving); }}
            >
              Archivia
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  ) : null;

  const backButton = (
    <div className="mb-4">
      <Button variant="outline" size="sm" onClick={() => setParams({})} className="gap-2">
        <ArrowLeft size={14} /> Torna alla lista fornitori
      </Button>
    </div>
  );
  const loadingBox = (
    <div className="flex items-center gap-2 text-sm text-muted-foreground py-8 justify-center">
      <Loader2 className="animate-spin" size={14} /> Caricamento…
    </div>
  );
  const errorBox = (
    <Card className="p-8 text-center text-sm text-destructive">
      Lettura dei fornitori non riuscita. Ricarica la pagina per riprovare.
    </Card>
  );

  if (!user) {
    return (
      <>
        <PageHeader title="Lista Fornitori" />
        <Card className="p-8 text-center text-sm text-muted-foreground">
          La lista fornitori è disponibile con l'accesso del titolare.
        </Card>
      </>
    );
  }

  // ---- Scheda di un fornitore in lista
  if (selectedId) {
    const supplier = suppliers.find((s) => s.id === selectedId) ?? null;
    const own = supplier ? entries.filter((e) => match(e)?.id === supplier.id) : [];
    const status = supplierStatus(supplier);
    const principal = supplier && status === "merged" ? principalOf(suppliers, supplier) : null;
    const ownAliases = supplier ? aliases.filter((a) => a.supplier_id === supplier.id) : [];
    return (
      <>
        <PageHeader title={supplier?.name ?? "Fornitore"} subtitle="Scheda fornitore e storico ingressi merci" />
        {backButton}
        {loading ? loadingBox : failed ? errorBox : !supplier ? (
          <Card className="p-8 text-center text-sm text-muted-foreground">Fornitore non trovato.</Card>
        ) : (
          <>
            {status === "merged" && (
              <Card className="p-4 mb-4 shadow-soft border-dashed">
                <div className="font-semibold">Fornitore unito</div>
                <div className="text-sm text-muted-foreground mt-1">
                  Questo nome è stato unito a{" "}
                  {principal && principal.id !== supplier.id ? (
                    <button type="button" className="underline font-medium text-foreground" onClick={() => setParams({ id: principal.id })}>«{principal.name}»</button>
                  ) : "un altro fornitore"}
                  : i suoi ingressi sono lì e il nome resta come alias. La voce non è stata cancellata.
                </div>
              </Card>
            )}
            {status === "archived" && (
              <Card className="p-4 mb-4 shadow-soft border-dashed">
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div>
                    <div className="font-semibold">Fornitore archiviato</div>
                    <div className="text-sm text-muted-foreground mt-1">Non compare nella lista attiva né nei suggerimenti. Non è stato cancellato.</div>
                  </div>
                  <Button size="sm" className="gap-2" onClick={() => restore.mutate(supplier)} disabled={restore.isPending}>
                    <ArchiveRestore size={14} /> Ripristina
                  </Button>
                </div>
              </Card>
            )}
            <Card className="p-4 mb-4 shadow-soft">
              <div className="flex items-start justify-between gap-3 mb-3 flex-wrap">
                <div className="flex items-center gap-2 flex-wrap">
                  <div className="font-display font-semibold">Dati del fornitore</div>
                  {status === "active" && isSupplierIncomplete(supplier) && <Badge variant="outline">Dati da completare</Badge>}
                </div>
                {status === "active" && (
                  <div className="flex items-center gap-2 flex-wrap">
                    <Button size="sm" variant="outline" className="gap-2" onClick={() => openEdit(supplier)}>
                      <Pencil size={14} /> Modifica
                    </Button>
                    {maintenance && (
                      <>
                        <Button size="sm" variant="outline" className="gap-2" onClick={() => openMerge(supplier.id)}>
                          <GitMerge size={14} /> Unisci
                        </Button>
                        <Button size="sm" variant="outline" className="gap-2" onClick={() => askArchive(supplier)}>
                          <Archive size={14} /> Archivia
                        </Button>
                      </>
                    )}
                  </div>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <Field label="Partita IVA" value={supplier.vat} />
                <Field label="Codice fiscale" value={supplier.fiscal_code} />
                <Field label="Indirizzo" value={supplierAddressLine(supplier)} />
                <Field label="Telefono" value={supplier.phone} />
                <Field label="Email" value={supplier.email} />
                <Field label="Referente" value={supplier.contact_person} />
              </div>
              {String(supplier.notes ?? "").trim() && (
                <div className="mt-3"><Field label="Note" value={supplier.notes} /></div>
              )}
            </Card>
            {ownAliases.length > 0 && (
              <Card className="p-4 mb-4 shadow-soft">
                <div className="font-display font-semibold">Altri nomi di questo fornitore (alias)</div>
                <div className="text-xs text-muted-foreground mb-2">Un ingresso scritto con uno di questi nomi finisce da solo sotto «{supplier.name}».</div>
                <ul className="space-y-1">
                  {ownAliases.map((a) => (
                    <li key={a.id ?? a.alias_name} className="text-sm flex items-center gap-2 flex-wrap">
                      <span className="font-medium">{a.alias_name}</span>
                      <Badge variant="outline" className="text-[10px]">{a.source === "merge" ? "Fornitore unito" : "Vecchio nome"}</Badge>
                      {a.created_at && <span className="text-xs text-muted-foreground">dal {fmtDate(String(a.created_at).slice(0, 10))}</span>}
                    </li>
                  ))}
                </ul>
              </Card>
            )}
            {maintenance && <SupplierHistory supplierId={supplier.id} />}
            {status !== "merged" && (
              <Card className="p-4 shadow-soft">
                <div className="font-display font-semibold mb-3">Ingressi merci ({own.length})</div>
                <EntriesList key={supplier.id} entries={own} />
              </Card>
            )}
          </>
        )}
        {dialog}
      </>
    );
  }

  // ---- Nome presente solo sugli ingressi (non ancora in lista)
  if (selectedName) {
    const key = normalizeSupplierName(selectedName);
    const own = key ? entries.filter((e) => !match(e) && normalizeSupplierName(e.supplier_name) === key) : [];
    return (
      <>
        <PageHeader title={selectedName} subtitle="Storico ingressi merci del fornitore" />
        {backButton}
        {loading ? loadingBox : failed ? errorBox : (
          <Card className="p-4 shadow-soft">
            <div className="text-xs text-muted-foreground mb-3">
              Questo nome compare solo sugli ingressi merci e non è ancora nella lista fornitori.
            </div>
            <EntriesList key={key} entries={own} />
          </Card>
        )}
      </>
    );
  }

  // ---- Lista
  const empty = items.length === 0 && legacy.length === 0;
  const setView = (archived: boolean) => setParams((prev) => {
    const p = new URLSearchParams(prev);
    if (archived) p.set("vista", "archiviati"); else p.delete("vista");
    return p;
  }, { replace: true });
  return (
    <>
      <PageHeader
        title="Lista Fornitori"
        subtitle="Si aggiorna da sola a ogni ingresso merci. Qui completi i dati di ogni fornitore."
        action={
          <Button onClick={openNew} className="gap-2 shrink-0">
            <Plus size={16} /> Aggiungi fornitore
          </Button>
        }
      />
      <Card className="p-4 mb-4 shadow-soft">
        <div className="relative">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Cerca per nome, partita IVA o città…"
            value={search}
            onChange={(e) => {
              const v = e.target.value;
              setParams((prev) => {
                const p = new URLSearchParams(prev);
                if (v) p.set("q", v); else p.delete("q");
                return p;
              }, { replace: true });
            }}
            className="pl-9"
          />
        </div>
        {maintenance && (
          <div className="flex items-center gap-2 mt-3" role="group" aria-label="Vista">
            <Button size="sm" variant={showArchived ? "outline" : "default"} onClick={() => setView(false)}>
              Attivi ({overview.items.length})
            </Button>
            <Button size="sm" variant={showArchived ? "default" : "outline"} onClick={() => setView(true)}>
              Archiviati ({overview.archived.length})
            </Button>
          </div>
        )}
      </Card>

      {!loading && !failed && !maintenance && (
        <Card className="p-3 mb-4 text-xs text-muted-foreground">
          Unisci, Archivia e i nomi alternativi (alias) saranno disponibili dopo l'aggiornamento del database.
        </Card>
      )}

      {!loading && !failed && !showArchived && duplicates.length > 0 && (
        <Card className="p-4 mb-4 shadow-soft">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div>
              <div className="font-display font-semibold">Possibili doppioni da verificare ({duplicates.length})</div>
              <div className="text-xs text-muted-foreground mt-0.5">
                Sono solo suggerimenti: nomi simili possono essere aziende diverse. Nulla viene unito senza la tua conferma.
              </div>
            </div>
            <Button size="sm" variant="outline" onClick={() => setDuplicatesOpen((o) => !o)}>
              {duplicatesOpen ? "Nascondi" : "Mostra"}
            </Button>
          </div>
          {duplicatesOpen && (
            <ul className="mt-3 space-y-2">
              {duplicates.map((d) => (
                <li key={pairKey(d.a.id, d.b.id)} className="rounded-lg border p-3">
                  <div className="text-sm">
                    <span className="font-semibold">{d.a.name}</span>
                    <span className="text-xs text-muted-foreground"> ({totals.get(d.a.id) ?? 0} ingressi)</span>
                    <span className="mx-2 text-muted-foreground">e</span>
                    <span className="font-semibold">{d.b.name}</span>
                    <span className="text-xs text-muted-foreground"> ({totals.get(d.b.id) ?? 0} ingressi)</span>
                  </div>
                  <div className="text-xs text-muted-foreground mt-0.5">Possibile doppione da verificare · {d.reasons.join(" · ")}</div>
                  <div className="flex items-center gap-2 mt-2 flex-wrap">
                    <Button size="sm" variant="outline" className="gap-2" onClick={() => openMerge(d.a.id, d.b.id)}>
                      <GitMerge size={14} /> Verifica e unisci
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => ignore.mutate({ a: d.a.id, b: d.b.id })} disabled={ignore.isPending}>
                      Sono fornitori diversi
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {loading ? loadingBox : failed ? errorBox : empty ? (
        <Card className="p-8 text-center">
          <Building2 className="mx-auto mb-3 text-muted-foreground" size={32} />
          <div className="text-sm text-muted-foreground">
            {q
              ? "Nessun fornitore corrisponde alla ricerca."
              : showArchived
                ? "Nessun fornitore archiviato."
                : "Nessun fornitore presente. Registra un ingresso merci o aggiungi un fornitore per iniziare."}
          </div>
        </Card>
      ) : (
        <div className="space-y-2">
          {items.map(({ supplier: s, total, last_date }) => {
            const place = [s.city, s.province ? `(${s.province})` : ""].map((x) => String(x ?? "").trim()).filter(Boolean).join(" ");
            const contacts = supplierContactsLine(s);
            return (
              <button key={s.id} type="button" onClick={() => setParams({ id: s.id })} className="w-full text-left">
                <Card className="p-4 hover:shadow-elevated transition cursor-pointer">
                  <div className="flex items-center gap-3">
                    <div className="h-10 w-10 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
                      <Building2 size={18} className="text-primary" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold truncate">{s.name}</span>
                        {showArchived
                          ? <Badge variant="outline" className="text-[10px]">Archiviato</Badge>
                          : isSupplierIncomplete(s) && <Badge variant="outline" className="text-[10px]">Dati da completare</Badge>}
                      </div>
                      <div className="text-xs text-muted-foreground mt-0.5">
                        {[place, s.vat ? `P.IVA ${s.vat}` : "", contacts].filter(Boolean).join(" · ") || "Nessun dato aziendale inserito"}
                      </div>
                      <div className="text-xs text-muted-foreground mt-0.5">
                        Ultimo ingresso: {fmtDate(last_date)}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-2xl font-bold leading-none">{total}</div>
                      <div className="text-[11px] text-muted-foreground flex items-center gap-1 justify-end mt-1">
                        <Package size={11} /> ingress{total === 1 ? "o" : "i"}
                      </div>
                    </div>
                  </div>
                </Card>
              </button>
            );
          })}
          {legacy.map((g) => (
            <button key={`nome-${g.key}`} type="button" onClick={() => setParams({ nome: g.name })} className="w-full text-left">
              <Card className="p-4 hover:shadow-elevated transition cursor-pointer border-dashed">
                <div className="flex items-center gap-3">
                  <div className="h-10 w-10 rounded-lg bg-muted flex items-center justify-center shrink-0">
                    <Building2 size={18} className="text-muted-foreground" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold truncate">{g.name}</span>
                      <Badge variant="outline" className="text-[10px]">Solo sugli ingressi</Badge>
                    </div>
                    <div className="text-xs text-muted-foreground mt-0.5">
                      Ultimo ingresso: {fmtDate(g.last_date)}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-2xl font-bold leading-none">{g.total}</div>
                    <div className="text-[11px] text-muted-foreground flex items-center gap-1 justify-end mt-1">
                      <Package size={11} /> ingress{g.total === 1 ? "o" : "i"}
                    </div>
                  </div>
                </div>
              </Card>
            </button>
          ))}
        </div>
      )}
      {dialog}
    </>
  );
}
