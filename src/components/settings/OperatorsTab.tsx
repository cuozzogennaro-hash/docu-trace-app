import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { hashPin } from "@/hooks/useOperators";
import { toast } from "sonner";
import { UserPlus, UserCircle2, Trash2, KeyRound, Loader2, ListChecks, Sparkles, Thermometer, Pencil, Copy, AtSign, Bell, FileDown, ShieldCheck, HeartPulse, EyeOff, Settings2, AlertTriangle } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { loadPdfTools } from "@/lib/pdfTools";
import { useCompany } from "@/hooks/useCompany";

type Op = {
  id: string;
  name: string;
  role: string | null;
  is_active: boolean;
  login_handle: string;
  is_admin: boolean;
  health_cert_expiry: string | null;
  health_cert_reminder_days: number;
  hide_in_reports: boolean;
};
type Asset = { id: string; name: string; asset_type: string; cleaning_product: string | null };
type Assignment = {
  id: string;
  operator_id: string;
  asset_id: string;
  task_type: "sanitation" | "temperature";
  frequency: "daily" | "weekly" | "monthly";
  due_time: string | null;
};

const FREQ_LABEL = { daily: "Giornaliero", weekly: "Settimanale", monthly: "Mensile" } as const;

export default function OperatorsTab() {
  const [list, setList] = useState<Op[]>([]);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const { company } = useCompany();

  // create dialog
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [pin, setPin] = useState("");
  const [pin2, setPin2] = useState("");
  const [busy, setBusy] = useState(false);

  // tasks dialog
  const [tasksFor, setTasksFor] = useState<Op | null>(null);

  // edit handle dialog
  const [editingHandle, setEditingHandle] = useState<Op | null>(null);
  const [handleDraft, setHandleDraft] = useState("");

  // edit operator details dialog (health cert + report visibility)
  const [editingOp, setEditingOp] = useState<Op | null>(null);
  const [healthDate, setHealthDate] = useState<string>("");
  const [reminderDays, setReminderDays] = useState<number>(30);
  const [hideInReports, setHideInReports] = useState<boolean>(false);
  const [savingDetails, setSavingDetails] = useState(false);

  async function load() {
    const [ops, ass, ta] = await Promise.all([
      supabase.from("operators").select("id, name, role, is_active, login_handle, is_admin, health_cert_expiry, health_cert_reminder_days, hide_in_reports").order("name"),
      supabase.from("assets").select("id, name, asset_type, cleaning_product").order("name"),
      supabase.from("task_assignments").select("*"),
    ]);
    setList((ops.data as Op[]) ?? []);
    setAssets((ass.data as Asset[]) ?? []);
    setAssignments((ta.data as Assignment[]) ?? []);
  }
  useEffect(() => { load(); }, []);

  async function create() {
    if (!name.trim()) return toast.error("Nome obbligatorio");
    if (pin.length < 4) return toast.error("PIN minimo 4 cifre");
    if (pin !== pin2) return toast.error("I PIN non coincidono");
    setBusy(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error("Non autenticato");
      const pin_hash = await hashPin(pin, user.id);
      const { error } = await supabase.from("operators").insert({
        user_id: user.id,
        name: name.trim(),
        role: role.trim() || null,
        pin_hash,
        login_handle: "", // trigger fills automatically
      });
      if (error) throw error;
      toast.success("Operatore creato");
      setName(""); setRole(""); setPin(""); setPin2("");
      setOpen(false);
      load();
    } catch (e: any) {
      toast.error(e.message ?? "Errore");
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    if (!confirm("Eliminare l'operatore?")) return;
    await supabase.from("operators").delete().eq("id", id);
    load();
  }

  async function resetPin(op: Op) {
    const newPin = prompt(`Nuovo PIN per ${op.name} (min. 4 cifre):`);
    if (!newPin || newPin.length < 4) return;
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    const pin_hash = await hashPin(newPin, user.id);
    await supabase.from("operators").update({ pin_hash }).eq("id", op.id);
    toast.success("PIN aggiornato");
  }

  async function saveHandle() {
    if (!editingHandle) return;
    const v = handleDraft.trim().toLowerCase().replace(/[^a-z0-9-]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
    if (v.length < 3) return toast.error("Min. 3 caratteri (lettere/numeri/trattini)");
    const { error } = await supabase.from("operators").update({ login_handle: v }).eq("id", editingHandle.id);
    if (error) {
      if (error.code === "23505") return toast.error("Nome utente già in uso");
      return toast.error(error.message);
    }
    toast.success("Nome utente aggiornato");
    setEditingHandle(null);
    load();
  }

  function copyHandle(handle: string) {
    navigator.clipboard.writeText(handle);
    toast.success("Copiato");
  }

  function openDetails(op: Op) {
    setEditingOp(op);
    setHealthDate(op.health_cert_expiry ?? "");
    setReminderDays(op.health_cert_reminder_days ?? 30);
    setHideInReports(!!op.hide_in_reports);
  }

  async function saveDetails() {
    if (!editingOp) return;
    setSavingDetails(true);
    const { error } = await supabase.from("operators").update({
      health_cert_expiry: healthDate || null,
      health_cert_reminder_days: Number.isFinite(reminderDays) && reminderDays >= 0 ? reminderDays : 30,
      hide_in_reports: hideInReports,
    }).eq("id", editingOp.id);
    setSavingDetails(false);
    if (error) return toast.error(error.message);
    toast.success("Scheda operatore aggiornata");
    setEditingOp(null);
    load();
  }

  function healthStatus(op: Op): { label: string; tone: "ok" | "soon" | "expired" } | null {
    if (!op.health_cert_expiry) return null;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const exp = new Date(op.health_cert_expiry + "T00:00:00");
    const diff = Math.round((exp.getTime() - today.getTime()) / 86400000);
    const fmt = exp.toLocaleDateString("it-IT");
    if (diff < 0) return { label: `Libretto scaduto il ${fmt}`, tone: "expired" };
    if (diff <= (op.health_cert_reminder_days ?? 30)) return { label: `Libretto scade il ${fmt} (${diff}g)`, tone: "soon" };
    return { label: `Libretto valido fino al ${fmt}`, tone: "ok" };
  }

  async function toggleAssignment(operatorId: string, assetId: string, taskType: "sanitation" | "temperature", checked: boolean) {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    if (checked) {
      const { error } = await supabase.from("task_assignments").insert({
        user_id: user.id,
        operator_id: operatorId,
        asset_id: assetId,
        task_type: taskType,
        frequency: "daily",
      });
      if (error) return toast.error(error.message);
    } else {
      await supabase.from("task_assignments").delete()
        .eq("operator_id", operatorId).eq("asset_id", assetId).eq("task_type", taskType);
    }
    load();
  }

  async function setFrequency(assignmentId: string, frequency: "daily" | "weekly" | "monthly") {
    await supabase.from("task_assignments").update({ frequency }).eq("id", assignmentId);
    load();
  }

  async function setDueTime(assignmentId: string, time: string) {
    await supabase.from("task_assignments").update({ due_time: time || null }).eq("id", assignmentId);
    load();
  }

  function getAssignment(operatorId: string, assetId: string, taskType: "sanitation" | "temperature") {
    return assignments.find((a) => a.operator_id === operatorId && a.asset_id === assetId && a.task_type === taskType);
  }

  const fridgeAssets = assets.filter((a) => a.asset_type === "fridge" || a.asset_type === "freezer");

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="font-display text-lg font-semibold">Operatori</h3>
          <p className="text-sm text-muted-foreground">Crea profili PIN e assegna le mansioni HACCP.</p>
        </div>
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger asChild>
            <Button className="bg-gradient-primary gap-2"><UserPlus size={16} /> Nuovo</Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader><DialogTitle>Nuovo operatore</DialogTitle></DialogHeader>
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label>Nome *</Label>
                <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Mario Rossi" />
              </div>
              <div className="space-y-1.5">
                <Label>Mansione</Label>
                <Input value={role} onChange={(e) => setRole(e.target.value)} placeholder="Banco carni" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label>PIN</Label>
                  <Input type="password" inputMode="numeric" maxLength={6} value={pin}
                    onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
                    className="text-center font-mono tracking-widest" />
                </div>
                <div className="space-y-1.5">
                  <Label>Conferma</Label>
                  <Input type="password" inputMode="numeric" maxLength={6} value={pin2}
                    onChange={(e) => setPin2(e.target.value.replace(/\D/g, ""))}
                    className="text-center font-mono tracking-widest" />
                </div>
              </div>
              <Button onClick={create} disabled={busy} className="w-full bg-gradient-primary">
                {busy ? <Loader2 className="animate-spin" size={16} /> : "Crea"}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      {list.length === 0 ? (
        <Card className="p-10 text-center text-muted-foreground">
          Nessun operatore. Creane uno per iniziare a tracciare chi esegue le registrazioni.
        </Card>
      ) : (
        <div className="grid sm:grid-cols-2 gap-3">
          {list.map((op) => {
            const opAssigns = assignments.filter((a) => a.operator_id === op.id);
            return (
              <Card key={op.id} className="p-4">
                <div className="flex items-center gap-3">
                  <div className="h-12 w-12 rounded-full bg-gradient-primary flex items-center justify-center shrink-0">
                    <UserCircle2 className="text-primary-foreground" size={26} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="font-semibold truncate">{op.name}</div>
                    {op.is_admin && (
                      <div className="text-[10px] font-semibold text-primary flex items-center gap-1">
                        <ShieldCheck size={10} /> Amministratore
                      </div>
                    )}
                    {op.role && <div className="text-xs text-muted-foreground truncate">{op.role}</div>}
                    <div className="text-xs text-muted-foreground mt-0.5">
                      {opAssigns.length} {opAssigns.length === 1 ? "compito" : "compiti"} assegnati
                    </div>
                  </div>
                  <div className="flex flex-col gap-1">
                    <Button size="icon" variant="ghost" onClick={() => setTasksFor(op)} title="Mansioni">
                      <ListChecks size={16} />
                    </Button>
                    <Button size="icon" variant="ghost" onClick={() => openDetails(op)} title="Scheda operatore">
                      <Settings2 size={16} />
                    </Button>
                    <Button size="icon" variant="ghost" onClick={() => resetPin(op)} title="Reset PIN">
                      <KeyRound size={16} />
                    </Button>
                    <Button size="icon" variant="ghost" onClick={() => remove(op.id)} title="Elimina">
                      <Trash2 size={16} className="text-destructive" />
                    </Button>
                  </div>
                </div>
                {(() => {
                  const h = healthStatus(op);
                  if (!h && !op.hide_in_reports) return null;
                  return (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {h && (
                        <span className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full border ${
                          h.tone === "expired" ? "bg-destructive/10 text-destructive border-destructive/30" :
                          h.tone === "soon" ? "bg-orange-500/10 text-orange-600 border-orange-500/30" :
                          "bg-emerald-500/10 text-emerald-700 border-emerald-500/30"
                        }`}>
                          {h.tone === "ok" ? <HeartPulse size={11} /> : <AlertTriangle size={11} />}
                          {h.label}
                        </span>
                      )}
                      {op.hide_in_reports && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full border bg-muted text-muted-foreground border-border">
                          <EyeOff size={11} /> Mascherato nei report
                        </span>
                      )}
                    </div>
                  );
                })()}
                <div className="mt-3 pt-3 border-t border-border flex items-center gap-2">
                  <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer mr-2">
                    <Checkbox
                      checked={op.is_admin}
                      onCheckedChange={async (v) => {
                        await supabase.from("operators").update({ is_admin: !!v }).eq("id", op.id);
                        load();
                        toast.success(v ? `${op.name} è ora amministratore` : `Rimossi privilegi admin a ${op.name}`);
                      }}
                    />
                    Admin
                  </label>
                  <AtSign size={14} className="text-muted-foreground shrink-0" />
                  <code className="flex-1 text-xs font-mono bg-muted/60 rounded px-2 py-1 truncate">{op.login_handle}</code>
                  <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => copyHandle(op.login_handle)} title="Copia">
                    <Copy size={13} />
                  </Button>
                  <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => { setEditingHandle(op); setHandleDraft(op.login_handle); }} title="Modifica">
                    <Pencil size={13} />
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Tasks assignment dialog */}
      <Dialog open={!!tasksFor} onOpenChange={(v) => !v && setTasksFor(null)}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ListChecks size={20} /> Mansioni di {tasksFor?.name}
            </DialogTitle>
          </DialogHeader>

          {assets.length === 0 ? (
            <p className="text-sm text-muted-foreground py-6 text-center">
              Nessuna attrezzatura in anagrafica. Aggiungile prima nella tab "Attrezzature".
            </p>
          ) : (
            <div className="space-y-6">
              {/* Sanitation */}
              <section>
                <div className="flex items-center gap-2 mb-2">
                  <Sparkles size={16} className="text-primary" />
                  <h4 className="font-semibold">Sanificazione</h4>
                </div>
                <div className="space-y-1.5">
                  {assets.filter((a) => {
                    const taken = assignments.some((x) => x.asset_id === a.id && x.task_type === "sanitation" && x.operator_id !== tasksFor?.id);
                    const mine = assignments.some((x) => x.asset_id === a.id && x.task_type === "sanitation" && x.operator_id === tasksFor?.id);
                    return !taken || mine;
                  }).map((a) => {
                    const ass = tasksFor && getAssignment(tasksFor.id, a.id, "sanitation");
                    return (
                      <div key={a.id} className="flex items-center gap-3 p-2 rounded-lg hover:bg-muted">
                        <Checkbox
                          id={`san-${a.id}`}
                          checked={!!ass}
                          onCheckedChange={(c) => tasksFor && toggleAssignment(tasksFor.id, a.id, "sanitation", !!c)}
                        />
                        <label htmlFor={`san-${a.id}`} className="flex-1 text-sm cursor-pointer">
                          {a.name}
                          {a.cleaning_product && <span className="text-muted-foreground ml-2 text-xs">· {a.cleaning_product}</span>}
                        </label>
                        {ass && (
                          <div className="flex items-center gap-2">
                            <Select value={ass.frequency} onValueChange={(v: any) => setFrequency(ass.id, v)}>
                              <SelectTrigger className="w-32 h-8 text-xs"><SelectValue /></SelectTrigger>
                              <SelectContent>
                                {(Object.keys(FREQ_LABEL) as Array<keyof typeof FREQ_LABEL>).map((k) => (
                                  <SelectItem key={k} value={k}>{FREQ_LABEL[k]}</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                            <div className="flex items-center gap-1" title="Ora notifica promemoria">
                              <Bell size={14} className="text-muted-foreground shrink-0" />
                              <Input
                                type="time"
                                value={ass.due_time?.slice(0, 5) ?? ""}
                                onChange={(e) => setDueTime(ass.id, e.target.value)}
                                className="w-24 h-8 text-xs"
                                placeholder="--:--"
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* Temperature */}
              <section>
                <div className="flex items-center gap-2 mb-2">
                  <Thermometer size={16} className="text-primary" />
                  <h4 className="font-semibold">Rilevazione temperatura</h4>
                </div>
                {fridgeAssets.length === 0 ? (
                  <p className="text-xs text-muted-foreground">Nessun frigo/congelatore in anagrafica.</p>
                ) : (
                  <div className="space-y-1.5">
                    {fridgeAssets.filter((a) => {
                      const taken = assignments.some((x) => x.asset_id === a.id && x.task_type === "temperature" && x.operator_id !== tasksFor?.id);
                      const mine = assignments.some((x) => x.asset_id === a.id && x.task_type === "temperature" && x.operator_id === tasksFor?.id);
                      return !taken || mine;
                    }).map((a) => {
                      const ass = tasksFor && getAssignment(tasksFor.id, a.id, "temperature");
                      return (
                        <div key={a.id} className="flex items-center gap-3 p-2 rounded-lg hover:bg-muted">
                          <Checkbox
                            id={`tmp-${a.id}`}
                            checked={!!ass}
                            onCheckedChange={(c) => tasksFor && toggleAssignment(tasksFor.id, a.id, "temperature", !!c)}
                          />
                          <label htmlFor={`tmp-${a.id}`} className="flex-1 text-sm cursor-pointer">{a.name}</label>
                          {ass && (
                            <div className="flex items-center gap-2">
                              <Select value={ass.frequency} onValueChange={(v: any) => setFrequency(ass.id, v)}>
                                <SelectTrigger className="w-32 h-8 text-xs"><SelectValue /></SelectTrigger>
                                <SelectContent>
                                  {(Object.keys(FREQ_LABEL) as Array<keyof typeof FREQ_LABEL>).map((k) => (
                                    <SelectItem key={k} value={k}>{FREQ_LABEL[k]}</SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                              <div className="flex items-center gap-1" title="Ora notifica promemoria">
                                <Bell size={14} className="text-muted-foreground shrink-0" />
                                <Input
                                  type="time"
                                  value={ass.due_time?.slice(0, 5) ?? ""}
                                  onChange={(e) => setDueTime(ass.id, e.target.value)}
                                  className="w-24 h-8 text-xs"
                                  placeholder="--:--"
                                />
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          )}

          <DialogFooter>
            <Button onClick={() => setTasksFor(null)} className="bg-gradient-primary">Fatto</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {/* Summary grid */}
      {assignments.length > 0 && (
        <SummaryGrid list={list} assignments={assignments} assets={assets} company={company} />
      )}
      {/* Edit handle dialog */}
      <Dialog open={!!editingHandle} onOpenChange={(v) => !v && setEditingHandle(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Nome utente di {editingHandle?.name}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>Nome utente univoco</Label>
              <Input
                value={handleDraft}
                onChange={(e) => setHandleDraft(e.target.value)}
                placeholder="mario-bistrotdamario"
                className="font-mono"
                maxLength={60}
              />
              <p className="text-xs text-muted-foreground">
                L'operatore lo userà per accedere dalla pagina di login. Solo lettere minuscole, numeri e trattini.
              </p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setEditingHandle(null)}>Annulla</Button>
            <Button onClick={saveHandle} className="bg-gradient-primary">Salva</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit operator details dialog */}
      <Dialog open={!!editingOp} onOpenChange={(v) => !v && setEditingOp(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Settings2 size={18} /> Scheda di {editingOp?.name}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label className="flex items-center gap-1.5">
                <HeartPulse size={14} /> Scadenza libretto sanitario
              </Label>
              <Input
                type="date"
                value={healthDate}
                onChange={(e) => setHealthDate(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">Lascia vuoto se non gestito.</p>
            </div>
            <div className="space-y-1.5">
              <Label className="flex items-center gap-1.5">
                <Bell size={14} /> Promemoria (giorni prima della scadenza)
              </Label>
              <Input
                type="number"
                min={0}
                max={365}
                value={reminderDays}
                onChange={(e) => setReminderDays(parseInt(e.target.value || "0", 10))}
                disabled={!healthDate}
              />
              <p className="text-xs text-muted-foreground">
                Ti avviseremo nella scheda operatori quando la scadenza è entro questo numero di giorni.
              </p>
            </div>
            <div className="rounded-lg border border-border p-3 flex items-start gap-3">
              <Checkbox
                id="hide-reports"
                checked={hideInReports}
                onCheckedChange={(c) => setHideInReports(!!c)}
                className="mt-0.5"
              />
              <label htmlFor="hide-reports" className="text-sm cursor-pointer flex-1">
                <div className="font-medium flex items-center gap-1.5">
                  <EyeOff size={14} /> Nascondi nei report
                </div>
                <div className="text-xs text-muted-foreground mt-0.5">
                  Nei PDF e nelle stampe il nome di questo operatore verrà sostituito con <strong>“Amministratore”</strong>.
                </div>
              </label>
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setEditingOp(null)}>Annulla</Button>
            <Button onClick={saveDetails} disabled={savingDetails} className="bg-gradient-primary">
              {savingDetails ? <Loader2 className="animate-spin" size={16} /> : "Salva"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

const FREQ_LABEL_PDF = { daily: "Giornaliero", weekly: "Settimanale", monthly: "Mensile" } as const;

async function downloadSummaryPdf(list: Op[], assignments: Assignment[], assets: Asset[], company: any) {
  const { jsPDF, autoTable } = await loadPdfTools();
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  doc.setFontSize(16);
  doc.text("Riepilogo Compiti Assegnati", 14, 20);
  doc.setFontSize(10);
  if (company?.business_name) doc.text(company.business_name, 14, 28);
  const startY = company?.business_name ? 34 : 28;
  const sorted = [...assignments].sort((a, b) => {
    const nA = list.find((o) => o.id === a.operator_id)?.name ?? "";
    const nB = list.find((o) => o.id === b.operator_id)?.name ?? "";
    return nA.localeCompare(nB);
  });
  autoTable(doc, {
    startY,
    head: [["Operatore", "Tipo", "Attrezzatura", "Frequenza", "Ora"]],
    body: sorted.map((a) => [
      list.find((o) => o.id === a.operator_id)?.name ?? "—",
      a.task_type === "sanitation" ? "Sanificazione" : "Temperatura",
      assets.find((x) => x.id === a.asset_id)?.name ?? "—",
      FREQ_LABEL[a.frequency],
      a.due_time?.slice(0, 5) ?? "—",
    ]),
    styles: { fontSize: 9 },
    headStyles: { fillColor: [59, 130, 246] },
  });
  doc.save("riepilogo_compiti.pdf");
}

function SummaryGrid({ list, assignments, assets, company }: { list: Op[]; assignments: Assignment[]; assets: Asset[]; company: any }) {
  const sorted = [...assignments].sort((a, b) => {
    const nA = list.find((o) => o.id === a.operator_id)?.name ?? "";
    const nB = list.find((o) => o.id === b.operator_id)?.name ?? "";
    return nA.localeCompare(nB);
  });
  return (
    <div className="mt-6">
      <div className="flex items-center justify-between mb-3">
        <h3 className="font-display text-lg font-semibold">Riepilogo compiti assegnati</h3>
        <Button size="sm" variant="outline" className="gap-1.5" onClick={() => downloadSummaryPdf(list, assignments, assets, company)}>
          <FileDown size={14} /> PDF
        </Button>
      </div>
      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Operatore</TableHead>
                <TableHead>Tipo</TableHead>
                <TableHead>Attrezzatura</TableHead>
                <TableHead>Frequenza</TableHead>
                <TableHead>Ora</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {sorted.map((a) => (
                <TableRow key={a.id}>
                  <TableCell className="font-medium">{list.find((o) => o.id === a.operator_id)?.name ?? "—"}</TableCell>
                  <TableCell>{a.task_type === "sanitation" ? "Sanificazione" : "Temperatura"}</TableCell>
                  <TableCell>{assets.find((x) => x.id === a.asset_id)?.name ?? "—"}</TableCell>
                  <TableCell>{FREQ_LABEL[a.frequency]}</TableCell>
                  <TableCell>{a.due_time?.slice(0, 5) ?? "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </Card>
    </div>
  );
}