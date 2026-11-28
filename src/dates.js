export const RYTHMES = { Mensuel: 1, Bimestriel: 2, Trimestriel: 3, Semestriel: 6, Annuel: 12 };
export const PAIEMENTS = ["Paiement manuel", "Prélèvement auto", "Carte (auto)"];
export const CANAUX = ["SMS", "Mail", "Appli", "Papier"];

export function iso(d) {
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}
export const todayISO = () => iso(new Date());
export function parse(s) {
  if (!s) return null;
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}
export function addMonths(s, n) {
  const d = parse(s);
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + n);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, last));
  return iso(d);
}
export const daysUntil = (s) => Math.round((parse(s) - parse(todayISO())) / 86400000);
export function fmt(s) {
  if (!s) return "—";
  return parse(s).toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" });
}
export function money(n) {
  if (n == null || n === "" || isNaN(n)) return "—";
  return Number(n).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " ₪";
}
