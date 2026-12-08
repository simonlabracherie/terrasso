# Architecture et feuille de route

## 1. Ce qui existe (décembre 2026)

**Concurrents grand public (code fermé)**

| App | Périmètre | Ce qu'on en retient |
|---|---|---|
| Sunseat | Paris uniquement, ~9 000 terrasses, filtre par note Google | Notre cible directe. Pas de prix, pas de listes perso. |
| JveuxDuSoleil | France, carte d'ombres + curseur horaire, web + app | Le pionnier (2018). Sélection manuelle des lieux. |
| Solaro (Bordeaux), SunSeekr, SunnyPints, Coffee in the Sun | Ombres temps réel, bars proches | Favoris souvent « à venir ». Aucun ne trie par prix de la bière. |
| MisterGoodBeer | Prix de la pinte à Paris, communautaire depuis 2012 | Seule base de prix sérieuse. API publique non vérifiée : partenariat à explorer, sinon crowdsourcing propre. |

**Code ouvert réutilisable**

| Projet | Intérêt |
|---|---|
| `mourner/suncalc` | Position du soleil, pur calcul, utilisé ici. |
| `perliedman/shadow-mapper` (archivé) | Ombres à partir des bâtiments OSM + MNT. Référence algorithmique. |
| `YASSERRMD/Sunpath` | React + MapLibre + backend Go, bâtiments Overpass à la demande, calcul d'horizon. Bonne base si on passe en MapLibre 3D. |
| `Anaskp/shadepark` | Ombres OSM calculées entièrement dans le navigateur. |
| `open-pv/website` | Simulation d'ombrage 3D dans le navigateur (three.js), AGPL. |
| ShadeMap (shademap.app) | Ombres bâtiments, relief et végétation dans le navigateur, offre commerciale. Option payante si la précision devient l'argument. |
| `dmsza/json2kml`, gist `gmaps_list_export.py` | Conversion des listes Google (Takeout, ou lien de partage via un endpoint non documenté). |

**Pattern d'industrialisation observé (Sunmaxxing, Berlin)** : calcul déterministe précalculé chaque nuit par une
GitHub Action, qui écrit un JSON des fenêtres de soleil de chaque terrasse pour la journée (< 2 Mo gzip). Le client
fait un simple test d'intervalle, et seule la nébulosité est récupérée en direct. C'est la cible de la v1.

## 2. Architecture du MVP (ce dépôt)

```
Navigateur
 ├─ Leaflet (tuiles CARTO / OSM)
 ├─ Overpass  ── établissements (amenity=*) + bâtiments (way/relation building) par cellule 0,01°
 ├─ ShadowEngine (src/lib/sun.ts)
 │    pour chaque terrasse et chaque pas de 10 min :
 │    rayon terrasse → soleil, intersection avec les arêtes des bâtiments indexés (grille 50 m),
 │    ombre si hauteur_bâtiment − 1,2 m > distance × tan(altitude)
 ├─ Open-Meteo ── couverture nuageuse horaire
 ├─ Google Maps JS (optionnel) ── note + nombre d'avis, cache mémoire seulement
 └─ localStorage ── favoris, prix, notes perso, listes importées
```

Coût mesuré : 400 terrasses × 24 pas sur 6 000 bâtiments ≈ 60 ms (Node, voir `tests/sun.test.ts`).

## 3. Cible v1 (app mobile + backend)

```
                ┌──────────────── Job nocturne (GitHub Actions / cron Python) ────────────────┐
OSM (Geofabrik) │ 1. extrait PBF région → établissements + bâtiments (osmium / pyrosm)        │
Paris Open Data │ 2. géométrie réelle des terrasses (jeu « Terrasses et étalages : autorisations ») │
BD TOPO IGN     │ 3. hauteurs fiables (BD TOPO) à la place du défaut 18 m                      │
                │ 4. fenêtres de soleil par terrasse et par jour → table sun_windows           │
                └──────────────────────────────────────────────────────────────────────────────┘
                                   │
                      Supabase (Postgres + PostGIS + Auth)
                                   │  REST / RPC « venues_in_bbox(bbox, t) »
                    App Expo (React Native) ou Capacitor (ce code emballé)
```

