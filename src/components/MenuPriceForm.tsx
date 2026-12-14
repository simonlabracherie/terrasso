import { useState } from "react";
import type { CommunityMenu } from "../lib/backend";
import type { MenuPrice } from "../lib/types";
import { fmtPrice } from "./format";

interface Props {
  menu?: MenuPrice;
  community?: CommunityMenu;
  syncOn: boolean;
  onSave: (m: MenuPrice | null) => Promise<void>;
}

/** Mêmes bornes que la table menu_prices. */
const MIN = 3;
const MAX = 500;

/** Prix du menu (midi et soir), affiché pour les restaurants. */
export default function MenuPriceForm(p: Props) {
  const [lunch, setLunch] = useState(p.menu?.lunch?.toString() ?? "");
  const [dinner, setDinner] = useState(p.menu?.dinner?.toString() ?? "");
  const [msg, setMsg] = useState<string | null>(null);

  const save = async () => {
    setMsg(null);
    const values = [lunch, dinner].map((s) => (s.trim() ? Number(s.trim().replace(",", ".")) : undefined));
    if (values.some((n) => n !== undefined && !(n >= MIN && n <= MAX))) {
      setMsg(`Indique un prix entre ${MIN} et ${MAX} €.`);
      return;
    }
    const [l, d] = values;
    if (l === undefined && d === undefined) {
      await p.onSave(null);
      setMsg("Prix effacé.");
      return;
    }
    try {
      await p.onSave({ lunch: l, dinner: d, updatedAt: new Date().toISOString() });
      setMsg(p.syncOn ? "Merci, prix partagé avec la communauté." : "Enregistré sur cet appareil.");
    } catch (e) {
      setMsg(`Enregistré ici, mais pas partagé : ${(e as Error).message}`);
    }
  };

  const c = p.community;
  return (
    <section>
      <h3>Prix du menu</h3>
      <div className="row">
        <label>
          Midi (€)
          <input inputMode="decimal" value={lunch} onChange={(e) => setLunch(e.target.value)} placeholder="ex. 18" />
        </label>
        <label>
          Soir (€)
          <input inputMode="decimal" value={dinner} onChange={(e) => setDinner(e.target.value)} placeholder="ex. 32" />
        </label>
      </div>
      <button className="btn wide" onClick={save}>{p.syncOn ? "Enregistrer et partager" : "Enregistrer"}</button>
      {msg && <p className="small">{msg}</p>}
      {c && (
        <p className="small">
          Communauté :{" "}
          <strong>
            {[c.lunch != null && `${fmtPrice(c.lunch)} le midi`, c.dinner != null && `${fmtPrice(c.dinner)} le soir`].filter(Boolean).join(", ")}
          </strong>{" "}
          · médiane de {c.n} saisie{c.n > 1 ? "s" : ""} · dernière le {new Date(c.last).toLocaleDateString("fr-FR")}
        </p>
      )}
      {p.menu && <p className="small muted">Ta saisie du {new Date(p.menu.updatedAt).toLocaleDateString("fr-FR")}</p>}
    </section>
  );
}
