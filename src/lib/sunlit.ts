import type { BBox } from "./overpass";

/**
 * Zones au soleil au sol : la zone calculée, moins les ombres portées des bâtiments.
 * On les dessine sur un canvas (remplissage jaune, puis ombres « gommées »), ce qui évite
 * de calculer l'union géométrique de centaines d'ombres qui se chevauchent.
 */
export interface Sunlit {
  /** Zone où les ombres sont calculées : rien n'est dessiné au-delà. */
  box: BBox;
  /** Ombres portées, anneaux [lat, lng]. */
  shadows: [number, number][][];
  /** Soleil au-dessus de l'horizon. Sinon, aucune zone au soleil. */
  sunUp: boolean;
}

const mercY = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));

/** Taille du canvas : environ 2 px par mètre, plafonnée pour la mémoire des téléphones. */
export function canvasSize(box: BBox, maxSide = 2048): { w: number; h: number } {
  const midLat = ((box.south + box.north) / 2) * (Math.PI / 180);
  const wm = (box.east - box.west) * 111_320 * Math.cos(midLat);
  const hm = (box.north - box.south) * 110_540;
  const k = Math.min(2, maxSide / Math.max(wm, hm, 1));
  return { w: Math.max(1, Math.round(wm * k)), h: Math.max(1, Math.round(hm * k)) };
}

/** Projection [lat, lng] vers les pixels du canvas, en Mercator comme la carte. */
export function projector(box: BBox, w: number, h: number) {
  const yN = mercY(box.north);
  const yS = mercY(box.south);
  return (lat: number, lng: number): [number, number] => [
    ((lng - box.west) / (box.east - box.west)) * w,
    ((yN - mercY(lat)) / (yN - yS)) * h,
  ];
}

/** Dessine les zones au soleil (jaune opaque ; l'opacité se règle sur la couche de la carte). */
export function drawSunlit(canvas: HTMLCanvasElement, s: Sunlit, color = "#ffc21a") {
  const { w, h } = canvasSize(s.box);
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext("2d")!;
  g.clearRect(0, 0, w, h);
  if (!s.sunUp) return;
  g.fillStyle = color;
  g.fillRect(0, 0, w, h);
  g.globalCompositeOperation = "destination-out";
  g.fillStyle = "#000";
  const proj = projector(s.box, w, h);
  // Une ombre à la fois : deux ombres qui se chevauchent restent gommées, quel que soit leur sens.
  for (const ring of s.shadows) {
    g.beginPath();
    ring.forEach(([la, ln], i) => {
      const [x, y] = proj(la, ln);
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    });
    g.closePath();
    g.fill();
  }
  g.globalCompositeOperation = "source-over";
}

/** Coins de l'image pour la carte : nord-ouest, nord-est, sud-est, sud-ouest, en [lng, lat]. */
export const imageCorners = (b: BBox): [[number, number], [number, number], [number, number], [number, number]] => [
  [b.west, b.north],
  [b.east, b.north],
  [b.east, b.south],
  [b.west, b.south],
];
