-- À exécuter seul (SQL Editor) si le schéma principal est déjà en place.
-- ---------- Webhook « échéances proches » (pour n8n) ----------
-- Factures à payer dont la date limite tombe entre aujourd'hui et aujourd'hui + p_jours
-- (heure d'Israël), groupées par appartement. Avec p_retard, ajoute aussi celles déjà en retard.
-- Appelée uniquement par la fonction Supabase « echeances » (clé service), jamais depuis l'appli.
create or replace function public.factures_echeances_proches(p_jours int default 2, p_retard boolean default false)
returns jsonb
language sql stable security definer set search_path = public as $$
  with bornes as (
    select (now() at time zone 'Asia/Jerusalem')::date as jour
  ),
  f as (
    select a.id as appartement_id, a.nom as appartement, a.adresse, a.ordre,
           fa.id, c.nom as compte, c.fournisseur, c.num_client, c.paiement,
           fa.montant, fa.echeance, (fa.echeance - b.jour) as jours_restants,
           fa.periode, fa.note, fa.fichier_path
    from public.factures fa
    join public.comptes c on c.id = fa.compte_id
    join public.appartements a on a.id = c.appartement_id
    cross join bornes b
    where fa.statut = 'a_payer'
      and fa.echeance is not null
      and fa.echeance <= b.jour + greatest(p_jours, 0)
      and (p_retard or fa.echeance >= b.jour)
  ),
  par_appart as (
    select appartement_id, appartement, adresse, ordre,
           count(*) as nombre, coalesce(sum(montant), 0) as total,
           jsonb_agg(jsonb_build_object(
             'id', id, 'compte', compte, 'fournisseur', fournisseur, 'num_client', num_client,
             'paiement', paiement, 'montant', montant, 'echeance', echeance,
             'jours_restants', jours_restants, 'periode', periode, 'note', note,
             'a_un_fichier', fichier_path is not null
           ) order by echeance, compte) as factures
    from f
    group by appartement_id, appartement, adresse, ordre
  )
  select jsonb_build_object(
    'aujourdhui', b.jour,
    'jusqu_au', b.jour + greatest(p_jours, 0),
    'avec_retard', p_retard,
    'nombre', coalesce((select sum(nombre) from par_appart), 0),
    'total', coalesce((select sum(total) from par_appart), 0),
    'appartements', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', appartement_id, 'nom', appartement, 'adresse', adresse,
        'nombre', nombre, 'total', total, 'factures', factures
      ) order by ordre, appartement) from par_appart
    ), '[]'::jsonb)
  )
  from bornes b;
$$;

revoke execute on function public.factures_echeances_proches(int, boolean) from public, anon, authenticated;
grant execute on function public.factures_echeances_proches(int, boolean) to service_role;
