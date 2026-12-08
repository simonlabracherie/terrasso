# Terrasso

Carte de tous les bars, pubs, cafés et restaurants, avec ensoleillement des terrasses calculé en temps réel,
favoris, import des listes Google Maps, prix de la pinte et notes. Prototype web (PWA à venir) conçu pour être
emballé ensuite en app iOS/Android.

## Démarrer

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # moteur d'ombres + import Takeout
npm run build      # typecheck + bundle de prod dans dist/
```

Aucune clé n'est nécessaire pour la carte, les établissements, le soleil et la météo. Une clé Google Maps est
optionnelle (notes Google), à saisir dans « Listes et réglages ».

## Ce que fait le MVP

| Fonction | Source | Où dans le code |
|---|---|---|
| Établissements (bar, pub, café, restaurant, biergarten, rapide) | OpenStreetMap via Overpass | `src/lib/overpass.ts` |
| Ombres des bâtiments, « au soleil encore X min » | suncalc + empreintes OSM extrudées | `src/lib/sun.ts` |
| Nuages | Open-Meteo | `src/lib/weather.ts` |
| Curseur heure / date pour planifier | local | `src/App.tsx` |
| Favoris, prix de la pinte (normal + happy hour), ma note | `localStorage` | `src/lib/storage.ts` |
| Import des listes Google Maps (Takeout CSV + `Saved Places.json`) et filtre par liste | fichiers utilisateur | `src/lib/takeout.ts` |
| Notes Google (à la demande) | Maps JS API, classe `Place` | `src/lib/google.ts` |
| Tri : soleil, prix de la pinte, note, distance, nom | local | `src/App.tsx` |

Chargement par cellules de 0,01° dès le zoom 15 : on ne recharge jamais une zone déjà vue.

## Importer ses listes Google Maps

1. takeout.google.com, « Tout désélectionner », cocher **Enregistré** (et éventuellement **Maps (vos adresses)**).
2. Dézipper : `Takeout/Enregistré/*.csv` (une liste par fichier) et `Takeout/Maps (vos adresses)/Saved Places.json`.
3. Dans l'app : Listes et réglages, déposer les fichiers.

Les CSV ne contiennent souvent pas de coordonnées : le rapprochement se fait alors par nom sur les établissements
OSM déjà chargés, et s'améliore à mesure qu'on parcourt la carte. Takeout n'exporte que les listes que tu as créées,
pas celles que tu as seulement rejointes.

## Limites connues

- Hauteur des bâtiments : tag `height` ou `building:levels`, sinon 18 m par défaut (réglable). Arbres, auvents et
  parasols ignorés. Obstacles au-delà de 400 m ignorés (soleil très bas).
- La position OSM d'un établissement est un point, pas la géométrie de la terrasse. Le bâtiment qui contient le point
  est ignoré pour ne pas ombrer sa propre terrasse.
- `outdoor_seating` est inégalement renseigné dans OSM.
- Prix et notes perso restent dans le navigateur tant qu'il n'y a pas de backend.

Voir `docs/ARCHITECTURE.md` pour l'état de l'art, les choix et la feuille de route.
