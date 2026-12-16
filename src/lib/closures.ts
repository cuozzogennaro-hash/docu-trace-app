// Giorni di chiusura e ferie: logica pura, senza accesso ai dati.
// Le date sono solo giorni (YYYY-MM-DD) nel fuso Europe/Rome, come event_date.
// Il controllo vero è nel database (trigger enforce_closure_weekly_rule ed
// enforce_closure_period): questo modulo guida l'interfaccia e i conteggi.
// Un giorno chiuso non crea mai registrazioni: serve solo a non considerarle mancanti.

import { addDays, formatItDate } from "@/lib/backfillWindow";

/** Versione della chiusura settimanale: vale da valid_from in avanti (giorni ISO 1=lun … 7=dom). */
export type WeeklyRule = { weekdays: number[]; valid_from: string };
export type ClosurePeriod = { id: string; start_date: string; end_date: string; label: string | null };
export type ClosureData = { weeklyRules: WeeklyRule[]; periods: ClosurePeriod[] };

export const EMPTY_CLOSURES: ClosureData = { weeklyRules: [], periods: [] };
export const LABEL_MAX = 60;

export const WEEKDAYS = [
  { iso: 1, short: "Lun", label: "Lunedì" },
  { iso: 2, short: "Mar", label: "Martedì" },
  { iso: 3, short: "Mer", label: "Mercoledì" },
  { iso: 4, short: "Gio", label: "Giovedì" },
  { iso: 5, short: "Ven", label: "Venerdì" },
  { iso: 6, short: "Sab", label: "Sabato" },
  { iso: 7, short: "Dom", label: "Domenica" },
];

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Giorno della settimana ISO (1 = lunedì … 7 = domenica) senza passare da fusi locali. */
export function isoWeekday(isoDate: string): number {
  const [y, m, d] = isoDate.split("-").map(Number);
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return wd === 0 ? 7 : wd;
}

/** Versione settimanale in vigore in una data: quella con valid_from più recente e non successiva. */
export function weeklyRuleFor(isoDate: string, rules: WeeklyRule[]): WeeklyRule | null {
  let best: WeeklyRule | null = null;
  for (const r of rules ?? []) {
    if (r.valid_from <= isoDate && (!best || r.valid_from > best.valid_from)) best = r;
  }
  return best;
}

export type Closure = { kind: "period" | "weekly"; label: string };

/** Dice se un giorno è chiuso e perché; un periodo prevale sulla chiusura settimanale. */
export function getClosure(isoDate: string, data: ClosureData | null | undefined): Closure | null {
  if (!data || !ISO_DATE.test(isoDate ?? "")) return null;
  const period = (data.periods ?? []).find((p) => p.start_date <= isoDate && isoDate <= p.end_date);
  if (period) return { kind: "period", label: period.label?.trim() || "Chiusura" };
  const rule = weeklyRuleFor(isoDate, data.weeklyRules);
  if (rule && rule.weekdays.includes(isoWeekday(isoDate))) return { kind: "weekly", label: "Chiusura settimanale" };
  return null;
}

export function closedBannerText(c: Closure): string {
  return `Attività chiusa — ${c.label}`;
}

export function closedPdfNote(c: Closure): string {
  return `Attività chiusa — nessuna registrazione dovuta (${c.label})`;
}

/**
 * Giorni chiusi di un intervallo [start, endExclusive) senza alcuna registrazione,
 * fino a oggi compreso: servono al PDF per non farli sembrare buchi nel registro.
 */
export function closedDaysWithoutRecords(
  start: string,
  endExclusive: string,
  recordedDates: Iterable<string>,
  data: ClosureData | null | undefined,
  today: string,
): { date: string; closure: Closure }[] {
  const recorded = new Set(recordedDates);
  const out: { date: string; closure: Closure }[] = [];
  if (!data || !ISO_DATE.test(start) || !ISO_DATE.test(endExclusive)) return out;
  for (let d = start, i = 0; d < endExclusive && d <= today && i < 800; d = addDays(d, 1), i++) {
    if (recorded.has(d)) continue;
    const closure = getClosure(d, data);
    if (closure) out.push({ date: d, closure });
  }
  return out;
}

export type PeriodPhase = "future" | "ongoing" | "past";

/** future = non ancora iniziato (modificabile); ongoing = iniziato, non concluso; past = concluso. */
export function periodPhase(p: { start_date: string; end_date: string }, today: string): PeriodPhase {
  if (p.start_date > today) return "future";
  if (p.end_date < today) return "past";
  return "ongoing";
}

export type PeriodInput = { start_date: string; end_date: string; label?: string | null };

/**
 * Controlla un periodo nuovo (senza original) o la modifica di uno esistente.
 * Restituisce il messaggio di errore oppure null se va bene.
 * Sovrapposizioni: impedite (non unite). Periodi consecutivi sono ammessi.
 */
export function validatePeriod(
  input: PeriodInput,
  existing: ClosurePeriod[],
  today: string,
  original?: ClosurePeriod,
): string | null {
  if (!ISO_DATE.test(input.start_date ?? "") || !ISO_DATE.test(input.end_date ?? ""))
    return "Indica data di inizio e data di fine.";
  if (input.end_date < input.start_date) return "La data di fine non può precedere la data di inizio.";
  const label = (input.label ?? "").trim();
  if (label.length > LABEL_MAX) return `L'etichetta può avere al massimo ${LABEL_MAX} caratteri.`;

  const phase = original ? periodPhase(original, today) : "future";
  if (phase === "past") return "Periodo concluso: non è più modificabile.";
  if (phase === "ongoing") {
    if (
      input.start_date !== original!.start_date ||
      label !== (original!.label ?? "").trim() ||
      input.end_date < original!.end_date
    )
      return "Periodo già iniziato: si può solo posticipare la data di fine.";
  } else if (input.start_date < today) {
    return "Un periodo di chiusura non può iniziare nel passato.";
  }

  const clash = (existing ?? []).find(
    (p) => p.id !== original?.id && p.start_date <= input.end_date && p.end_date >= input.start_date,
  );
  if (clash)
    return `Il periodo si sovrappone a quello dal ${formatItDate(clash.start_date)} al ${formatItDate(clash.end_date)}.`;
  return null;
}

export function sameWeekdays(a: number[], b: number[]): boolean {
  const x = [...new Set(a)].sort();
  const y = [...new Set(b)].sort();
  return x.length === y.length && x.every((v, i) => v === y[i]);
}

export function formatPeriod(p: { start_date: string; end_date: string }): string {
  return p.start_date === p.end_date
    ? formatItDate(p.start_date)
    : `${formatItDate(p.start_date)} – ${formatItDate(p.end_date)}`;
}
