import { useEffect, useMemo, useRef, useState } from "react";
import AdminCard from "./AdminCard";
import { DEFAULT_BUILDING_HEIGHT, isAdmin, setAdmin } from "../lib/admin";
import { installPrompt, isIOS, isStandalone, onInstallChange, promptInstall } from "../lib/install";
import type { SavedList, Venue } from "../lib/types";
import { VenueMatcher, parseTakeoutCSV, parseTakeoutJSON } from "../lib/takeout";
import type { UserData } from "../lib/storage";
import { exportUserData } from "../lib/storage";
import ValidationPanel from "./ValidationPanel";
import { CloseIcon } from "./Icons";
import { DAILY_GOOGLE_LIMIT, googleCallsToday } from "../lib/google";

interface Props {
  data: UserData;
  venues: Venue[];
  activeListId: string | null;
  onClose: () => void;
  onAddLists: (l: SavedList[]) => void;
  onRemoveList: (id: string) => void;
  onActivate: (id: string | null) => void;
  onSettings: (s: Partial<UserData["settings"]>) => void;
  onLocate: (lat: number, lng: number) => void;
  onDeleteObservation: (id: string) => void;
  sync: "local" | "connecting" | "on" | "error";
  syncError: string | null;
  isAdmin: boolean;
  onAdminChange: (on: boolean) => void;
}

/** « Installer l'app » : bouton quand le navigateur le permet, sinon la marche à suivre. */
function InstallCard() {
  const [, refresh] = useState(0);
  useEffect(() => onInstallChange(() => refresh((x) => x + 1)), []);
  const [msg, setMsg] = useState<string | null>(null);
  if (isStandalone()) return null;
  return (
    <>
      <h2>Installer l'app</h2>
      {installPrompt() ? (
        <>
          <p className="small">Ajoute Terrasso à ton écran d'accueil : elle s'ouvre en plein écran, comme une application.</p>
          <button onClick={async () => setMsg((await promptInstall()) ? "Installée." : null)}>Installer Terrasso</button>
        </>
      ) : isIOS() ? (
        <p className="small">
          Dans Safari, touche le bouton <strong>Partager</strong> (carré avec une flèche), puis <strong>Sur l'écran d'accueil</strong>.
        </p>
      ) : (
        <p className="small">
          Sur Android ou dans Chrome : menu <strong>⋮</strong> puis <strong>Installer l'application</strong>. Sur Mac avec Safari :{" "}
          <strong>Fichier</strong> puis <strong>Ajouter au Dock</strong>.
        </p>
      )}
      {msg && <p className="small">{msg}</p>}
    </>
  );
}

