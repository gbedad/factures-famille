// Importe les données de l'ancien outil dans Supabase.
// Usage : SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/importer.mjs <dossier-export>
// Le dossier contient donnees.json et un sous-dossier fichiers/.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";

const dir = process.argv[2];
if (!dir || !process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
  console.error("Usage : SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/importer.mjs <dossier-export>");
  process.exit(1);
}
const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const data = JSON.parse(await readFile(path.join(dir, "donnees.json"), "utf8"));
const must = ({ data, error }) => { if (error) throw error; return data; };

const appIds = {};
for (const [i, a] of data.appartements.entries()) {
  const found = must(await sb.from("appartements").select("id").eq("nom", a.nom).maybeSingle());
  appIds[a.cle] = found?.id ?? must(await sb.from("appartements").insert({ nom: a.nom, ordre: i }).select("id").single()).id;
}

const compteIds = {};
for (const c of data.comptes) {
  const appartement_id = appIds[c.appartement];
  const found = must(await sb.from("comptes").select("id").eq("appartement_id", appartement_id).eq("nom", c.nom).maybeSingle());
  const row = { appartement_id, nom: c.nom, fournisseur: c.fournisseur ?? null, num_client: c.num_client ?? null, rythme: c.rythme,
    paiement: c.paiement, canal: c.canal ?? null, montant_habituel: c.montant_habituel ?? null, note: c.note ?? null };
  compteIds[c.cle] = found?.id ?? must(await sb.from("comptes").insert(row).select("id").single()).id;
}

let n = 0;
for (const f of data.factures) {
  const compte_id = compteIds[f.compte];
  let q = sb.from("factures").select("id").eq("compte_id", compte_id).eq("montant", f.montant);
  q = f.echeance ? q.eq("echeance", f.echeance) : q.eq("paye_le", f.paye_le);
  if (must(await q.maybeSingle())) continue;
  const row = { compte_id, montant: f.montant, echeance: f.echeance ?? null, periode: f.periode ?? null, note: f.note ?? null,
    statut: f.statut, paye_le: f.paye_le ?? null, copie_ordi: f.copie_ordi ?? null, source: "import", cree_par: null };
  if (f.fichier) {
    const appart = Object.entries(appIds).find(([k]) => k === data.comptes.find((c) => c.cle === f.compte).appartement)[1];
    const p = `${appart}/${compte_id}/import-${f.fichier_nom.replace(/[^\w.\-]+/g, "_")}`;
    const bytes = await readFile(path.join(dir, "fichiers", f.fichier));
    const up = await sb.storage.from("factures").upload(p, bytes, { contentType: "application/pdf", upsert: true });
    if (up.error) throw up.error;
    Object.assign(row, { fichier_path: p, fichier_nom: f.fichier_nom, fichier_type: "application/pdf" });
  }
  must(await sb.from("factures").insert(row));
  n++;
}
console.log(`Import terminé : ${Object.keys(appIds).length} appartement(s), ${Object.keys(compteIds).length} comptes, ${n} nouvelle(s) facture(s).`);
