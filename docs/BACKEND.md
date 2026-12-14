# Activer le backend (Supabase, gratuit)

Sans backend, Terrasso garde tout dans le navigateur. Avec, les prix de la bière deviennent communautaires
(médiane ramenée à 50 cl), et favoris et observations terrain sont sauvegardés côté serveur.

Compter 10 minutes.

1. **Créer le projet.** Sur supabase.com, crée un compte, puis « New project ». Choisis la région
   « West EU (Paris) » et note le mot de passe de la base (il ne sert pas à l'app).
2. **Créer les tables.** Dans le projet : « SQL Editor » > « New query », colle tout le contenu de
   `supabase/migrations/001_init.sql`, puis « Run ». Recommence avec `002_menu_prices.sql` (prix des menus).
   Les scripts sont rejouables sans risque.
3. **Activer la connexion anonyme.** « Authentication » > « Sign In / Providers » : active
   « Allow anonymous sign-ins ». Chaque navigateur reçoit un compte invisible, sans email ni mot de passe.
4. **Récupérer les clés.** « Project Settings » > « API » (ou « Data API ») : copie « Project URL » et la clé
   « anon / public ». N'utilise jamais la clé « service_role » dans l'app.
5. **Brancher l'app.** Dans le dossier `terrasso`, copie `.env.example` en `.env.local` et remplace les deux
   valeurs. Arrête l'app (Ctrl+C) et relance `npm run dev` : le badge en haut passe de « Local » à « Synchro ».

## Ce que fait la base

| Table / vue | Contenu | Qui lit | Qui écrit |
|---|---|---|---|
| `beer_prices` | chaque prix saisi (pinte, happy hour, volume) | tout le monde | l'auteur, 1 prix par lieu toutes les 6 h |
| `venue_prices` (vue) | médiane 120 jours ramenée à 50 cl, nombre de prix | tout le monde | — |
| `menu_prices` | chaque menu de restaurant saisi (midi, soir) | tout le monde | l'auteur, 1 saisie par lieu toutes les 6 h |
| `venue_menus` (vue) | médianes 120 jours, midi et soir | tout le monde | personne |
| `favorites` | favoris | l'utilisateur seul | l'utilisateur seul |
| `observations` | vérifications terrain soleil/ombre | l'auteur seul | l'auteur seul |

Les règles sont appliquées par Postgres (Row Level Security), pas par l'app : une clé « anon » volée ne
permet ni d'écrire au nom d'un autre, ni de lire ses favoris. Prix hors de 0,5 à 30 € refusés.

## Exporter les observations de tous les utilisateurs

Dans « SQL Editor » (qui contourne les règles d'accès, réservé à toi) :

```sql
select * from observations order by observed_at;
```

puis « Download CSV », et `Rscript docs/validation.R fichier.csv`.

## Limites connues

- Compte anonyme : changer de navigateur ou vider ses données crée un nouveau compte. Étape suivante :
  proposer de lier un email (`supabase.auth.updateUser({ email })`) pour retrouver ses favoris partout.
- Les identifiants de lieux viennent des tuiles (nom + position arrondie). Si un bar change de nom dans OSM,
  ses prix ne le suivent pas. Le serveur nocturne prévu dans `ARCHITECTURE.md` stabilisera les identifiants.
