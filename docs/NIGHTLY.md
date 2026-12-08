# Serveur nocturne et publication

Chaque nuit, GitHub exécute `scripts/build-paris.ts` puis publie l'app et ses données sur GitHub Pages.

```
1. Overpass      tous les bars, pubs, cafés, restaurants de Paris (une requête : horaires, cuisine, site)
2. Ville de Paris toutes les autorisations de terrasses
3. Rattachement   terrasse ↔ établissement ; enseignes sans établissement OSM → lieu « Autre »
4. IGN BD TOPO    bâtiments et hauteurs mesurées autour des terrasses (cellules de 0,01°)
5. Soleil         rectangle de chaque terrasse, journée par pas de 10 min, pour aujourd'hui + 2 jours
→ dist/data/paris/venues.json, sun-AAAA-MM-JJ.json (≈ 1 à 2 Mo compressés au total)
```

L'app lit ces fichiers au démarrage : aucun appel à Overpass, à l'IGN ni à la Ville, et le soleil est
disponible immédiatement. Hors de Paris, pour un autre jour que les 3 précalculés, ou si les fichiers
manquent, elle retombe sur le calcul dans le navigateur.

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
6. **Premier lancement.** Onglet « Actions » > « Données de nuit et publication » > « Run workflow ».
   Compter 5 à 20 minutes selon la réactivité de l'IGN. L'app est ensuite en ligne sur
   `https://TON-PSEUDO.github.io/terrasso/`, puis remise à jour chaque nuit vers 2h30.
7. **Clé Google (si tu l'utilises).** Ajoute `https://TON-PSEUDO.github.io/*` dans les restrictions
   « Sites Web » de la clé.

## Lancer le précalcul sur ton Mac

```bash
npm run data:paris        # écrit public/data/paris/ (ignoré par git)
npm run dev               # l'app utilise aussitôt ces fichiers
```

Options : `--days 3` (jours précalculés), `--out dossier`, `--bbox sud,ouest,nord,est` pour un quartier
seulement (ex. `--bbox 48.85,2.33,48.87,2.37` pour un test rapide).

## Si le workflow échoue

Ouvre l'exécution en rouge dans « Actions » : le journal indique l'étape. Les trois services publics
peuvent être momentanément saturés ; le script réessaie 4 fois chaque requête, et l'app de la veille reste
en ligne tant que la nouvelle publication n'a pas réussi. Les données de la veille ne couvrent alors pas le
jour courant : l'app calcule ce jour-là dans le navigateur, plus lentement.

## Licences des données

OpenStreetMap et terrasses Ville de Paris : ODbL (attribution, partage à l'identique de la base dérivée).
BD TOPO IGN : Licence Ouverte Etalab 2.0. L'attribution est affichée en bas de la liste dans l'app.
