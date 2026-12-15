/**
 * Réduction d'une photo avant l'envoi : 1280 px au plus sur le grand côté, JPEG, moins de 1 Mo.
 * Le passage par un canvas retire aussi les métadonnées (position GPS, appareil).
 */
export const PHOTO_MAX_SIDE = 1280;
export const PHOTO_MAX_BYTES = 1024 * 1024;

export function fitSize(w: number, h: number, max = PHOTO_MAX_SIDE): { w: number; h: number } {
  const k = Math.min(1, max / Math.max(w, h));
  return { w: Math.round(w * k), h: Math.round(h * k) };
}

export async function shrinkPhoto(file: Blob): Promise<Blob> {
  const img = await createImageBitmap(file, { imageOrientation: "from-image" });
  let { w, h } = fitSize(img.width, img.height);
  for (let attempt = 0; attempt < 4; attempt++) {
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    canvas.getContext("2d")!.drawImage(img, 0, 0, w, h);
    for (const q of [0.82, 0.7, 0.55]) {
      const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", q));
      if (blob && blob.size <= PHOTO_MAX_BYTES) {
        img.close();
        return blob;
      }
    }
    w = Math.round(w * 0.75);
    h = Math.round(h * 0.75);
  }
  img.close();
  throw new Error("photo trop lourde, même réduite");
}
