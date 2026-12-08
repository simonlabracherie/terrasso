-- Terrasso : schéma initial (Supabase / Postgres 15+)
-- Identifiants de lieux : chaînes de l'app ("poi/nom@lat,lng" ou "node/123").
-- Authentification : connexion anonyme Supabase (à activer dans Authentication > Providers).

-- ---------------------------------------------------------------- Prix de la bière (communautaires)
create table if not exists public.beer_prices (
  id bigint generated always as identity primary key,
  venue_id text not null check (char_length(venue_id) between 3 and 200),
  venue_name text not null check (char_length(venue_name) between 1 and 200),
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  pint numeric(5,2) not null check (pint > 0.5 and pint < 30),
  happy_hour numeric(5,2) check (happy_hour is null or (happy_hour > 0.5 and happy_hour < 30)),
  volume_cl smallint not null default 50 check (volume_cl in (25, 33, 40, 50, 56, 57)),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
create index if not exists beer_prices_geo on public.beer_prices (lat, lng);
create index if not exists beer_prices_venue on public.beer_prices (venue_id, created_at desc);

-- Anti-spam : un prix par lieu et par utilisateur toutes les 6 h.
create or replace function public.beer_prices_throttle() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (
    select 1 from public.beer_prices
    where venue_id = new.venue_id and user_id = new.user_id and created_at > now() - interval '6 hours'
  ) then
    raise exception 'Prix déjà saisi pour ce lieu il y a moins de 6 h' using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists beer_prices_throttle on public.beer_prices;
create trigger beer_prices_throttle before insert on public.beer_prices
  for each row execute function public.beer_prices_throttle();

alter table public.beer_prices enable row level security;
drop policy if exists "prix lisibles par tous" on public.beer_prices;
create policy "prix lisibles par tous" on public.beer_prices for select to anon, authenticated using (true);
drop policy if exists "prix ajoutés par leur auteur" on public.beer_prices;
create policy "prix ajoutés par leur auteur" on public.beer_prices for insert to authenticated
  with check (user_id = auth.uid());
drop policy if exists "prix supprimés par leur auteur" on public.beer_prices;
create policy "prix supprimés par leur auteur" on public.beer_prices for delete to authenticated
  using (user_id = auth.uid());

-- Prix affiché : médiane sur 120 jours, ramenée à 50 cl, robuste aux saisies aberrantes.
create or replace view public.venue_prices with (security_invoker = on) as
select
  venue_id,
  max(venue_name) as venue_name,
  avg(lat) as lat,
  avg(lng) as lng,
  round((percentile_cont(0.5) within group (order by pint * 50.0 / volume_cl))::numeric, 2) as pint_50cl,
  round((percentile_cont(0.5) within group (order by happy_hour * 50.0 / volume_cl))::numeric, 2) as happy_hour_50cl,
  count(*) as n_reports,
  max(created_at) as last_report
from public.beer_prices
where created_at > now() - interval '120 days'
group by venue_id;

-- ---------------------------------------------------------------- Favoris (privés)
create table if not exists public.favorites (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  venue_id text not null,
  venue_name text,
  lat double precision,
  lng double precision,
  created_at timestamptz not null default now(),
  primary key (user_id, venue_id)
);
alter table public.favorites enable row level security;
drop policy if exists "favoris privés" on public.favorites;
create policy "favoris privés" on public.favorites for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ---------------------------------------------------------------- Observations terrain (précision du modèle)
create table if not exists public.observations (
  id text primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  venue_id text not null,
  venue_name text,
  lat double precision not null,
  lng double precision not null,
  observed_at timestamptz not null,
  predicted text not null check (predicted in ('sun', 'shade', 'night', 'unknown')),
  sun_share real check (sun_share is null or sun_share between 0 and 1),
  observed text not null check (observed in ('sun', 'partial', 'shade')),
  cloud real,
  height_source text,
  terrace_source text,
  default_height real,
  note text,
  created_at timestamptz not null default now()
);
create index if not exists observations_time on public.observations (observed_at);
alter table public.observations enable row level security;
drop policy if exists "observations ajoutées par leur auteur" on public.observations;
create policy "observations ajoutées par leur auteur" on public.observations for insert to authenticated
  with check (user_id = auth.uid());
drop policy if exists "observations lues par leur auteur" on public.observations;
create policy "observations lues par leur auteur" on public.observations for select to authenticated
  using (user_id = auth.uid());
drop policy if exists "observations supprimées par leur auteur" on public.observations;
create policy "observations supprimées par leur auteur" on public.observations for delete to authenticated
  using (user_id = auth.uid());

-- Droits de table (RLS filtre ensuite les lignes)
grant select on public.beer_prices, public.venue_prices to anon, authenticated;
grant insert, delete on public.beer_prices to authenticated;
grant select, insert, update, delete on public.favorites to authenticated;
grant select, insert, delete on public.observations to authenticated;