export default function ListsPanel(p: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [key, setKey] = useState(p.data.settings.googleApiKey ?? "");
  const [copied, setCopied] = useState(false);
  const [admin, setAdminState] = useState(isAdmin);
  const taps = useRef({ n: 0, t: 0 });
  // Geste caché : 7 touches rapides sur « Réglages » activent ou retirent le mode admin.
  const onSettingsTitle = () => {
    const now = Date.now();
    taps.current = { n: now - taps.current.t < 600 ? taps.current.n + 1 : 1, t: now };
    if (taps.current.n < 7) return;
    taps.current.n = 0;
    if (admin) p.onSettings({ defaultBuildingHeight: DEFAULT_BUILDING_HEIGHT });
    setAdmin(!admin);
    setAdminState(!admin);
  };
  const matcher = useMemo(() => new VenueMatcher(p.venues), [p.venues]);

  const onFiles = async (files: FileList | null) => {
    if (!files) return;
    const out: SavedList[] = [];
    const errors: string[] = [];
    for (const f of Array.from(files)) {
      try {
        const text = await f.text();
        const l = /\.(json|geojson)$/i.test(f.name) ? parseTakeoutJSON(f.name, text) : parseTakeoutCSV(f.name, text);
        if (l.items.length) out.push(l);
        else errors.push(`${f.name} : aucun lieu`);
      } catch (e) {
        errors.push(`${f.name} : ${(e as Error).message}`);
      }
    }
    p.onAddLists(out);
    setMsg(`${out.length} liste(s) importée(s)${errors.length ? ". " + errors.join(" ; ") : ""}`);
    if (fileRef.current) fileRef.current.value = "";
  };

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label="Listes et réglages">
      <div className="modal-card">
        <div className="detail-head">
          <h2>Listes Google Maps</h2>
          <button className="icon-btn" onClick={p.onClose} aria-label="Fermer"><CloseIcon /></button>
        </div>
        <p className="small">
          Google n'expose pas d'API pour les listes enregistrées. Exporte-les via{" "}
          <a href="https://takeout.google.com/settings/takeout" target="_blank" rel="noreferrer">Google Takeout</a> en
          cochant « Enregistré » (un CSV par liste) et « Maps (vos adresses) » (<code>Saved Places.json</code>), puis
          dépose les fichiers ici. Les lieux sont rapprochés des établissements OSM chargés sur la carte.
        </p>
        <input ref={fileRef} type="file" multiple accept=".csv,.json,.geojson" onChange={(e) => onFiles(e.target.files)} />
        {msg && <p className="small">{msg}</p>}

        <ul className="lists">
          {p.data.lists.map((l) => {
            const matched = l.items.filter((it) => matcher.match(it)).length;
            const located = l.items.filter((it) => it.lat != null).length;
            const first = l.items.find((it) => it.lat != null);
            return (
              <li key={l.id} className={p.activeListId === l.id ? "active" : ""}>
                <div>
                  <strong>{l.name}</strong>
                  <div className="small muted">
                    {l.items.length} lieux · {matched} reconnus dans la zone chargée · {located} géolocalisés
                  </div>
                </div>
                <div className="row">
                  <button onClick={() => p.onActivate(p.activeListId === l.id ? null : l.id)}>
                    {p.activeListId === l.id ? "Retirer le filtre" : "Filtrer"}
                  </button>
                  {first && <button onClick={() => p.onLocate(first.lat!, first.lng!)}>Aller</button>}
                  <button className="ghost" onClick={() => p.onRemoveList(l.id)} aria-label={`Supprimer ${l.name}`}>
                    Supprimer
                  </button>
                </div>
              </li>
            );
          })}
          {p.data.lists.length === 0 && <li className="muted">Aucune liste importée.</li>}
        </ul>

        <ValidationPanel observations={p.data.observations} onDelete={p.onDeleteObservation} />

        <InstallCard />

        <h2 onClick={onSettingsTitle}>Réglages{admin ? " (admin)" : ""}</h2>
        <p className="small">
          Synchronisation :{" "}
          {p.sync === "on"
            ? "connectée (prix communautaires, favoris et observations partagés entre tes appareils via le compte anonyme de ce navigateur)"
            : p.sync === "local"
              ? "désactivée, tout reste sur cet appareil (voir docs/BACKEND.md pour l'activer)"
              : p.sync === "connecting"
                ? "connexion…"
                : `erreur : ${p.syncError ?? "inconnue"}`}
        </p>
        <label className="block">
          Clé API Google Maps (optionnelle, pour les notes)
          <input
            type="password"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            onBlur={() => p.onSettings({ googleApiKey: key.trim() || undefined })}
            placeholder="AIza…"
            autoComplete="off"
          />
        </label>
        <p className="small muted">
          Stockée uniquement dans ce navigateur. Restreins-la par référent HTTP et active « Places API (New) » et « Maps
          JavaScript API ». Plafond : {DAILY_GOOGLE_LIMIT} notes par jour sur ce navigateur ({googleCallsToday()} utilisées
          aujourd'hui), soit moins que les 1 000 gratuites par mois.
        </p>
        {admin && (
          <>
            <label className="block">
              Hauteur par défaut d'un bâtiment sans tag (m) : {p.data.settings.defaultBuildingHeight}
              <input
                type="range"
                min={6}
                max={30}
                step={1}
                value={p.data.settings.defaultBuildingHeight}
                onChange={(e) => p.onSettings({ defaultBuildingHeight: Number(e.target.value) })}
              />
            </label>
            <p className="small muted">Pour les immeubles dont OpenStreetMap ne connaît ni la hauteur ni les étages.</p>
            <AdminCard isAdmin={p.isAdmin} syncOn={p.sync === "on"} onAdminChange={p.onAdminChange} />
          </>
        )}
        <button
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(exportUserData(p.data));
              setCopied(true);
            } catch {
              setCopied(false);
            }
          }}
        >
          {copied ? "Copié" : "Copier mes données (JSON)"}
        </button>
      </div>
    </div>
  );
}
