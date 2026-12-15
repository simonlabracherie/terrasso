import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { deletePhoto, fetchPhotos, submitPhoto, type Photo } from "../lib/backend";
import { shrinkPhoto } from "../lib/photo";
import type { Venue } from "../lib/types";

interface Props {
  venue: Pick<Venue, "id" | "name" | "lat" | "lng">;
  syncOn: boolean;
  isAdmin: boolean;
}

/** Photos d'un lieu : galerie, envoi, agrandissement. Chargées seulement à l'ouverture de la fiche. */
export default function PhotoGallery(p: Props) {
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [open, setOpen] = useState<Photo | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const reload = () =>
    fetchPhotos(p.venue.id)
      .then(setPhotos)
      .catch(() => setPhotos([]));

  useEffect(() => {
    if (p.syncOn) reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.venue.id, p.syncOn, p.isAdmin]);

  if (!p.syncOn) return null;

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true);
    setMsg(null);
    try {
      const jpeg = await shrinkPhoto(f);
      await submitPhoto(p.venue, jpeg, p.isAdmin);
      setMsg(p.isAdmin ? "Photo publiée." : "Merci ! Ta photo sera visible après validation.");
      await reload();
    } catch (e) {
      setMsg(`Envoi impossible : ${(e as Error).message}`);
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const remove = async (ph: Photo) => {
    if (!confirm(ph.status === "approved" ? "Supprimer cette photo pour tout le monde ?" : "Retirer cette photo ?")) return;
    try {
      await deletePhoto(ph);
      setOpen(null);
      await reload();
    } catch (e) {
      setMsg(`Suppression impossible : ${(e as Error).message}`);
    }
  };

  return (
    <section>
      <h3>Photos</h3>
      {photos.length > 0 && (
        <div className="photos">
          {photos.map((ph) => (
            <button key={ph.id} className="photo" onClick={() => setOpen(ph)} aria-label="Agrandir la photo">
              <img src={ph.url} alt={`Photo de ${p.venue.name}`} loading="lazy" />
              {ph.status === "pending" && <span className="photo-tag">En attente</span>}
            </button>
          ))}
        </div>
      )}
      <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => onFile(e.target.files?.[0])} />
      <button className="btn wide" disabled={busy} onClick={() => fileRef.current?.click()}>
        {busy ? "Envoi…" : "Ajouter une photo"}
      </button>
      {!p.isAdmin && <p className="small muted">Photo prise par toi, sans visage reconnaissable. Publiée après validation.</p>}
      {msg && <p className="small">{msg}</p>}

      {open &&
        createPortal(
        <div className="lightbox" role="dialog" aria-label="Photo" onClick={() => setOpen(null)}>
          <img src={open.url} alt={`Photo de ${p.venue.name}`} />
          <div className="lightbox-bar" onClick={(e) => e.stopPropagation()}>
            {open.status === "pending" && <span className="photo-tag">En attente de validation</span>}
            {(p.isAdmin || (open.mine && open.status === "pending")) && (
              <button className="btn ghost" onClick={() => remove(open)}>
                Supprimer
              </button>
            )}
            <button className="btn" onClick={() => setOpen(null)}>
              Fermer
            </button>
          </div>
        </div>,
          document.body,
        )}
    </section>
  );
}
