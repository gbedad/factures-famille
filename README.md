# Factures en famille

Application web pour suivre les factures (arnona, eau, électricité, internet, va'ad…) de plusieurs appartements, partagée entre les membres de la famille. Elle s'installe sur le téléphone comme une appli (PWA).

- **Interface** : React + Vite, hébergée sur Vercel.
- **Données, connexion par email, fichiers** : Supabase (Postgres, Auth, Storage).
- **Lecture automatique des factures** (facultatif) : fonction Supabase `lire-facture` qui appelle l'API Claude.

## Mise en place

1. **Supabase** : créer un projet, puis dans *SQL Editor* exécuter `supabase/schema.sql`.
2. Toujours dans *SQL Editor*, se déclarer administrateur :
   ```sql
   insert into public.membres_autorises (email, nom, role) values ('votre@email', 'Prénom', 'admin');
   ```
3. *Authentication > URL Configuration* : mettre l'adresse Vercel de l'appli dans **Site URL** et dans **Redirect URLs**.
4. **Vercel** : importer ce dépôt, puis ajouter les variables `VITE_SUPABASE_URL` et `VITE_SUPABASE_ANON_KEY` (Supabase > *Project Settings > API*). Déployer.
5. Ouvrir l'appli, se connecter avec son email, puis dans l'onglet **Famille** ajouter le 2ᵉ appartement et les autres membres.

### Lecture automatique (facultatif)

```bash
supabase functions deploy lire-facture
supabase secrets set ANTHROPIC_API_KEY=...
```
Puis mettre `VITE_LECTURE_AUTO=1` dans Vercel et redéployer.

### Webhook des échéances pour n8n (facultatif)

La fonction `echeances` renvoie, groupées par appartement, les factures **à payer** dont la date limite tombe entre aujourd'hui et aujourd'hui + 2 jours (heure d'Israël).

1. Si la base existe déjà, exécuter `supabase/webhook-echeances.sql` dans *SQL Editor* (il est aussi inclus à la fin de `schema.sql`).
2. Déployer la fonction avec un secret (générer une longue chaîne, par ex. `openssl rand -hex 32`) :
   ```bash
   supabase functions deploy echeances --no-verify-jwt
   supabase secrets set ECHEANCES_SECRET=<la-chaîne>
   ```
   `--no-verify-jwt` laisse n8n appeler sans compte Supabase ; c'est le secret qui protège l'accès.

**Appel**

```
GET https://<projet>.supabase.co/functions/v1/echeances
x-webhook-secret: <ECHEANCES_SECRET>
```

Paramètres facultatifs (dans l'URL, ou en JSON avec un POST) :
- `jours` : fenêtre en jours, de 0 à 60 (défaut `2`).
- `retard=1` : ajoute les factures déjà en retard et toujours à payer.

**Réponse**

```json
{
  "aujourdhui": "2026-12-13",
  "jusqu_au": "2026-12-15",
  "avec_retard": false,
  "nombre": 2,
  "total": 973.79,
  "appartements": [
    {
      "id": "…", "nom": "Jérusalem", "adresse": null, "nombre": 2, "total": 973.79,
      "factures": [
        { "id": "…", "compte": "Arnona", "fournisseur": "Iriya", "num_client": null,
          "paiement": "Paiement manuel", "montant": 500.00, "echeance": "2026-12-13",
          "jours_restants": 0, "periode": null, "note": null, "a_un_fichier": false }
      ]
    }
  ]
}
```

Seuls les appartements qui ont au moins une facture dans la fenêtre apparaissent. Erreurs : `401` si le secret manque ou est faux, `400` si `jours` est invalide.

**Dans n8n**

1. Nœud **Schedule Trigger** : tous les jours, par ex. à 8 h (vérifier le fuseau `Asia/Jerusalem` dans les réglages du workflow).
2. Nœud **HTTP Request** : méthode `GET`, URL ci-dessus, *Authentication* → *Generic Credential Type* → *Header Auth*, avec Name `x-webhook-secret` et Value = le secret.
3. Nœud **If** : `{{ $json.nombre }}` est supérieur à `0`.
4. Nœud **Split Out** sur le champ `appartements` pour avoir un élément par appartement, puis le nœud d'envoi (mail, Telegram, WhatsApp…) avec par ex. :
   `{{ $json.nom }} : {{ $json.nombre }} facture(s), {{ $json.total }} ₪ — {{ $json.factures.map(f => f.compte + " " + f.montant + " ₪ le " + f.echeance).join(", ") }}`

## Développement

```bash
cp .env.example .env.local   # remplir les deux valeurs
npm install
npm run dev
```

## Import des données de l'ancien outil

```bash
SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/importer.mjs <dossier-export>
```
