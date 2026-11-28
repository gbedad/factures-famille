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
