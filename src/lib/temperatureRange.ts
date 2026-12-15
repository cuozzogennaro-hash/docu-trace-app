// Testo dell'intervallo atteso di un'attrezzatura, a partire dalle stesse soglie
// (assets.target_temp_min / target_temp_max) usate per decidere il "Fuori range".
type Limit = number | string | null | undefined;

function toNumber(v: Limit): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function formatExpectedRange(min: Limit, max: Limit): string | null {
  const lo = toNumber(min);
  const hi = toNumber(max);
  if (lo === null && hi === null) return null;
  if (lo === null) return `Max ${hi} °C`;
  if (hi === null) return `Min ${lo} °C`;
  // Con valori negativi il trattino si confonde con il segno meno.
  if (lo < 0 || hi < 0) return `Atteso: da ${lo} a ${hi} °C`;
  return `Atteso: ${lo}–${hi} °C`;
}
