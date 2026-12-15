/*
 * Service worker de Terrasso : l'app se rouvre vite et fonctionne sans réseau avec les dernières données vues.
 *
 *  - pages : réseau d'abord (toujours la dernière version publiée), copie locale si hors ligne ;
 *  - assets/ (fichiers nommés par leur contenu, donc immuables) : copie locale d'abord ;
 *  - data/ (précalcul hebdomadaire) : réseau d'abord, copie locale si hors ligne ;
 *  - icônes et manifeste : copie locale, rafraîchie en arrière-plan.
 * Les autres sites (carte, météo, Supabase, open data, Google) ne passent pas par ici : ils demandent du réseau.
 */
const CACHE = "terrasso-v1";

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("terrasso-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

const put = (req, res) => {
  if (res.ok && res.type === "basic") {
    const copy = res.clone();
    caches.open(CACHE).then((c) => c.put(req, copy));
  }
  return res;
};

const networkFirst = (req, fallback) =>
  fetch(req)
    .then((res) => put(req, res))
    .catch(() => caches.match(req).then((hit) => hit ?? (fallback ? caches.match(fallback) : undefined)).then((hit) => hit ?? Response.error()));

const cacheFirst = (req) => caches.match(req).then((hit) => hit ?? fetch(req).then((res) => put(req, res)));

const staleWhileRevalidate = (req) =>
  caches.match(req).then((hit) => {
    const fresh = fetch(req)
      .then((res) => put(req, res))
      .catch(() => hit);
    return hit ?? fresh;
  });

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const scope = new URL(self.registration.scope).pathname;
  const path = url.pathname.startsWith(scope) ? url.pathname.slice(scope.length) : url.pathname;

  if (req.mode === "navigate") e.respondWith(networkFirst(req, scope));
  else if (path.startsWith("assets/")) e.respondWith(cacheFirst(req));
  else if (path.startsWith("data/")) e.respondWith(networkFirst(req));
  else if (path.startsWith("icons/") || path === "manifest.webmanifest") e.respondWith(staleWhileRevalidate(req));
});
