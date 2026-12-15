/**
 * Mode admin local : affiche les réglages avancés (hauteur par défaut des bâtiments).
 * Il s'active sur un appareil en ouvrant le site avec ?admin=1 (retrait : ?admin=0), ou en touchant
 * 7 fois de suite le titre « Réglages » (utile dans l'app installée sur iPhone, sans barre d'adresse).
 * Ce n'est pas une protection : il masque seulement le réglage et le formulaire de connexion admin.
 * Le vrai droit admin (validation des photos) vient de la table admins de Supabase.
 */
const KEY = "terrasso:admin";
export const DEFAULT_BUILDING_HEIGHT = 18;

export function isAdmin(): boolean {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

export function setAdmin(on: boolean) {
  try {
    if (on) localStorage.setItem(KEY, "1");
    else localStorage.removeItem(KEY);
  } catch {
    /* mode privé : on ignore */
  }
}

/** Lit ?admin=1 ou ?admin=0 dans l'adresse, mémorise le choix et nettoie l'adresse. */
export function setupAdmin() {
  try {
    const url = new URL(window.location.href);
    const v = url.searchParams.get("admin");
    if (v === null) return;
    setAdmin(v === "1");
    url.searchParams.delete("admin");
    window.history.replaceState(null, "", url.toString());
  } catch {
    /* mode privé : on ignore */
  }
}