Choix recommandé : **Capacitor** pour réutiliser ce code tel quel et sortir vite sur les stores, puis réévaluer
Expo + MapLibre Native si la fluidité de la carte devient limitante.

Données terrasse à Paris : le jeu « Terrasses et étalages : autorisations » géolocalise les terrasses autorisées.
Échantillonner 3 à 5 points dans le polygone de chaque terrasse donne un « % de terrasse au soleil », ce que
SunSeekr met en avant.

### Schéma de données (PostGIS)

```sql
create table venues (
  id text primary key,                -- "node/123" (OSM)
  name text not null,
  kind text not null,
  geom geography(point) not null,
  terrace geography(polygon),         -- open data quand dispo
  google_place_id text,               -- seul champ Google stockable durablement
  updated_at timestamptz default now()
);
create index on venues using gist (geom);

create table sun_windows (
  venue_id text references venues(id),
  day date,
  windows tstzrange[] not null,       -- plages au soleil
  primary key (venue_id, day)
);

create table beer_prices (
  id bigserial primary key,
  venue_id text references venues(id),
  user_id uuid references auth.users,
  pint_eur numeric(5,2) not null check (pint_eur > 0 and pint_eur < 30),
  happy_hour_eur numeric(5,2),
  volume_cl int default 50,           -- pinte 50 cl vs demi 25 cl : normaliser au litre pour trier
  observed_at timestamptz default now()
);

create table favorites (user_id uuid, venue_id text, primary key (user_id, venue_id));
create table user_lists (id uuid primary key, user_id uuid, name text, source text);
create table user_list_items (list_id uuid, venue_id text, raw jsonb);

-- Prix affiché : médiane des 90 derniers jours, pondérée par la fraîcheur
create view venue_price as
select venue_id,
       percentile_cont(0.5) within group (order by pint_eur * 50.0 / volume_cl) as pint_50cl,
       count(*) as n_reports, max(observed_at) as last_report
from beer_prices where observed_at > now() - interval '90 days'
group by venue_id;
```

## 4. Points juridiques et coûts à trancher tôt

- **Google Maps Platform** : la note (`rating`) relève du SKU Enterprise, facturé à l'appel. Les CGU interdisent
  de stocker durablement notes et avis ; seul le `place_id` peut l'être. Un tri global par note Google sur des
  milliers de lieux coûte donc à chaque affichage. Alternatives : notes communautaires propres, ou n'interroger
  Google que pour les 20 premiers résultats (implémenté ici, à la demande).
- **Listes Google** : pas d'API. Takeout officiel (listes créées par l'utilisateur seulement). Le lien de partage
  passe par un endpoint non documenté : fragile et à éviter en production.
- **OSM (ODbL)** : attribution obligatoire, base dérivée partageable sous ODbL si redistribuée.
- **Overpass public** : politique d'usage raisonnable. En production, instance propre ou extraits Geofabrik
  précalculés (le job nocturne règle le problème).
- **Prix de la bière** : crowdsourcing. Prévoir modération (bornes, médiane, réputation) et normalisation du volume.

## 5. Feuille de route

1. **MVP local** (ce dépôt) : valider l'UX et la précision des ombres sur 2 ou 3 quartiers connus.
2. **Données** : job nocturne Python (pyrosm + shapely + suncalc/pvlib), terrasses open data Paris, BD TOPO.
3. **Backend** : Supabase, auth Apple/Google, prix communautaires, favoris et listes synchronisés.
4. **Mobile** : Capacitor, géolocalisation native, notifications « ta terrasse favorite passe au soleil dans 20 min ».
5. **Différenciation** : tri combiné (soleil × prix × note), happy hours datées, % de terrasse au soleil.
