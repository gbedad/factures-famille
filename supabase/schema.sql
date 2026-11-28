-- Schéma de l'application « Factures en famille ».
-- À exécuter une fois dans Supabase : SQL Editor > New query > coller > Run.

-- ---------- Membres de la famille ----------
-- Seules les adresses listées ici peuvent voir les données.
create table if not exists public.membres_autorises (
  email text primary key check (email = lower(email)),
  nom text,
  role text not null default 'membre' check (role in ('admin', 'membre')),
  ajoute_le timestamptz not null default now()
);

create table if not exists public.membres (
  user_id uuid primary key references auth.users (id) on delete cascade,
  email text not null unique,
  nom text,
  role text not null default 'membre' check (role in ('admin', 'membre')),
  cree_le timestamptz not null default now()
);

-- Quand quelqu'un se connecte pour la première fois, on le rattache s'il est autorisé.
create or replace function public.rattacher_membre() returns trigger
language plpgsql security definer set search_path = public as $$
declare a public.membres_autorises%rowtype;
begin
  select * into a from public.membres_autorises where email = lower(new.email);
  if found then
    insert into public.membres (user_id, email, nom, role)
    values (new.id, lower(new.email), a.nom, a.role)
    on conflict (user_id) do nothing;
  end if;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.rattacher_membre();

-- Rattache aussi ceux qui se sont connectés avant d'être ajoutés à la liste.
create or replace function public.synchroniser_membres() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.membres (user_id, email, nom, role)
  select u.id, lower(u.email), new.nom, new.role from auth.users u where lower(u.email) = new.email
  on conflict (user_id) do update set nom = excluded.nom, role = excluded.role;
  return new;
end $$;

drop trigger if exists on_membre_autorise on public.membres_autorises;
create trigger on_membre_autorise after insert or update on public.membres_autorises
  for each row execute function public.synchroniser_membres();

create or replace function public.est_membre() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.membres where user_id = auth.uid());
$$;

create or replace function public.est_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.membres where user_id = auth.uid() and role = 'admin');
$$;

-- ---------- Données ----------
create table if not exists public.appartements (
  id uuid primary key default gen_random_uuid(),
  nom text not null,
  adresse text,
  ordre int not null default 0,
  cree_le timestamptz not null default now()
);

create table if not exists public.comptes (
  id uuid primary key default gen_random_uuid(),
  appartement_id uuid not null references public.appartements (id) on delete restrict,
  nom text not null,
  fournisseur text,
  num_client text,
  rythme text not null default 'Bimestriel'
    check (rythme in ('Mensuel', 'Bimestriel', 'Trimestriel', 'Semestriel', 'Annuel')),
  paiement text not null default 'Paiement manuel'
    check (paiement in ('Paiement manuel', 'Prélèvement auto', 'Carte (auto)')),
  canal text default 'SMS' check (canal in ('SMS', 'Mail', 'Appli', 'Papier')),
  montant_habituel numeric(10, 2),
  note text,
  cree_le timestamptz not null default now()
);

create table if not exists public.factures (
  id uuid primary key default gen_random_uuid(),
  compte_id uuid not null references public.comptes (id) on delete restrict,
  montant numeric(10, 2),
  echeance date,
  periode text,
  note text,
  statut text not null default 'a_payer' check (statut in ('a_payer', 'payee')),
  paye_le date,
  paye_par uuid references auth.users (id),
  fichier_path text,
  fichier_nom text,
  fichier_type text,
  copie_ordi text,
  source text,
  cree_par uuid references auth.users (id) default auth.uid(),
  cree_le timestamptz not null default now()
);

create index if not exists factures_compte_idx on public.factures (compte_id);
create index if not exists factures_statut_idx on public.factures (statut, echeance);
create index if not exists comptes_appart_idx on public.comptes (appartement_id);

-- ---------- Droits ----------
alter table public.membres_autorises enable row level security;
alter table public.membres enable row level security;
alter table public.appartements enable row level security;
alter table public.comptes enable row level security;
alter table public.factures enable row level security;

drop policy if exists "membres lisent membres" on public.membres;
create policy "membres lisent membres" on public.membres for select using (public.est_membre());

drop policy if exists "admins lisent autorises" on public.membres_autorises;
create policy "admins lisent autorises" on public.membres_autorises for select using (public.est_admin());
drop policy if exists "admins gerent autorises" on public.membres_autorises;
create policy "admins gerent autorises" on public.membres_autorises for all using (public.est_admin()) with check (public.est_admin());

drop policy if exists "membres appartements" on public.appartements;
create policy "membres appartements" on public.appartements for all using (public.est_membre()) with check (public.est_membre());

drop policy if exists "membres comptes" on public.comptes;
create policy "membres comptes" on public.comptes for all using (public.est_membre()) with check (public.est_membre());

drop policy if exists "membres factures" on public.factures;
create policy "membres factures" on public.factures for all using (public.est_membre()) with check (public.est_membre());

-- ---------- Fichiers (PDF, captures) ----------
insert into storage.buckets (id, name, public, file_size_limit)
values ('factures', 'factures', false, 20971520)
on conflict (id) do nothing;

drop policy if exists "membres lisent fichiers" on storage.objects;
create policy "membres lisent fichiers" on storage.objects for select
  using (bucket_id = 'factures' and public.est_membre());
drop policy if exists "membres ajoutent fichiers" on storage.objects;
create policy "membres ajoutent fichiers" on storage.objects for insert
  with check (bucket_id = 'factures' and public.est_membre());
drop policy if exists "membres suppriment fichiers" on storage.objects;
create policy "membres suppriment fichiers" on storage.objects for delete
  using (bucket_id = 'factures' and public.est_membre());

-- Mises à jour en direct dans l'appli quand un autre membre modifie quelque chose.
do $$ begin
  alter publication supabase_realtime add table public.factures, public.comptes, public.appartements;
exception when duplicate_object then null; end $$;

-- ---------- Privilèges ----------
-- Les nouveaux projets Supabase n'accordent plus ces droits par défaut.
-- Les règles d'accès ci-dessus (RLS) limitent toujours les données aux membres.
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.appartements, public.comptes, public.factures to authenticated;
grant select on public.membres to authenticated;
grant select, insert, update, delete on public.membres_autorises to authenticated;
grant execute on function public.est_membre(), public.est_admin() to authenticated;
