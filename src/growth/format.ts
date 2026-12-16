/** Spanish display helpers for the growth page. Spanish locales do not group four-digit numbers, so this does it by hand. */

/** 8900 -> "8.900", -20 -> "-20". Whole numbers only. */
export function formatInt(n: number): string {
  const s = String(Math.abs(Math.round(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return n < 0 ? `-${s}` : s;
}

/** +30, -20 or 0, with the thousands separator. */
export function formatSigned(n: number): string {
  return n > 0 ? `+${formatInt(n)}` : formatInt(n);
}

/** 10.6 -> "10,6": one decimal with a comma, and no ",0". */
export function formatDecimal(n: number): string {
  const r = Math.round(n * 10) / 10;
  return (Number.isInteger(r) ? formatInt(r) : `${r < 0 ? "-" : ""}${formatInt(Math.trunc(Math.abs(r)))},${Math.round((Math.abs(r) % 1) * 10)}`);
}

const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const MONTHS_LONG = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** "2026-11-20" -> "20 nov". */
export function shortDay(day: string): string {
  return `${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1] ?? ""}`;
}

/** "2026-12-31" -> "31 de diciembre de 2026". */
export function longDay(day: string): string {
  return `${Number(day.slice(8, 10))} de ${MONTHS_LONG[Number(day.slice(5, 7)) - 1] ?? ""} de ${day.slice(0, 4)}`;
}
