-- Terrasso : photos des lieux, avec validation par l'administrateur. À lancer après 002 ; rejouable sans risque.
--
-- Principe :
--   * les photos envoyées par les utilisateurs arrivent dans l'espace privé « photos-pending » (statut pending) ;
--   * l'administrateur (table admins) les accepte, ce qui les copie dans l'espace public « photos » (statut approved),
--     ou les refuse, ce qui les supprime ;
--   * les photos de l'administrateur vont directement dans « photos ».
-- Chemin d'un fichier : <identifiant de l'auteur>/<identifiant de la photo>.jpg, le même dans les deux espaces.

-- ---------- administrateurs ----------
create table if not exists public.admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.admins enable row level security;
-- Chacun peut seulement vérifier s'il est lui-même administrateur. Aucun ajout possible depuis l'app :
-- on remplit cette table à la main dans l'éditeur SQL de Supabase.
drop policy if exists "admins : sa propre ligne" on public.admins;
create policy "admins : sa propre ligne" on public.admins for select to authenticated using (user_id = auth.uid());
grant select on public.admins to authenticated;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;
revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to anon, authenticated;

-- ---------- table des photos ----------
create table if not exists public.photos (
  id uuid primary key,
  venue_id text not null check (char_length(venue_id) between 3 and 200),
  venue_name text not null check (char_length(venue_name) between 1 and 200),
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  path text not null unique check (path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.jpg$'),
  status text not null default 'pending' check (status in ('pending', 'approved')),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  check (split_part(path, '/', 1) = user_id::text and split_part(path, '/', 2) = id::text || '.jpg')
);
create index if not exists photos_venue on public.photos (venue_id, status);
create index if not exists photos_pending on public.photos (status, created_at) where status = 'pending';

-- Anti-abus : 5 photos par utilisateur sur 24 h (l'administrateur n'a pas de limite).
create or replace function public.photos_throttle() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() and (
    select count(*) from public.photos where user_id = new.user_id and created_at > now() - interval '24 hours'
  ) >= 5 then
    raise exception 'Limite de 5 photos par jour atteinte' using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists photos_throttle on public.photos;
create trigger photos_throttle before insert on public.photos
  for each row execute function public.photos_throttle();

alter table public.photos enable row level security;
drop policy if exists "photos : publiées visibles par tous" on public.photos;
create policy "photos : publiées visibles par tous" on public.photos for select to anon, authenticated
  using (status = 'approved' or user_id = auth.uid() or public.is_admin());
drop policy if exists "photos : ajoutées par leur auteur" on public.photos;
create policy "photos : ajoutées par leur auteur" on public.photos for insert to authenticated
  with check (user_id = auth.uid() and (status = 'pending' or public.is_admin()));
drop policy if exists "photos : validées par l'admin" on public.photos;
create policy "photos : validées par l'admin" on public.photos for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists "photos : supprimées par l'admin ou l'auteur en attente" on public.photos;
create policy "photos : supprimées par l'admin ou l'auteur en attente" on public.photos for delete to authenticated
  using (public.is_admin() or (user_id = auth.uid() and status = 'pending'));

grant select on public.photos to anon, authenticated;
grant insert, update, delete on public.photos to authenticated;

-- ---------- espaces de stockage ----------
-- 1 Mo par fichier, JPEG seulement (l'app réduit les photos à 1280 px avant l'envoi).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', true, 1048576, array['image/jpeg']),
       ('photos-pending', 'photos-pending', false, 1048576, array['image/jpeg'])
on conflict (id) do update
  set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Espace privé : chacun dépose dans son propre dossier ; l'auteur et l'admin peuvent lire et supprimer.
drop policy if exists "photos-pending : dépôt dans son dossier" on storage.objects;
create policy "photos-pending : dépôt dans son dossier" on storage.objects for insert to authenticated
  with check (bucket_id = 'photos-pending' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "photos-pending : lecture auteur ou admin" on storage.objects;
create policy "photos-pending : lecture auteur ou admin" on storage.objects for select to authenticated
  using (bucket_id = 'photos-pending' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));
drop policy if exists "photos-pending : suppression auteur ou admin" on storage.objects;
create policy "photos-pending : suppression auteur ou admin" on storage.objects for delete to authenticated
  using (bucket_id = 'photos-pending' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));

-- Espace public : lecture libre par adresse (espace public), écriture et suppression par l'admin seulement.
drop policy if exists "photos : dépôt par l'admin" on storage.objects;
create policy "photos : dépôt par l'admin" on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and public.is_admin());
drop policy if exists "photos : suppression par l'admin" on storage.objects;
create policy "photos : suppression par l'admin" on storage.objects for delete to authenticated
  using (bucket_id = 'photos' and public.is_admin());
-- La suppression par l'API demande aussi le droit de lecture.
drop policy if exists "photos : lecture par l'admin" on storage.objects;
create policy "photos : lecture par l'admin" on storage.objects for select to authenticated
  using (bucket_id = 'photos' and public.is_admin());
