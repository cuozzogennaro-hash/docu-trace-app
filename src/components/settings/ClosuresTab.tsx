import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { CalendarOff, Pencil, Trash2, Loader2 } from "lucide-react";
import { useClosures } from "@/hooks/useClosures";
import { romeToday, formatItDate } from "@/lib/backfillWindow";
import {
  WEEKDAYS, LABEL_MAX, weeklyRuleFor, sameWeekdays, validatePeriod, periodPhase, formatPeriod,
  type ClosurePeriod,
} from "@/lib/closures";

const emptyForm = { start_date: "", end_date: "", label: "" };

export default function ClosuresTab() {
  const { data, status, canEdit, userId, refetch } = useClosures();
  const qc = useQueryClient();
  const today = romeToday();
  const currentRule = weeklyRuleFor(today, data.weeklyRules);
  const savedWeekdays = currentRule?.weekdays ?? [];

  const [weekdays, setWeekdays] = useState<number[]>([]);
  const [savingWeekly, setSavingWeekly] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [editing, setEditing] = useState<ClosurePeriod | null>(null);
  const [savingPeriod, setSavingPeriod] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const savedKey = [...savedWeekdays].sort().join(",");
  useEffect(() => {
    setWeekdays(savedWeekdays);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedKey]);

  const ready = status === "ready";
  const editable = canEdit && ready;
  const reload = () => qc.invalidateQueries({ queryKey: ["closures"] });

  if (!canEdit) {
    return (
      <Card className="p-5 max-w-2xl text-sm text-muted-foreground">
        Solo il titolare può vedere e modificare i giorni di chiusura.
      </Card>
    );
  }

  async function saveWeekly() {
    if (!editable || !userId) return;
    setSavingWeekly(true);
    // Vale da oggi in avanti: la data di decorrenza la fissa il database.
    const { error } = await supabase
      .from("closure_weekly_rules" as any)
      .upsert({ user_id: userId, weekdays: [...weekdays].sort(), valid_from: today }, { onConflict: "user_id,valid_from" });
    setSavingWeekly(false);
    if (error) return toast.error(`Salvataggio non riuscito: ${error.message}`);
    toast.success("Chiusura settimanale aggiornata: vale da oggi in avanti");
    reload();
  }

  function startEdit(p: ClosurePeriod) {
    setEditing(p);
    setForm({ start_date: p.start_date, end_date: p.end_date, label: p.label ?? "" });
    setFormError(null);
  }

  function cancelEdit() {
    setEditing(null);
    setForm(emptyForm);
    setFormError(null);
  }

  async function savePeriod() {
    if (!editable || !userId) return;
    const input = { start_date: form.start_date, end_date: form.end_date, label: form.label.trim() || null };
    const problem = validatePeriod(input, data.periods, today, editing ?? undefined);
    setFormError(problem);
    if (problem) return;
    if (
      !editing && input.start_date === today &&
      !window.confirm("Il periodo inizia oggi: dopo il salvataggio non potrà più essere eliminato né accorciato. Confermi?")
    )
      return;
    setSavingPeriod(true);
    const table = supabase.from("closure_periods" as any);
    const { error } = editing
      ? await table.update(
          periodPhase(editing, today) === "ongoing" ? { end_date: input.end_date } : input,
        ).eq("id", editing.id)
      : await table.insert({ user_id: userId, ...input });
    setSavingPeriod(false);
    if (error) return setFormError(error.message);
    toast.success(editing ? "Periodo aggiornato" : "Periodo di chiusura aggiunto");
    cancelEdit();
    reload();
  }

  async function removePeriod(p: ClosurePeriod) {
    if (!editable) return;
    if (!window.confirm(`Eliminare il periodo di chiusura ${formatPeriod(p)}?`)) return;
    const { error } = await supabase.from("closure_periods" as any).delete().eq("id", p.id);
    if (error) return toast.error(error.message);
    toast.success("Periodo eliminato");
    if (editing?.id === p.id) cancelEdit();
    reload();
  }

  const ongoingEdit = !!editing && periodPhase(editing, today) === "ongoing";
  const upcoming = data.periods.filter((p) => periodPhase(p, today) !== "past");
  const past = data.periods.filter((p) => periodPhase(p, today) === "past").reverse();

  return (
    <div className="space-y-6 max-w-2xl">
      <div>
        <h3 className="font-display text-lg font-semibold flex items-center gap-2">
          <CalendarOff size={18} /> Giorni di chiusura
        </h3>
        <p className="text-sm text-muted-foreground">
          Nei giorni di chiusura temperature e sanificazioni non risultano mancanti. Nessuna registrazione
          viene creata in automatico e resta sempre possibile inserirne una a mano. Le chiusure si pianificano
          da oggi in avanti: non si possono dichiarare chiusi giorni già passati.
        </p>
        <p className="text-sm text-muted-foreground mt-2">
          Nei giorni di chiusura non ricevi promemoria per temperature e sanificazioni
        </p>
      </div>

      {status === "loading" && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="animate-spin" size={16} /> Caricamento…</div>
      )}
      {status === "unavailable" && (
        <Card role="status" className="p-4 border-warning/40 bg-warning/5 text-sm">
          La funzione non è ancora attiva per il tuo account: i giorni di chiusura non si possono ancora salvare.
        </Card>
      )}
      {status === "error" && (
        <Card role="alert" className="p-4 border-destructive/40 bg-destructive/5 text-sm flex items-center justify-between gap-3">
          <span>Non è stato possibile leggere i giorni di chiusura.</span>
          <Button size="sm" variant="outline" onClick={() => refetch()}>Riprova</Button>
        </Card>
      )}

      <Card className="p-5 space-y-4">
        <div>
          <div className="font-semibold">Chiusura settimanale</div>
          <p className="text-xs text-muted-foreground">
            Seleziona i giorni in cui l'attività è chiusa ogni settimana.
            {currentRule ? ` Regola attuale in vigore dal ${formatItDate(currentRule.valid_from)}.` : ""}
          </p>
        </div>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Giorni di chiusura settimanale">
          {WEEKDAYS.map((d) => {
            const on = weekdays.includes(d.iso);
            return (
              <Button
                key={d.iso}
                type="button"
                size="sm"
                variant={on ? "default" : "outline"}
                aria-pressed={on}
                aria-label={d.label}
                disabled={!editable}
                onClick={() => setWeekdays((w) => (on ? w.filter((x) => x !== d.iso) : [...w, d.iso]))}
              >
                {d.short}
              </Button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={saveWeekly} disabled={!editable || savingWeekly || sameWeekdays(weekdays, savedWeekdays)}>
            Salva chiusura settimanale
          </Button>
          <span className="text-xs text-muted-foreground">La modifica vale da oggi in avanti e non cambia i giorni passati.</span>
        </div>
      </Card>

      <Card className="p-5 space-y-4">
        <div>
          <div className="font-semibold">{editing ? "Modifica periodo" : "Aggiungi periodo di chiusura o ferie"}</div>
          <p className="text-xs text-muted-foreground">
            Inizio e fine sono inclusi. Per un solo giorno indica la stessa data. I periodi non possono sovrapporsi.
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="closure-start">Data inizio</Label>
            <Input id="closure-start" type="date" min={today} value={form.start_date} disabled={!editable || ongoingEdit}
              onChange={(e) => setForm((f) => ({ ...f, start_date: e.target.value, end_date: f.end_date && f.end_date < e.target.value ? e.target.value : f.end_date }))} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="closure-end">Data fine</Label>
            <Input id="closure-end" type="date" min={ongoingEdit ? editing!.end_date : form.start_date || today} value={form.end_date} disabled={!editable}
              onChange={(e) => setForm((f) => ({ ...f, end_date: e.target.value }))} />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="closure-label">Etichetta (facoltativa)</Label>
            <Input id="closure-label" maxLength={LABEL_MAX} placeholder="Es. Ferie, Chiusura straordinaria" value={form.label} disabled={!editable || ongoingEdit}
              onChange={(e) => setForm((f) => ({ ...f, label: e.target.value }))} />
          </div>
        </div>
        {ongoingEdit && (
          <p className="text-xs text-muted-foreground">Periodo già iniziato: puoi solo posticipare la data di fine.</p>
        )}
        {formError && <p role="alert" className="text-sm text-destructive">{formError}</p>}
        <div className="flex flex-wrap gap-2">
          <Button onClick={savePeriod} disabled={!editable || savingPeriod}>
            {editing ? "Salva modifiche" : "Aggiungi periodo"}
          </Button>
          {editing && <Button variant="outline" onClick={cancelEdit}>Annulla</Button>}
        </div>
      </Card>

      <div className="space-y-2">
        <div className="font-semibold">Periodi in corso e futuri</div>
        {upcoming.length === 0 && <p className="text-sm text-muted-foreground">Nessun periodo di chiusura pianificato.</p>}
        {upcoming.map((p) => {
          const phase = periodPhase(p, today);
          return (
            <Card key={p.id} className="p-3 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="font-medium">{formatPeriod(p)}</div>
                <div className="text-xs text-muted-foreground break-words">{p.label || "Chiusura"}</div>
              </div>
              <div className="flex items-center gap-2">
                {phase === "ongoing" && <Badge variant="secondary">In corso</Badge>}
                <Button size="sm" variant="outline" className="gap-1.5" disabled={!editable} onClick={() => startEdit(p)}>
                  <Pencil size={14} /> {phase === "ongoing" ? "Estendi" : "Modifica"}
                </Button>
                {phase === "future" && (
                  <Button size="sm" variant="ghost" className="gap-1.5" disabled={!editable} onClick={() => removePeriod(p)}>
                    <Trash2 size={14} /> Elimina
                  </Button>
                )}
              </div>
            </Card>
          );
        })}
      </div>

      {past.length > 0 && (
        <div className="space-y-2">
          <div className="font-semibold">Periodi conclusi</div>
          <p className="text-xs text-muted-foreground">Restano nello storico e non sono modificabili.</p>
          {past.map((p) => (
            <Card key={p.id} className="p-3 text-sm text-muted-foreground">
              <span className="font-medium text-foreground">{formatPeriod(p)}</span> • {p.label || "Chiusura"}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
