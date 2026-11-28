// Lit une facture (texte de SMS/mail, PDF ou capture) et renvoie compte, montant, échéance.
// Déploiement : supabase functions deploy lire-facture
// Secret requis : supabase secrets set ANTHROPIC_API_KEY=...
import Anthropic from "npm:@anthropic-ai/sdk@1.8.0";
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const schema = {
  type: "object",
  additionalProperties: false,
  required: ["compte_id", "montant", "echeance", "periode", "note"],
  properties: {
    compte_id: { type: ["string", "null"], description: "id du compte connu qui correspond, sinon null" },
    montant: { type: ["number", "null"], description: "montant à payer en shekels" },
    echeance: { type: ["string", "null"], description: "date limite de paiement, format YYYY-MM-DD" },
    periode: { type: ["string", "null"], description: "période facturée, courte, en français" },
    note: { type: ["string", "null"], description: "numéro de facture ou info utile courte" },
  },
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  // Réservé aux membres de la famille connectés.
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
  });
  const { data: membre } = await sb.rpc("est_membre");
  if (!membre) return json({ error: "non autorisé" }, 403);

  const { texte, fichier, comptes, aujourdhui } = await req.json();
  const content: Anthropic.ContentBlockParam[] = [];
  if (fichier?.data && fichier.type === "application/pdf") {
    content.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: fichier.data } });
  } else if (fichier?.data && /^image\/(png|jpeg|gif|webp)$/.test(fichier.type)) {
    content.push({ type: "image", source: { type: "base64", media_type: fichier.type, data: fichier.data } });
  }
  content.push({
    type: "text",
    text:
      "Tu lis une facture ou un rappel de paiement israélien (arnona, eau, électricité, internet, téléphone, va'ad bayit…), en hébreu, français ou anglais. " +
      "Les dates israéliennes sont au format jour/mois/année. Aujourd'hui : " + aujourdhui + ".\n" +
      "Comptes connus : " + JSON.stringify(comptes ?? []) + "\n" +
      (texte ? "Texte du message :\n" + texte : "La facture est jointe."),
  });

  try {
    const client = new Anthropic({ apiKey: Deno.env.get("ANTHROPIC_API_KEY") });
    const response = await client.messages.create({
      model: "claude-opus-5-5",
      max_tokens: 2000,
      output_config: { effort: "low", format: { type: "json_schema", schema } },
      messages: [{ role: "user", content }],
    });
    if (response.stop_reason === "refusal") return json({ error: "refus" }, 422);
    const text = response.content.find((b) => b.type === "text");
    return json(text && text.type === "text" ? JSON.parse(text.text) : {});
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return json({ error: "trop de demandes" }, 429);
    if (e instanceof Anthropic.APIError) return json({ error: "erreur API " + e.status }, 502);
    return json({ error: String(e) }, 500);
  }
});
