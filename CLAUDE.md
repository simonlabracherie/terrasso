# Terrasso

Application web qui montre les bars et restaurants parisiens avec terrasse, et si chaque terrasse est au soleil à une heure donnée. Trois autres modes montrent les bancs, les parcs et jardins publics et les fontaines à boire au soleil (ombres des bâtiments seulement, pas des arbres). Un mode « WC » liste les toilettes publiques (ouvertes ou non, accès PMR). Fonctions annexes : favoris, import de listes Google Maps, prix de la pinte saisis par les utilisateurs, notes Google, tri par soleil, prix, note ou distance.

Site publié : https://simonlabracherie.github.io/terrasso/ (dépôt public `simonlabracherie/terrasso`, branche `master`).

## Travailler avec moi

- Réponds en français. Ton de collaborateur senior : direct, sans préambule ni remplissage.
- Je suis data scientist, avec une formation en économie et économétrie, pas développeur web. Explique les manipulations git, terminal ou GitHub pas à pas quand elles sortent de l'ordinaire.
- N'utilise jamais de tiret long. Évite la voix passive.
- En R, utilise toujours `%>%`, jamais `|>`.
- Si une demande est ambiguë, fais une supposition raisonnable, annonce-la en une ligne et continue.
- Si une approche est mauvaise ou qu'il en existe une meilleure, dis-le franchement.
- Demande avant de committer ou de pousser. Messages de commit en français.

## Commandes

```
npm install
npm run dev          # serveur local (http://localhost:5173)
npm test             # vitest, doit rester vert
npm run typecheck    # tsc --noEmit
npm run build        # typecheck + build Vite dans dist/
npm run data:paris   # précalcul complet de Paris dans public/data/paris : venues, spots, parks (~20 min)
```

Données locales sans relancer le précalcul :

```
mkdir -p public/data/paris && for f in venues spots parks; do curl -fsSL https://simonlabracherie.github.io/terrasso/data/paris/$f.json -o public/data/paris/$f.json; done
```

Avant de proposer une modification comme terminée : `npm run typecheck` et `npm test` passent, et l'app se charge sans erreur en local.

## Pile technique

Vite 5, React 18, TypeScript, vitest. Carte MapLibre GL 4.7 avec les tuiles vectorielles OpenFreeMap (style `positron`, repeint dans `MapView.tsx`). Aucun framework CSS : tout est dans `src/styles.css`. Backend Supabase (Postgres + RLS + connexion anonyme). Hébergement GitHub Pages.

## Architecture

