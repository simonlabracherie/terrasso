import { useEffect, useState } from "react";
import { adminSignIn, adminSignOut, approvePhoto, currentEmail, deletePhoto, fetchPendingPhotos, type Photo } from "../lib/backend";

interface Props {
  isAdmin: boolean;
  syncOn: boolean;
  onAdminChange: (on: boolean) => void;
}

/** Mode admin : connexion au compte administrateur, puis validation des photos en attente. */
export default function AdminCard(p: Props) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [me, setMe] = useState<string | null>(null);
  const [pending, setPending] = useState<Photo[] | null>(null);

  const reload = () =>
    fetchPendingPhotos()
      .then(setPending)
      .catch((e) => setMsg((e as Error).message));

  useEffect(() => {
    if (!p.isAdmin) return;
    currentEmail().then(setMe);
    reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.isAdmin]);

  if (!p.syncOn) return <p className="small muted">Connexion admin indisponible : synchronisation hors ligne.</p>;

  if (!p.isAdmin)
    return (
      <form
        className="admin-login"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setMsg(null);
          try {
            const ok = await adminSignIn(email, password);
            if (!ok) setMsg("Connecté, mais ce compte ne figure pas dans la table admins.");
            p.onAdminChange(ok);
          } catch (err) {
            setMsg(`Connexion refusée : ${(err as Error).message}`);
          } finally {
            setBusy(false);
          }
        }}
      >
        <h3>Connexion admin</h3>
        <input type="email" autoComplete="username" placeholder="E-mail" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <input
          type="password"
          autoComplete="current-password"
          placeholder="Mot de passe"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
        <button className="btn wide" disabled={busy}>
          {busy ? "Connexion…" : "Se connecter"}
        </button>
        {msg && <p className="small">{msg}</p>}
      </form>
    );

  const act = async (ph: Photo, ok: boolean) => {
    setBusy(true);
    try {
      await (ok ? approvePhoto(ph) : deletePhoto(ph));
      setPending((l) => (l ?? []).filter((x) => x.id !== ph.id));
    } catch (e) {
      setMsg(`${ok ? "Validation" : "Refus"} impossible : ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="admin">
      <p className="small">
        Connecté en admin{me ? ` (${me})` : ""} ·{" "}
        <button
          className="linklike"
          onClick={async () => {
            await adminSignOut();
            p.onAdminChange(false);
          }}
        >
          Se déconnecter
        </button>
      </p>
      <h3>Photos à valider ({pending?.length ?? "…"})</h3>
      {pending && pending.length === 0 && <p className="small muted">Aucune photo en attente.</p>}
      <ul className="pending">
        {(pending ?? []).map((ph) => (
          <li key={ph.id}>
            <a href={ph.url} target="_blank" rel="noreferrer">
              <img src={ph.url} alt={`Photo proposée pour ${ph.venueName}`} loading="lazy" />
            </a>
            <div>
              <strong>{ph.venueName}</strong>
              <span className="small muted">{new Date(ph.createdAt).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}</span>
              <div className="row">
                <button className="btn" disabled={busy} onClick={() => act(ph, true)}>
                  Accepter
                </button>
                <button className="btn ghost" disabled={busy} onClick={() => act(ph, false)}>
                  Refuser
                </button>
              </div>
            </div>
          </li>
        ))}
      </ul>
      {msg && <p className="small">{msg}</p>}
    </div>
  );
}
