import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import PageHeader from "@/components/PageHeader";
import AssetManager, { useAssets } from "@/components/AssetManager";
import OperatorPinDialog from "@/components/OperatorPinDialog";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { formatExpectedRange } from "@/lib/temperatureRange";
import { Thermometer, ShieldCheck, AlertTriangle, XCircle, Wrench, PowerOff } from "lucide-react";
import AssetServiceDialog, { reactivateAsset } from "@/components/AssetServiceDialog";
import { useAuth } from "@/hooks/useAuth";
import { useOperatorSession } from "@/hooks/useOperatorSession";
import { romeToday, getEntryState, entryNotice } from "@/lib/backfillWindow";
import { useClosures } from "@/hooks/useClosures";
import { getClosure } from "@/lib/closures";
import ClosedDayBanner from "@/components/ClosedDayBanner";
import { parseTemperatureEntries, OWNER_OPERATOR_NAME } from "@/lib/bulkEntry";

function periodBounds(eventDate: string) {
  const ed = new Date(eventDate + "T00:00:00");
  const monthStart = new Date(ed.getFullYear(), ed.getMonth(), 1);
  const day = ed.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  const weekStart = new Date(ed);
  weekStart.setDate(ed.getDate() + diff);
  const fmt = (d: Date) => d.toISOString().slice(0, 10);
  return { monthStart: fmt(monthStart), weekStart: fmt(weekStart), today: eventDate };
}

