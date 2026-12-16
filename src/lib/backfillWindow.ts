// Recupero registrazioni mancanti (temperature e sanificazioni).
// I registri salvano solo la data dell'evento (event_date), quindi la finestra
// "72 ore" è a granularità di data: le 3 date precedenti a oggi (Europe/Rome).
// Il controllo vero è nel database: questo modulo guida solo l'interfaccia.

export const BACKFILL_DAYS = 3;

/** Data odierna (YYYY-MM-DD) nel fuso Europe/Rome. */
export function romeToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Rome",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** Somma giorni a una data YYYY-MM-DD senza passare da fusi orari locali. */
export function addDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export type EntryMode = "today" | "backfill" | "readonly";
export type ReadonlyReason = "future" | "out_of_window" | "not_owner" | "invalid";

export function getEntryState(
  eventDate: string,
  opts: { isOwner: boolean; now?: Date },
): { mode: EntryMode; reason?: ReadonlyReason } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(eventDate ?? "")) return { mode: "readonly", reason: "invalid" };
  const today = romeToday(opts.now);
  if (eventDate === today) return { mode: "today" };
  if (eventDate > today) return { mode: "readonly", reason: "future" };
  if (eventDate < addDays(today, -BACKFILL_DAYS)) return { mode: "readonly", reason: "out_of_window" };
  if (!opts.isOwner) return { mode: "readonly", reason: "not_owner" };
  return { mode: "backfill" };
}

export function formatItDate(isoDate: string): string {
  const [y, m, d] = (isoDate ?? "").split("-");
  return y && m && d ? `${d}/${m}/${y}` : isoDate;
}

export function entryNotice(eventDate: string, state: { mode: EntryMode; reason?: ReadonlyReason }): string | null {
  if (state.mode === "today") return null;
  if (state.mode === "backfill")
    return `Stai inserendo una registrazione mancante per il ${formatItDate(eventDate)}.`;
  switch (state.reason) {
    case "future":
      return "Data futura: sola lettura.";
    case "not_owner":
      return `Sola lettura: solo il titolare può recuperare registrazioni mancanti degli ultimi ${BACKFILL_DAYS} giorni.`;
    case "out_of_window":
      return `Sola lettura: si possono recuperare solo gli ultimi ${BACKFILL_DAYS} giorni.`;
    default:
      return "Data non valida: sola lettura.";
  }
}
