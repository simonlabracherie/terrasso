import { useState } from "react";
import type { Observation } from "../lib/validation";
import { OBS_LABEL, observationsCSV, validationStats } from "../lib/validation";

interface Props {
  observations: Observation[];
  onDelete: (id: string) => void;
}

const pct = (x: number | null) => (x == null ? "—" : `${Math.round(x * 100)} %`);

export default function ValidationPanel({ observations, onDelete }: Props) {
  const s = validationStats(observations);
  const [copied, setCopied] = useState(false);

  const download = () => {
    const blob = new Blob([observationsCSV(observations)], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `terrasso-observations-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <section>
      <h2>Vérifications terrain</h2>
      {observations.length === 0 ? (
        <p className="small muted">
          Aucune observation. Sur place, ouvre la fiche du bar en mode « Maintenant » et indique ce que tu vois : Soleil,
          Mi-ombre ou Ombre.
        </p>
      ) : (
        <>
          <p>
            <strong>{pct(s.accuracy)}</strong> de bonnes prédictions sur {s.n} observations nettes
            {s.partial ? ` (+ ${s.partial} mi-ombre, dont ${s.partialOk} cohérentes avec une part prédite de 25 à 75 %)` : ""}.
          </p>
          <table className="cm">
            <thead>
              <tr>
                <th>Prédit \ Vu</th>
                <th>Soleil</th>
                <th>Ombre</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th>Soleil</th>
                <td className="ok">{s.cm.sunSun}</td>
                <td className="ko">{s.cm.sunShade}</td>
              </tr>
              <tr>
                <th>Ombre</th>
                <td className="ko">{s.cm.shadeSun}</td>
                <td className="ok">{s.cm.shadeShade}</td>
              </tr>
            </tbody>
          </table>
          <p className="small muted">
            Faux soleil {pct(s.falseSun)} (obstacle manquant : arbre, immeuble sous-estimé) · faux ombre {pct(s.falseShade)}{" "}
            (immeuble surestimé, terrasse mal placée).
          </p>
          {s.byHeightSource.length > 1 && (
            <p className="small">
              Par source des hauteurs : {s.byHeightSource.map((g) => `${g.k} ${pct(g.acc)} (n=${g.n})`).join(" · ")}
            </p>
          )}
          {s.byTerraceSource.length > 1 && (
            <p className="small">
              Par géométrie : {s.byTerraceSource.map((g) => `${g.k === "paris" ? "terrasse Ville" : "point du bar"} ${pct(g.acc)} (n=${g.n})`).join(" · ")}
            </p>
          )}
          <div className="row wrap">
            <button onClick={download}>Télécharger le CSV</button>
            <button
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(observationsCSV(observations));
                  setCopied(true);
                } catch {
                  setCopied(false);
                }
              }}
            >
              {copied ? "Copié" : "Copier le CSV"}
            </button>
          </div>
          <details>
            <summary className="small">Dernières observations</summary>
            <ul className="obs">
              {[...observations].reverse().slice(0, 30).map((o) => (
                <li key={o.id} className="small">
                  {new Date(o.observedAt).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })} · {o.venueName} · prédit{" "}
                  {o.predicted === "sun" ? "soleil" : o.predicted === "shade" ? "ombre" : o.predicted} · vu {OBS_LABEL[o.observed].toLowerCase()}
                  <button className="ghost" onClick={() => onDelete(o.id)} aria-label="Supprimer l'observation">✕</button>
                </li>
              ))}
            </ul>
          </details>
        </>
      )}
    </section>
  );
}
