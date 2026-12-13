// Webhook pour n8n : factures à payer dans les prochains jours, groupées par appartement.
// Déploiement : supabase functions deploy echeances --no-verify-jwt
// Secret requis : supabase secrets set ECHEANCES_SECRET=<longue chaîne aléatoire>
// Appel : GET https://<projet>.supabase.co/functions/v1/echeances?jours=2&retard=0
//         avec l'en-tête  x-webhook-secret: <ECHEANCES_SECRET>
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8" } });

// Comparaison à temps constant, pour ne rien laisser deviner du secret.
function memeSecret(a: string, b: string) {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

const vrai = (v: unknown) => v === true || v === 1 || (typeof v === "string" && ["1", "true", "oui"].includes(v.toLowerCase()));

Deno.serve(async (req) => {
  if (req.method !== "GET" && req.method !== "POST") return json({ error: "méthode non permise" }, 405);

  const attendu = Deno.env.get("ECHEANCES_SECRET");
  if (!attendu) return json({ error: "ECHEANCES_SECRET non configuré" }, 500);
  if (!memeSecret(req.headers.get("x-webhook-secret") ?? "", attendu)) return json({ error: "non autorisé" }, 401);

  // Paramètres : dans l'URL (?jours=2&retard=1) ou dans le corps JSON d'un POST.
  const url = new URL(req.url);
  let corps: Record<string, unknown> = {};
  if (req.method === "POST") corps = await req.json().catch(() => ({}));
  const joursBrut = url.searchParams.get("jours") ?? corps.jours ?? 2;
  const jours = Number(joursBrut);
  if (!Number.isInteger(jours) || jours < 0 || jours > 60) return json({ error: "jours doit être un entier entre 0 et 60" }, 400);
  const retard = vrai(url.searchParams.get("retard") ?? corps.retard ?? false);

  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
  const { data, error } = await sb.rpc("factures_echeances_proches", { p_jours: jours, p_retard: retard });
  if (error) return json({ error: error.message }, 500);
  return json(data);
});