export default function Temperatures() {
  const { assets, refresh } = useAssets();
  // Solo attrezzature che richiedono rilevazione temperatura
  // (hanno almeno una soglia min/max impostata)
  const tempAssetsAll = assets.filter(
    (a: any) => a.target_temp_min != null || a.target_temp_max != null,
  );
  const tempAssets = tempAssetsAll.filter((a: any) => !a.out_of_service);
  const outOfServiceAssets = tempAssetsAll.filter((a: any) => a.out_of_service);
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
  // Valori digitati, per attrezzatura: si compila tutta la pagina e si conferma una volta
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const filledCount = parseTemperatureEntries(values).entries.length;
  const [rows, setRows] = useState<any[]>([]);
  const [periodRows, setPeriodRows] = useState<any[]>([]);
  const [assignments, setAssignments] = useState<any[]>([]);
  const [pinOpen, setPinOpen] = useState(false);

  async function load() {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    const { monthStart } = periodBounds(eventDate);
    const { data } = await supabase
      .from("temperatures")
      .select("*, assets(name, target_temp_min, target_temp_max)")
      .eq("event_date", eventDate)
      .order("event_date", { ascending: false })
      .limit(30);
    setRows(data ?? []);
    const { data: period } = await supabase
      .from("temperatures")
      .select("id, asset_id, event_date, operator, temperature, assets(name, target_temp_min, target_temp_max)")
      .gte("event_date", monthStart)
      .lte("event_date", eventDate)
      .order("event_date", { ascending: false });
    setPeriodRows(period ?? []);
    const { data: tasks } = await supabase
      .from("task_assignments")
      .select("asset_id, operator_id, frequency")
      .eq("user_id", user.id)
      .eq("task_type", "temperature");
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

  // Refresh quando la pagina torna in primo piano (es. dopo aver assegnato un task)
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
    const { entries, invalid } = parseTemperatureEntries(values);
    if (invalid.length) return toast.error("Controlla i valori inseriti: una temperatura non è valida");
    if (!entries.length) return toast.error("Inserisci almeno una temperatura");
    // Il titolare registra direttamente, senza identificarsi
    if (isOwner) return saveAll({ id: null, name: OWNER_OPERATOR_NAME });
    setPinOpen(true);
  }

  async function saveAll(op: { id: string | null; name: string }) {
    const { entries } = parseTemperatureEntries(values);
    if (!entries.length || busy) return;
    setBusy(true);
    const { data: { user } } = await supabase.auth.getUser();
    const { error } = await supabase.from("temperatures").insert(
      entries.map((e) => ({
        user_id: user!.id,
        asset_id: e.assetId,
        event_date: eventDate,
        temperature: e.temperature,
        operator: op.name,
        operator_id: op.id,
      })),
    );
    setBusy(false);
    if (error) return toast.error(error.message);
    toast.success(
      entries.length === 1 ? "1 rilevazione registrata" : `${entries.length} rilevazioni registrate`,
    );
    setValues({});
    load();
  }

  return (
    <>
      <PageHeader
        title="Rilevazione Temperature"
        subtitle="Monitora la catena del freddo e le attrezzature"
        action={<AssetManager onChange={refresh} />}
      />
      <Card className="p-5 shadow-soft mb-6">
        <div className="space-y-2 max-w-xs">
          <Label htmlFor="temp-date">Data</Label>
          <Input id="temp-date" type="date" value={eventDate} onChange={(e) => setEventDate(e.target.value)} />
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
        {tempAssets.length > 0 && (
          <div className="mt-4 divide-y divide-border rounded-lg border border-border">
            {tempAssets.map((a: any) => {
              const done = rows.find((r) => r.asset_id === a.id);
              const range = formatExpectedRange(a.target_temp_min, a.target_temp_max);
              return (
                <div key={a.id} className="flex items-center justify-between gap-3 p-3">
                  <div className="min-w-0">
                    <div className="font-medium break-words">{a.name}</div>
                    <div className="text-xs text-muted-foreground">
                      {[range, done ? `Già registrata: ${done.temperature}°C` : null].filter(Boolean).join(" • ")}
                    </div>
                  </div>
                  <Input
                    aria-label={`Temperatura ${a.name}`}
                    type="number"
                    step="0.1"
                    inputMode="decimal"
                    placeholder="°C"
                    className="w-24 shrink-0 text-right"
                    disabled={entry.mode === "readonly"}
                    value={values[a.id] ?? ""}
                    onChange={(e) => setValues((v) => ({ ...v, [a.id]: e.target.value }))}
                  />
                </div>
              );
            })}
          </div>
        )}
        <Button onClick={handleSave} disabled={busy || entry.mode === "readonly" || filledCount === 0} className="mt-5 w-full lg:w-auto bg-gradient-primary gap-2">
          <ShieldCheck size={16} /> {filledCount > 0 ? `Registra tutte (${filledCount})` : "Registra tutte"}
        </Button>
      </Card>

      <OperatorPinDialog
        open={pinOpen}
        onOpenChange={setPinOpen}
        onConfirm={saveAll}
        title="Chi sta registrando queste temperature?"
      />

      <div className="space-y-2">
        {rows.map((r) => {
          const min = r.assets?.target_temp_min;
          const max = r.assets?.target_temp_max;
          const outOfRange =
            (min != null && r.temperature < min) || (max != null && r.temperature > max);
          return (
            <Card
              key={r.id}
              className={`p-4 flex items-center justify-between border-l-4 ${
                outOfRange ? "border-l-destructive" : "border-l-green-500"
              }`}
            >
              <div>
                <div className="font-semibold">{r.assets?.name}</div>
                <div className="text-xs text-muted-foreground">
                  {r.event_date} • {r.operator || "—"} •{" "}
                  <span className={outOfRange ? "text-destructive font-medium" : "text-green-700 font-medium"}>
                    {outOfRange ? "Fuori range" : "Rilevata"}
                  </span>
                </div>
                {outOfRange && formatExpectedRange(min, max) && (
                  <div className="text-xs text-destructive">{formatExpectedRange(min, max)}</div>
                )}
              </div>
              <div
                className={`font-display text-xl font-bold ${
                  outOfRange ? "text-destructive" : "text-success"
                }`}
              >
                {r.temperature}°C
              </div>
            </Card>
          );
        })}

        {(() => {
          const { monthStart, weekStart } = periodBounds(eventDate);
          const assignmentDone = new Map<string, any>();
          for (const a of assignments) {
            const start = a.frequency === "monthly" ? monthStart : a.frequency === "weekly" ? weekStart : eventDate;
            const rec = periodRows.find(
              (r) => r.asset_id === a.asset_id && r.event_date >= start && r.event_date <= eventDate,
            );
            if (rec) assignmentDone.set(a.asset_id, rec);
          }
          const todayIds = new Set(rows.map((r) => r.asset_id));
          const extraDone = Array.from(assignmentDone.entries())
            .filter(([assetId, rec]) => !todayIds.has(assetId) && rec.event_date !== eventDate)
            .map(([, rec]) => rec);
          const assignedAssetIds = new Set(assignments.map((a) => a.asset_id));
          const notDone = tempAssets.filter(
            (a) => assignedAssetIds.has(a.id) && !todayIds.has(a.id) && !assignmentDone.has(a.id),
          );
          const unassigned = tempAssets.filter(
            (a) => !assignedAssetIds.has(a.id) && !todayIds.has(a.id),
          );

          return (
            <>
              {extraDone.map((r) => {
                const min = r.assets?.target_temp_min;
                const max = r.assets?.target_temp_max;
                const outOfRange =
                  (min != null && r.temperature < min) || (max != null && r.temperature > max);
                return (
                  <Card
                    key={`ex-${r.id}`}
                    className={`p-4 flex items-center justify-between border-l-4 ${
                      outOfRange ? "border-l-destructive" : "border-l-green-500"
                    }`}
                  >
                    <div>
                      <div className="font-semibold">{r.assets?.name}</div>
                      <div className="text-xs text-muted-foreground">
                        {r.event_date} • {r.operator || "—"} •{" "}
                        <span className={outOfRange ? "text-destructive font-medium" : "text-green-700 font-medium"}>
                          {outOfRange ? "Fuori range" : "Rilevata nel periodo"}
                        </span>
                      </div>
                      {outOfRange && formatExpectedRange(min, max) && (
                        <div className="text-xs text-destructive">{formatExpectedRange(min, max)}</div>
                      )}
                    </div>
                    <div
                      className={`font-display text-xl font-bold ${
                        outOfRange ? "text-destructive" : "text-success"
                      }`}
                    >
                      {r.temperature}°C
                    </div>
                  </Card>
                );
              })}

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
                          <span className="text-red-700 font-medium">Non rilevata</span>
                        </div>
                      </div>
                    </div>
                    <AssetServiceDialog
                      assetId={a.id}
                      assetName={a.name}
                      area="temperatura"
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
                    area="temperatura"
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
                        {a.out_of_service_reason ? ` • ${a.out_of_service_reason}` : ""}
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