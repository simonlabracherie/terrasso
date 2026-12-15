# Terrasso

Carte de tous les bars, pubs, cafés et restaurants, avec ensoleillement des terrasses calculé en temps réel,
favoris, import des listes Google Maps, prix de la pinte et notes. Application web installable (PWA) sur iPhone, Android et ordinateur,
sans passer par les stores.

## Démarrer

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # moteur d'ombres + import Takeout
npm run build      # typecheck + bundle de prod dans dist/
```

Aucune clé n'est nécessaire pour la carte, les établissements, le soleil, la météo et les hauteurs IGN. Le partage des prix demande un projet Supabase gratuit : voir `docs/BACKEND.md`. Une clé Google Maps est
optionnelle (notes Google), à saisir dans « Listes et réglages ».

## Données précalculées

`npm run data:paris` précalcule tout Paris (lieux, terrasses, hauteurs IGN, profils d'horizon de chaque
terrasse) dans `public/data/paris/venues.json`, valable pour n'importe quel jour. En production,
`.github/workflows/data.yml` le refait chaque semaine et publie l'app sur GitHub Pages : voir
`docs/DONNEES.md`. Sans ce fichier, l'app calcule tout dans le navigateur.

## Ce que fait le MVP

| Fonction | Source | Où dans le code |
|---|---|---|
| Établissements (bar, pub, café, restaurant, biergarten, rapide) | Couche `poi` des tuiles OpenFreeMap (données OSM), sans requête dédiée | `src/components/MapView.tsx` |
| Carte 2D vectorielle, emprises des bâtiments, ombres portées | MapLibre GL + tuiles OpenFreeMap (sans clé) | `src/components/MapView.tsx` |
| Seuls les lieux avec terrasse (à Paris : autorisation de la Ville ; ailleurs : tous, faute de données) | — | `hasTerrace` dans `src/App.tsx` |
| Profils d'horizon par terrasse (serveur) → soleil de n'importe quel jour en 0,05 ms par lieu ; repli : journée calculée en tâche de fond | — | `src/lib/horizon.ts`, `src/lib/sun.ts` |
| Ombres des bâtiments, « au soleil encore X min » | suncalc + bâtiments lus dans les tuiles vectorielles (`render_height`) | `src/lib/sun.ts` |
| Ensoleillement réel = exposition (ombres) × météo : soleil, éclaircies, exposé sous ciel couvert, ombre, nuit | durée d'ensoleillement horaire Open-Meteo (s/h avec DNI > 120 W/m²) + DNI mesuré en direct | `src/lib/exposure.ts` |
| Météo en direct (temp., ressenti, nuages, vent, pluie) + prévisions horaires cliquables | Open-Meteo, rafraîchie toutes les 10 min | `src/lib/weather.ts`, `src/components/WeatherStrip.tsx` |
| Curseur heure / date pour planifier | local | `src/App.tsx` |
| Terrasses réelles à Paris : présence, type, dimensions, % de la surface au soleil | Open data Ville de Paris « terrasses-autorisations » (ODbL) | `src/lib/parisTerraces.ts`, `ShadowEngine.terraceShape` |
| Hauteurs réelles des bâtiments (France) | IGN BD TOPO® V3 via WFS Géoplateforme, repli sur les tuiles | `src/lib/bdtopo.ts` |
| Vérification terrain : soleil / mi-ombre / ombre vus sur place, matrice de confusion, export CSV | local + backend | `src/lib/validation.ts`, `docs/validation.R` |
| Prix communautaires (médiane 120 j ramenée à 50 cl), favoris et observations synchronisés | Supabase, optionnel | `src/lib/backend.ts`, `supabase/migrations/001_init.sql`, `docs/BACKEND.md` |
| Favoris, prix de la pinte (normal + happy hour), prix du menu des restaurants (midi + soir), ma note | `localStorage` (cache local, même avec backend) | `src/lib/storage.ts` |
| Import des listes Google Maps (Takeout CSV + `Saved Places.json`) et filtre par liste | fichiers utilisateur | `src/lib/takeout.ts` |
| Notes Google (à la demande) | Maps JS API, classe `Place` | `src/lib/google.ts` |
| Tri : soleil, prix de la pinte, note, distance, nom | local | `src/App.tsx` |

Établissements et bâtiments sont lus dans les tuiles vectorielles déjà téléchargées pour l'affichage 3D : aucune dépendance à Overpass, dont les serveurs publics saturent et limitent les requêtes. `src/lib/overpass.ts` reste disponible pour un enrichissement ponctuel (cuisine, horaires, `outdoor_seating`) côté serveur.

## Importer ses listes Google Maps

1. takeout.google.com, « Tout désélectionner », cocher **Enregistré** (et éventuellement **Maps (vos adresses)**).
2. Dézipper : `Takeout/Enregistré/*.csv` (une liste par fichier) et `Takeout/Maps (vos adresses)/Saved Places.json`.
3. Dans l'app : Listes et réglages, déposer les fichiers.

Les CSV ne contiennent souvent pas de coordonnées : le rapprochement se fait alors par nom sur les établissements
OSM déjà chargés, et s'améliore à mesure qu'on parcourt la carte. Takeout n'exporte que les listes que tu as créées,
pas celles que tu as seulement rejointes.

## Limites connues

- Hauteur des bâtiments : en France, hauteur mesurée de la BD TOPO (IGN). Ailleurs, ou si l'IGN ne répond pas, `render_height` des tuiles OpenMapTiles (issu de `height` ou `building:levels`). Quand OSM n'a rien, OpenMapTiles met 5 m : on remplace par 18 m (réglable). Arbres, auvents et
  parasols ignorés. Obstacles au-delà de 400 m ignorés (soleil très bas).
- La position OSM d'un établissement est un point, pas la géométrie de la terrasse. Le bâtiment qui contient le point
  est ignoré pour ne pas ombrer sa propre terrasse.
- `outdoor_seating` est inégalement renseigné dans OSM. À Paris, les autorisations de la Ville le remplacent. Le jeu ne donne qu'un point et des dimensions : le rectangle est reconstruit le long de la façade la plus proche, en prenant le point comme centre (hypothèse à valider sur le terrain).
- Prix et notes perso restent dans le navigateur tant qu'il n'y a pas de backend.

Voir `docs/ARCHITECTURE.md` pour l'état de l'art, les choix et la feuille de route.
