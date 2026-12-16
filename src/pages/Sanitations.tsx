import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import PageHeader from "@/components/PageHeader";
import AssetManager, { useAssets } from "@/components/AssetManager";
import OperatorPinDialog from "@/components/OperatorPinDialog";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "sonner";
import { Sparkles, ShieldCheck, CheckCircle2, AlertTriangle, XCircle, PowerOff } from "lucide-react";
import AssetServiceDialog, { reactivateAsset } from "@/components/AssetServiceDialog";
import { useAuth } from "@/hooks/useAuth";
import { useOperatorSession } from "@/hooks/useOperatorSession";
import { romeToday, getEntryState, entryNotice } from "@/lib/backfillWindow";
import { useClosures } from "@/hooks/useClosures";
import { getClosure } from "@/lib/closures";
import ClosedDayBanner from "@/components/ClosedDayBanner";
import { OWNER_OPERATOR_NAME } from "@/lib/bulkEntry";

function periodBounds(eventDate: string) {
  const ed = new Date(eventDate + "T00:00:00");
  const monthStart = new Date(ed.getFullYear(), ed.getMonth(), 1);
  const day = ed.getDay(); // 0=Sun..6=Sat
  const diff = day === 0 ? -6 : 1 - day;
  const weekStart = new Date(ed);
  weekStart.setDate(ed.getDate() + diff);
  const fmt = (d: Date) => d.toISOString().slice(0, 10);
  return { monthStart: fmt(monthStart), weekStart: fmt(weekStart), today: eventDate };
}

