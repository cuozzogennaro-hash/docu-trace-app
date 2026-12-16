// Promemoria e giorni di chiusura: logica pura, senza accesso ai dati.
// Il giorno chiuso lo decide il database (public.is_closed_day, stessa regola di
// src/lib/closures.ts): qui si stabilisce solo la data di oggi (Europe/Rome) e si
// scartano i promemoria delle aziende chiuse AL MOMENTO DELL'INVIO.
// Non c'è coda: ogni esecuzione ricontrolla, quindi una chiusura aggiunta dopo
// vale subito e un promemoria scartato non viene recuperato né duplicato.

/** Data odierna (YYYY-MM-DD) nel fuso Europe/Rome, come src/lib/backfillWindow.ts. */
export function romeToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Rome",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export type ClosureSplit<T> = {
  /** Azienda aperta: il promemoria prosegue come sempre. */
  open: T[];
  /** Azienda chiusa oggi: nessun promemoria, nessuna traccia da recuperare. */
  suppressed: T[];
  /** Controllo non riuscito: per prudenza si salta questa esecuzione e si riprova alla prossima. */
  unknown: T[];
};

/**
 * Divide i promemoria per azienda aperta/chiusa nella data indicata.
 * isClosed viene chiamata una sola volta per azienda; se fallisce, i promemoria
 * di quell'azienda finiscono in "unknown" (non inviati in questa esecuzione).
 */
export async function splitByClosure<T extends { user_id: string }>(
  tasks: T[],
  date: string,
  isClosed: (userId: string, date: string) => Promise<boolean>,
): Promise<ClosureSplit<T>> {
  const state = new Map<string, "open" | "closed" | "unknown">();
  for (const userId of new Set(tasks.map((t) => t.user_id))) {
    try {
      state.set(userId, (await isClosed(userId, date)) === true ? "closed" : "open");
    } catch (err) {
      console.error("Closure check failed, reminders skipped for this run:", userId, (err as Error)?.message ?? err);
      state.set(userId, "unknown");
    }
  }
  const out: ClosureSplit<T> = { open: [], suppressed: [], unknown: [] };
  for (const t of tasks) {
    const s = state.get(t.user_id);
    (s === "closed" ? out.suppressed : s === "unknown" ? out.unknown : out.open).push(t);
  }
  return out;
}
