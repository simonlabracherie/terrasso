# Données précalculées et publication

Une fois par semaine (lundi vers 2h30), GitHub exécute `scripts/build-paris.ts`, puis publie l'app et ses
données sur GitHub Pages. Les données ne dépendent pas de la date : elles servent pour n'importe quel jour.

```
1. Overpass       tous les bars, pubs, cafés, restaurants de Paris (une requête : horaires, cuisine, site)
2. Ville de Paris toutes les autorisations de terrasses
3. Rattachement   terrasse ↔ établissement ; enseignes sans établissement OSM → lieu « Autre »
4. IGN BD TOPO    bâtiments et hauteurs mesurées autour des terrasses (cellules de 0,01°)
5. Horizons       rectangle de chaque terrasse, 3 points le long de son axe, et pour chaque point
                  l'angle d'obstruction par les bâtiments dans 97 directions (36° → 324°, pas de 3°)
→ dist/data/paris/venues.json (≈ 1 à 2 Mo compressé pour Paris)
```

Dans l'app, pour le jour choisi : 1 calcul de la course du soleil pour toute la ville (pas de 10 min),
puis pour chaque terrasse « au soleil » ⇔ hauteur du soleil > horizon dans sa direction. Environ 0,05 ms
par lieu : n'importe quel jour de l'année, sans réseau. Les points de terrasse au soleil donnent la part
de terrasse ensoleillée ; la météo en direct est ensuite combinée (voir `src/lib/exposure.ts`).

Précision : 98,7 % d'accord avec le lancer de rayons direct sur une ville test (`tests/horizon.test.ts`),
les écarts tombant aux changements soleil/ombre (± 10 min). Hors de Paris, ou sans ces données,
l'app retombe sur le calcul complet dans le navigateur.

## Mise en route (une fois, 15 minutes)

1. **Créer un compte** sur github.com si besoin.
2. **Créer le dépôt.** Bouton « + » > « New repository », nom `terrasso`, visibilité **Public**
   (GitHub Pages et les Actions sont gratuits pour un dépôt public), sans README. « Create repository ».
3. **Envoyer le code.** Le plus simple : installe GitHub Desktop, « File » > « Add local repository »,
   choisis le dossier `terrasso` (il contient déjà un historique git), puis « Publish repository ».
   En ligne de commande, depuis le dossier :
   ```bash
   git remote add origin https://github.com/TON-PSEUDO/terrasso.git
   git branch -M main
   git push -u origin main
   ```
4. **Activer Pages.** Dans le dépôt : « Settings » > « Pages » > « Source » : **GitHub Actions**.
5. **(Optionnel) Prix partagés.** « Settings » > « Secrets and variables » > « Actions » > « New repository
   secret » : `VITE_SUPABASE_URL` et `VITE_SUPABASE_ANON_KEY` (mêmes valeurs que `.env.local`).
6. **Premier lancement.** Onglet « Actions » > « Données de la semaine et publication » > « Run workflow ».
   Compter 5 à 20 minutes selon la réactivité de l'IGN. L'app est ensuite en ligne sur
   `https://TON-PSEUDO.github.io/terrasso/`. Chaque `git push` sur `main` republie aussi l'app.
7. **Clé Google (si tu l'utilises).** Ajoute `https://TON-PSEUDO.github.io/*` dans les restrictions
   « Sites Web » de la clé.

## Lancer le précalcul sur ton Mac

```bash
npm run data:paris        # écrit public/data/paris/venues.json (ignoré par git)
npm run dev               # l'app utilise aussitôt ce fichier
```

Options : `--out dossier`, `--bbox sud,ouest,nord,est` pour un quartier seulement
(ex. `--bbox 48.85,2.33,48.87,2.37` pour un test rapide). À relancer quand tu veux rafraîchir les bars
et terrasses, une fois par semaine suffit.

## Si le workflow échoue

Ouvre l'exécution en rouge dans « Actions » : le journal indique l'étape. Les trois services publics
peuvent être momentanément saturés ; le script réessaie 4 fois chaque requête, et la version précédente
reste en ligne tant que la nouvelle publication n'a pas réussi. Les données d'une semaine ou deux restent
parfaitement utilisables : seuls les nouveaux bars ou terrasses manquent.

## Licences des données

OpenStreetMap et terrasses Ville de Paris : ODbL (attribution, partage à l'identique de la base dérivée).
BD TOPO IGN : Licence Ouverte Etalab 2.0. L'attribution est affichée en bas de la liste dans l'app.
