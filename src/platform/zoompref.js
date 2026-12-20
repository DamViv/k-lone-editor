// Préférence de ZOOM du joueur dans les niveaux à VUE FIXE (accessibilité : qui a besoin de plus gros robots ne rezoome pas à chaque niveau).
// Une NOUVELLE clé, à elle seule : les clés historiques (neon-sacrifice:v1, neon-sacrifice:custom:v1) et la clé orpheline prefs:v1 ne
// sont jamais lues ni écrites ici. Un niveau SANS vue fixe ne touche pas non plus à cette clé (c'est app.js qui n'appelle que pour eux).

/** Clé de sauvegarde du cran de zoom (0 = vue fixe, 1 = x1,5, 2 = x2 ; voir render/camera.js, VIEW_STEPS). */
export const ZOOM_KEY = "neon-sacrifice:zoom:v1";

/**
 * @param {{getItem:(k:string)=>string|null, setItem:(k:string,v:string)=>void}|null} storage
 * @returns {{read:()=>number, write:(step:number)=>void}}
 */
export function createZoomPref(storage) {
  return {
    /** Cran mémorisé (0 si rien, illisible ou stockage absent). */
    read() {
      try {
        const v = storage && storage.getItem(ZOOM_KEY);
        const step = v ? JSON.parse(v).step : 0;
        return Number.isInteger(step) && step >= 0 && step <= 2 ? step : 0;
      } catch (_) { return 0; }
    },
    /** Mémorise le cran (ignoré s'il n'est pas 0, 1 ou 2, ou si le stockage refuse). */
    write(step) {
      if (!(Number.isInteger(step) && step >= 0 && step <= 2)) return;
      try { if (storage) storage.setItem(ZOOM_KEY, JSON.stringify({ step })); } catch (_) { /* stockage refusé : tant pis */ }
    },
  };
}