export default function Sanitations() {
  const { assets, refresh } = useAssets();
  const [eventDate, setEventDate] = useState(romeToday());
  // Recupero registrazioni mancanti: solo titolare (sessione senza operatore attivo)
  const { session } = useAuth();
  const { operator: sessionOperator } = useOperatorSession();
  const isOwner = !!session && !sessionOperator;
  const entry = getEntryState(eventDate, { isOwner });
  const notice = entryNotice(eventDate, entry);
  // Giorno di chiusura: nessuna registrazione dovuta, l'inserimento resta possibile
  const { data: closures } = useClosures();
  const closure = getClosure(eventDate, closures);
  // Attrezzature spuntate e prodotto usato per ciascuna: si conferma una volta sola
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [products, setProducts] = useState<Record<string, string>>({});
  const activeAssetsForm = assets.filter((a: any) => !a.out_of_service);
  const selectedIds = activeAssetsForm.filter((a) => checked[a.id]).map((a) => a.id);
  const productFor = (a: any) => products[a.id] ?? a.cleaning_product ?? "";
  const [rows, setRows] = useState<any[]>([]);
  const [periodRows, setPeriodRows] = useState<any[]>([]);
  const [assignments, setAssignments] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const [pinOpen, setPinOpen] = useState(false);

  async function load() {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    const { monthStart } = periodBounds(eventDate);
    const { data } = await supabase
      .from("sanitations")
      .select("*, assets(name)")
      .eq("event_date", eventDate)
      .order("event_date", { ascending: false })
      .limit(30);
    setRows(data ?? []);
    const { data: period } = await supabase
      .from("sanitations")
      .select("id, asset_id, event_date, operator, product_used, assets(name)")
      .gte("event_date", monthStart)
      .lte("event_date", eventDate)
      .order("event_date", { ascending: false });
    setPeriodRows(period ?? []);
    const { data: tasks } = await supabase
      .from("task_assignments")
      .select("asset_id, operator_id, frequency")
      .eq("user_id", user.id)
      .eq("task_type", "sanitation");
    const opIds = Array.from(new Set((tasks ?? []).map((t: any) => t.operator_id).filter(Boolean)));
    let opMap: Record<string, string> = {};
    if (opIds.length) {
      const { data: ops } = await supabase
        .from("operators")
        .select("id, name")
        .in("id", opIds);
      opMap = Object.fromEntries((ops ?? []).map((o: any) => [o.id, o.name]));
    }
    setAssignments((tasks ?? []).map((t: any) => ({ ...t, operators: { name: opMap[t.operator_id] } })));
  }
  useEffect(() => {
    load();
  }, [eventDate]);

  useEffect(() => {
    const onFocus = () => {
      load();
      refresh();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventDate]);

  function handleSave() {
    if (entry.mode === "readonly") return toast.error(notice ?? "Sola lettura");
    if (!selectedIds.length) return toast.error("Seleziona almeno un'attrezzatura");
    // Il titolare registra direttamente, senza identificarsi
    if (isOwner) return saveAll({ id: null, name: OWNER_OPERATOR_NAME });
    setPinOpen(true);
  }

  async function saveAll(op: { id: string | null; name: string }) {
    const toSave = activeAssetsForm.filter((a) => checked[a.id]);
    if (!toSave.length || busy) return;
    setBusy(true);
    const { data: { user } } = await supabase.auth.getUser();
    const { error } = await supabase.from("sanitations").insert(
      toSave.map((a) => ({
        user_id: user!.id,
        asset_id: a.id,
        event_date: eventDate,
        operator: op.name,
        operator_id: op.id,
        product_used: productFor(a),
      })),
    );
    setBusy(false);
    if (error) return toast.error(error.message);
    toast.success(
      toSave.length === 1 ? "1 sanificazione registrata" : `${toSave.length} sanificazioni registrate`,
    );
    setChecked({});
    setProducts({});
    load();
  }

  return (
    <>
      <PageHeader
        title="Sanificazione"
        subtitle="Registra le operazioni di pulizia e sanificazione"
        action={<AssetManager onChange={refresh} />}
      />
      <Card className="p-5 shadow-soft mb-6">
        <div className="space-y-2 max-w-xs">
          <Label htmlFor="san-date">Data</Label>
          <Input id="san-date" type="date" value={eventDate} onChange={(e) => setEventDate(e.target.value)} />
        </div>
        <ClosedDayBanner closure={closure} className="mt-4" />
        {notice && (
          <div
            role="status"
            className={`mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm ${
              entry.mode === "backfill"
                ? "border-yellow-500 bg-yellow-50/50 text-yellow-800 dark:bg-yellow-950/20 dark:text-yellow-200 font-medium"
                : "border-border bg-muted/40 text-muted-foreground"
            }`}
          >
            <span>{notice}</span>
            <Button type="button" size="sm" variant="outline" onClick={() => setEventDate(romeToday())}>
              Torna a oggi
            </Button>
          </div>
        )}
        {activeAssetsForm.length > 0 && (
          <>
            <div className="mt-4 flex justify-end">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={entry.mode === "readonly"}
                onClick={() =>
                  setChecked(
                    selectedIds.length === activeAssetsForm.length
                      ? {}
                      : Object.fromEntries(activeAssetsForm.map((a) => [a.id, true])),
                  )
                }
              >
                {selectedIds.length === activeAssetsForm.length ? "Deseleziona tutte" : "Seleziona tutte"}
              </Button>
            </div>
            <div className="mt-2 divide-y divide-border rounded-lg border border-border">
              {activeAssetsForm.map((a: any) => {
                const done = rows.some((r) => r.asset_id === a.id);
                return (
                  <div key={a.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between">
                    <label className="flex min-w-0 items-center gap-3">
                      <Checkbox
                        checked={!!checked[a.id]}
                        disabled={entry.mode === "readonly"}
                        onCheckedChange={(v) => setChecked((c) => ({ ...c, [a.id]: v === true }))}
                      />
                      <span className="min-w-0">
                        <span className="block font-medium break-words">{a.name}</span>
                        {done && <span className="block text-xs text-muted-foreground">Già registrata</span>}
                      </span>
                    </label>
                    <Input
                      aria-label={`Prodotto usato ${a.name}`}
                      className="sm:w-64 sm:shrink-0"
                      placeholder="Detergente/sanificante"
                      disabled={entry.mode === "readonly"}
                      value={productFor(a)}
                      onChange={(e) => setProducts((p) => ({ ...p, [a.id]: e.target.value }))}
                    />
                  </div>
                );
              })}
            </div>
          </>
        )}
        <Button onClick={handleSave} disabled={busy || entry.mode === "readonly" || selectedIds.length === 0} className="mt-5 w-full lg:w-auto bg-gradient-primary gap-2">
          <ShieldCheck size={16} /> {selectedIds.length > 0 ? `Registra tutte (${selectedIds.length})` : "Registra tutte"}
        </Button>
      </Card>

      <OperatorPinDialog
        open={pinOpen}
        onOpenChange={setPinOpen}
        onConfirm={saveAll}
        title="Chi sta registrando queste sanificazioni?"
      />

      <div className="space-y-2">
        {(() => {
          const activeAssets = assets.filter((a: any) => !a.out_of_service);
          const outOfServiceAssets = assets.filter((a: any) => a.out_of_service);
          const { monthStart, weekStart } = periodBounds(eventDate);
          // Mappa per assegnazione → ultimo record nel periodo della sua frequenza
          const assignmentDone = new Map<string, any>();
          for (const a of assignments) {
            const start = a.frequency === "monthly" ? monthStart : a.frequency === "weekly" ? weekStart : eventDate;
            const rec = periodRows.find(
              (r) => r.asset_id === a.asset_id && r.event_date >= start && r.event_date <= eventDate,
            );
            if (rec) assignmentDone.set(a.asset_id, rec);
          }
          const todayIds = new Set(rows.map((r) => r.asset_id));
          // Cards verdi extra: assegnazioni completate nel periodo ma non oggi
          const extraDone = Array.from(assignmentDone.entries())
            .filter(([assetId, rec]) => !todayIds.has(assetId) && rec.event_date !== eventDate)
            .map(([, rec]) => rec);
          const assignedAssetIds = new Set(assignments.map((a) => a.asset_id));
          const notDone = activeAssets.filter(
            (a) => assignedAssetIds.has(a.id) && !todayIds.has(a.id) && !assignmentDone.has(a.id),
          );
          const unassigned = activeAssets.filter(
            (a) => !assignedAssetIds.has(a.id) && !todayIds.has(a.id),
          );

          return (
            <>
              {rows.map((r) => (
                <Card key={r.id} className="p-4 flex items-center justify-between border-l-4 border-l-green-500">
                  <div className="flex items-center gap-3">
                    <CheckCircle2 className="text-green-600 shrink-0" size={20} />
                    <div>
                      <div className="font-semibold">{r.assets?.name}</div>
                      <div className="text-xs text-muted-foreground">
                        {r.event_date} • {r.operator || "—"} • <span className="text-green-700 font-medium">Effettuata</span>
                      </div>
                    </div>
                  </div>
                  <div className="text-sm text-muted-foreground">{r.product_used}</div>
                </Card>
              ))}

              {extraDone.map((r) => (
                <Card key={`ex-${r.id}`} className="p-4 flex items-center justify-between border-l-4 border-l-green-500">
                  <div className="flex items-center gap-3">
                    <CheckCircle2 className="text-green-600 shrink-0" size={20} />
                    <div>
                      <div className="font-semibold">{r.assets?.name}</div>
                      <div className="text-xs text-muted-foreground">
                        {r.event_date} • {r.operator || "—"} •{" "}
                        <span className="text-green-700 font-medium">Effettuata nel periodo</span>
                      </div>
                    </div>
                  </div>
                  <div className="text-sm text-muted-foreground">{r.product_used}</div>
                </Card>
              ))}

              {!closure && notDone.map((a) => {
                const assign = assignments.find((x) => x.asset_id === a.id);
                return (
                  <Card
                    key={`nd-${a.id}`}
                    className="p-4 flex items-center justify-between border-l-4 border-l-red-500 bg-red-50/50 dark:bg-red-950/20"
                  >
                    <div className="flex items-center gap-3">
                      <XCircle className="text-red-600 shrink-0" size={20} />
                      <div>
                        <div className="font-semibold">{a.name}</div>
                        <div className="text-xs text-muted-foreground">
                          Assegnata a {assign?.operators?.name || "operatore"} •{" "}
                          <span className="text-red-700 font-medium">Non effettuata</span>
                        </div>
                      </div>
                    </div>
                    <AssetServiceDialog
                      assetId={a.id}
                      assetName={a.name}
                      area="pulizia"
                      onDone={() => { load(); refresh(); }}
                    />
                  </Card>
                );
              })}

              {unassigned.map((a) => (
                <Card
                  key={`ua-${a.id}`}
                  className="p-4 flex items-center justify-between border-l-4 border-l-yellow-500 bg-yellow-50/50 dark:bg-yellow-950/20"
                >
                  <div className="flex items-center gap-3">
                    <AlertTriangle className="text-yellow-600 shrink-0" size={20} />
                    <div>
                      <div className="font-semibold">{a.name}</div>
                      <div className="text-xs text-yellow-700 font-medium">Non assegnata</div>
                    </div>
                  </div>
                  <AssetServiceDialog
                    assetId={a.id}
                    assetName={a.name}
                    area="pulizia"
                    onDone={() => { load(); refresh(); }}
                  />
                </Card>
              ))}

              {outOfServiceAssets.map((a) => (
                <Card
                  key={`oos-${a.id}`}
                  className="p-4 flex items-center justify-between border-l-4 border-l-muted-foreground/50 bg-muted/40"
                >
                  <div className="flex items-center gap-3">
                    <PowerOff className="text-muted-foreground shrink-0" size={20} />
                    <div>
                      <div className="font-semibold text-muted-foreground line-through">{a.name}</div>
                      <div className="text-xs text-muted-foreground">
                        Fuori servizio
                        {(a as any).out_of_service_reason ? ` • ${(a as any).out_of_service_reason}` : ""}
                      </div>
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => { if (await reactivateAsset(a.id)) { refresh(); load(); } }}
                  >
                    Rimetti in servizio
                  </Button>
                </Card>
              ))}

              {rows.length === 0 && notDone.length === 0 && unassigned.length === 0 && !closure && (
                <p className="text-center text-muted-foreground py-8">Nessun asset configurato.</p>
              )}
            </>
          );
        })()}
      </div>
    </>
  );
}