- `src/App.tsx` : état global, chargement des données, calcul des chronologies d'ensoleillement, filtres, tri, liste, panneau (flottant à gauche sur ordinateur, glissant en bas avec 3 hauteurs sur téléphone).
- `src/components/` : `MapView` (carte, ombres, terrasses, épingles), `VenueDetail` (fiche), `WeatherStrip` (météo repliable), `ListsPanel` (réglages, listes Google, clé Google), `ValidationPanel` (relevés terrain), `PhotoGallery` (photos d'un lieu, envoi, agrandissement), `AdminCard` (connexion admin, photos à valider), `Icons` (pictogrammes SVG).
- `src/lib/sun.ts` : position du soleil (suncalc), moteur d'ombres par lancer de rayons sur les emprises extrudées (grille 50 m, œil à 1,2 m, portée 400 m), chronologies par pas de 10 min du lever au coucher.
- `src/lib/horizon.ts` : profils d'horizon précalculés (97 azimuts de 36° à 324° par pas de 3°, un octet = angle × 2), `timelineFromHorizon`. Accord de 98,7 % avec le lancer de rayons dans les tests.
- `src/lib/exposure.ts` : combine géométrie et météo. États `sun` (dégagé et p ≥ 0,6), `partial` (0,2 ≤ p < 0,6), `overcast` (p < 0,2), `shade` (masqué par les bâtiments), `night`. p vient de `sunshine_duration` d'Open-Meteo, remplacé en direct par le DNI quand il est disponible.
- `src/lib/dataset.ts` : format du jeu précalculé (version 2, profils d'horizon en base64 dans le champ `hz`).
- `src/lib/spots.ts` : bancs (OSM `amenity=bench`, le jeu mobilier urbain de la Ville ne distingue pas les bancs) et fontaines à boire (Eau de Paris), format de `spots.json` (version 1) : un profil d'horizon par point.
- `src/lib/parks.ts` : parcs et jardins (`espaces_verts`, type « Promenades ouvertes », et grands jardins d'État du jeu `ilots-de-fraicheur-espaces-verts-frais`), horaires, format de `parks.json` (version 1). Emprise échantillonnée sur une grille de 15 m (5 à 400 points), 9 quantiles d'horizon par azimut ; part au soleil interpolée entre les quantiles (écart moyen < 3 points avec le calcul exact, `tests/parks.test.ts`).
- `src/lib/parisTerraces.ts` : terrasses autorisées de la Ville de Paris (open data, jeu `terrasses-autorisations`), appariées aux lieux (similarité de nom ≥ 0,5 à moins de 60 m, ou distance ≤ 15 m).
- `src/lib/bdtopo.ts` : hauteurs de bâtiments IGN BD TOPO (WFS `data.geopf.fr`).
- `src/lib/weather.ts` : Open-Meteo. `src/lib/google.ts` : notes Google Places. `src/lib/backend.ts` : Supabase. `src/lib/storage.ts` : localStorage. `src/lib/takeout.ts` : import des listes Google Maps.
- `scripts/build-paris.ts` : précalcul serveur (lieux, terrasses, bancs, fontaines, parcs, hauteurs IGN, profils d'horizon) vers `venues.json`, `spots.json` et `parks.json`. `scripts/check-data.ts` vérifie la présence et la version des trois fichiers.
- `src/lib/toilets.ts` : toilettes publiques (open data Ville de Paris, jeu `sanisettesparis`), chargées directement depuis l'API de la Ville à l'ouverture du mode WC, sans précalcul ni soleil ; horaires lus pour le filtre « Ouvert ».
- `src/lib/sunlit.ts` : couche « Rayons » de la carte, zones au sol éclairées = zone affichée moins les ombres portées, dessinées sur un canvas (ombres gommées une à une) puis posées comme image MapLibre sous les emprises de bâtiments.
- `src/lib/sunset.ts` : bouton « Coucher de soleil » : lieux encore au soleil dans la dernière heure avant le coucher (parcs : au moins 25 % de la surface), triés du dernier rayon au premier ; place l'heure 1 h avant le coucher.
- `src/lib/timeWindow.ts` : fenêtre du curseur de l'heure, de maintenant à + 24 h (pas de retour dans le passé, passage au lendemain après minuit), calée au quart d'heure.
- `src/lib/photo.ts` : réduction des photos dans le navigateur (1280 px, JPEG, moins de 1 Mo, métadonnées GPS retirées).
- `supabase/migrations/003_photos.sql` : table `photos`, table `admins`, fonction `is_admin()`, espaces de stockage `photos` (public) et `photos-pending` (privé). Les envois des utilisateurs attendent la validation de l'admin ; 5 envois par 24 h. Le droit admin vient de la base (table `admins`), jamais du mode admin local.
- `supabase/migrations/001_init.sql` : tables `beer_prices` (limitée à une saisie par 6 h), vue `venue_prices` (médiane sur 120 jours, ramenée à 50 cl), `favorites`, `observations`, avec RLS.
- `public/manifest.webmanifest`, `public/sw.js`, `public/icons/`, `src/lib/install.ts` : application installable (PWA). Le service worker n'est enregistré qu'en production ; il garde une copie locale des pages, des `assets/` et des `data/` pour fonctionner hors ligne. Changer le nom du cache (`terrasso-v1`) dans `sw.js` efface les anciennes copies chez tous les utilisateurs.
- `src/lib/admin.ts` : mode admin local, qui affiche le réglage de hauteur par défaut des bâtiments (masqué et fixé à 18 m pour les autres). Activation par `?admin=1` dans l'adresse (retrait par `?admin=0`) ou 7 touches rapides sur le titre « Réglages ». Ce n'est pas une sécurité, seulement un masquage.
- `docs/` : `ARCHITECTURE.md`, `DONNEES.md`, `BACKEND.md`, `validation.R` (matrice de confusion des relevés terrain).

Le soleil se calcule dans le navigateur pour n'importe quelle date. Seule la géométrie est précalculée.

## Publication

`.github/workflows/data.yml` :
- sur un push vers `master` : tests, build, puis réutilisation de `venues.json`, `spots.json` et `parks.json` déjà publiés (environ 2 min) ; si l'un manque ou n'a plus la version attendue par le code, le précalcul complet se lance ;
- le lundi à 1 h 37 UTC ou via « Run workflow » : précalcul complet (environ 20 min).

Si le format des données change (`dataset.ts`, `spots.ts`, `parks.ts`, `build-paris.ts`), lancer « Run workflow » à la main après le push. Augmenter le numéro de version du fichier concerné déclenche aussi le précalcul complet au push suivant.

`public/data/` et `dist/` sont exclus de git.

## Sécurité et coûts : règles strictes

- Ne jamais committer de secret. `.env.local` est exclu de git et contient seulement `VITE_SUPABASE_URL` et `VITE_SUPABASE_ANON_KEY`.
- Supabase : seule la clé `publishable` (anon) va dans le site et dans les secrets GitHub. Ne jamais utiliser ni demander la clé `secret` ou `service_role` côté client.
- Clé Google Maps : reste uniquement dans le localStorage du navigateur de l'utilisateur. Jamais dans le code, jamais dans git, et exclue de « Copier mes données ».
- Google Places (Text Search, niveau Enterprise pour la note) est payant au-delà du quota gratuit. L'app plafonne à `DAILY_GOOGLE_LIMIT = 30` appels par jour (`src/lib/google.ts`) et compte l'appel avant de le lancer. Ne pas relever ce plafond, et ne pas ajouter d'appel Google sans me le signaler.
- Conditions Google : les résultats Places restent en cache mémoire uniquement, jamais en localStorage ni dans Supabase.
- Toute nouvelle table Supabase doit avoir la RLS activée et des politiques explicites.

## Design

Style « app moderne épurée », version chaleureuse : fond blanc, beiges chauds (`--surface #faf5ec`), accent soleil `#ffa600`, police système (SF Pro) ou Inter, chiffres tabulaires. Couleurs d'état identiques sur la carte et dans l'interface : soleil `#ffa600`, éclaircies `#ffd23f`, couvert `#a9b8cc`, ombre `#4b5bb0`, nuit `#1f2547`. Les jetons sont dans `:root` de `src/styles.css`. Vérifier toute modification visuelle sur ordinateur et sur téléphone (largeur 390 px).

## Points de vigilance

- Les tuiles OpenMapTiles donnent 5 m de hauteur par défaut aux bâtiments sans donnée : le code les remplace par 18 m.
- Ne pas réintroduire de dépendance à Overpass côté client : les lieux viennent des tuiles vectorielles (couche `poi`) et du jeu précalculé. `fetchBenches` (bancs) ne sert qu'au script serveur.
- `spots.json` et `parks.json` ne se chargent qu'à l'ouverture du mode correspondant : ne pas les charger au démarrage.
- Les vulnérabilités signalées par `npm audit` concernent les outils de développement. Ne pas lancer `npm audit fix --force`, qui ferait des mises à jour majeures.
