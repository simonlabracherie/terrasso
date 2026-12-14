-- Terrasso : prix des menus de restaurant (communautaires). À lancer après 001_init.sql ; rejouable sans risque.

create table if not exists public.menu_prices (
  id bigint generated always as identity primary key,
  venue_id text not null check (char_length(venue_id) between 3 and 200),
  venue_name text not null check (char_length(venue_name) between 1 and 200),
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  lunch numeric(5,2) check (lunch between 3 and 500),
  dinner numeric(5,2) check (dinner between 3 and 500),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  check (lunch is not null or dinner is not null)
);
create index if not exists menu_prices_geo on public.menu_prices (lat, lng);
create index if not exists menu_prices_venue on public.menu_prices (venue_id, created_at desc);

-- Anti-spam : une saisie par lieu et par utilisateur toutes les 6 h.
create or replace function public.menu_prices_throttle() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (
    select 1 from public.menu_prices
    where venue_id = new.venue_id and user_id = new.user_id and created_at > now() - interval '6 hours'
  ) then
    raise exception 'Menu déjà saisi pour ce lieu il y a moins de 6 h' using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists menu_prices_throttle on public.menu_prices;
create trigger menu_prices_throttle before insert on public.menu_prices
  for each row execute function public.menu_prices_throttle();

alter table public.menu_prices enable row level security;
drop policy if exists "menus lisibles par tous" on public.menu_prices;
create policy "menus lisibles par tous" on public.menu_prices for select to anon, authenticated using (true);
drop policy if exists "menus ajoutés par leur auteur" on public.menu_prices;
create policy "menus ajoutés par leur auteur" on public.menu_prices for insert to authenticated
  with check (user_id = auth.uid());
drop policy if exists "menus supprimés par leur auteur" on public.menu_prices;
create policy "menus supprimés par leur auteur" on public.menu_prices for delete to authenticated
  using (user_id = auth.uid());

-- Prix affiché : médianes sur 120 jours, midi et soir séparés.
create or replace view public.venue_menus with (security_invoker = on) as
select
  venue_id,
  max(venue_name) as venue_name,
  avg(lat) as lat,
  avg(lng) as lng,
  round((percentile_cont(0.5) within group (order by lunch))::numeric, 2) as lunch,
  round((percentile_cont(0.5) within group (order by dinner))::numeric, 2) as dinner,
  count(*) as n_reports,
  max(created_at) as last_report
from public.menu_prices
where created_at > now() - interval '120 days'
group by venue_id;

grant select on public.menu_prices, public.venue_menus to anon, authenticated;
grant insert, delete on public.menu_prices to authenticated;
