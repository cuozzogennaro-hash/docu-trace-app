// Lettura completa di un registro a blocchi: il server restituisce al massimo
// 1000 righe per risposta e taglia il resto senza errore, quindi un registro
// va sempre letto pagina per pagina fino in fondo.

export const PAGE_SIZE = 1000;
/** Tetto di sicurezza contro cicli infiniti: oltre questo numero la lettura fallisce, non viene troncata. */
export const MAX_ROWS = 500_000;

export type PageResult<T> = { data: T[] | null; error: { message?: string } | null };
export type PageQuery<T> = { range(from: number, to: number): PromiseLike<PageResult<T>> };

export type FetchAllOptions = { pageSize?: number; maxRows?: number };

/** Errore di lettura di un registro: il messaggio nomina il registro, per mostrarlo all'utente. */
export function readError(label: string, detail?: string): Error {
  return new Error(`Report non generato: lettura non riuscita di «${label}»${detail ? ` (${detail})` : ""}. Riprova.`);
}

/**
 * Scarica tutte le righe di una query a blocchi con .range(from, to).
 * - makeQuery ricostruisce la query da zero a ogni pagina (filtri e ordinamento
 *   compresi; l'ordinamento deve finire con una chiave univoca, es. id).
 * - Si avanza del numero di righe realmente ricevute e ci si ferma solo su una
 *   pagina vuota: così anche un tetto del server più basso del blocco richiesto
 *   non fa perdere righe.
 * - Qualsiasi errore, o il superamento del tetto di sicurezza, interrompe tutto:
 *   non vengono mai restituiti dati parziali.
 */
export async function fetchAllPages<T = any>(
  label: string,
  makeQuery: () => PageQuery<T>,
  opts: FetchAllOptions = {},
): Promise<T[]> {
  const pageSize = opts.pageSize ?? PAGE_SIZE;
  const maxRows = opts.maxRows ?? MAX_ROWS;
  const rows: T[] = [];
  for (;;) {
    const from = rows.length;
    let res: PageResult<T>;
    try {
      res = await makeQuery().range(from, from + pageSize - 1);
    } catch (e: any) {
      throw readError(label, e?.message);
    }
    if (res.error) throw readError(label, res.error.message);
    if (!Array.isArray(res.data)) throw readError(label, "risposta non valida");
    if (res.data.length === 0) return rows;
    for (const r of res.data) rows.push(r);
    if (rows.length > maxRows) throw readError(label, `più di ${maxRows} righe`);
  }
}
