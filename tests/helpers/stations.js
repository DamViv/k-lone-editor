// Aides des tests des STATIONS d'impression : un petit niveau plat, construit à la demande.
import { buildLevel } from "../../src/core/loader.js";

/**
 * Niveau d'essai à stations : sol plat (y 640), murs, sortie lointaine. `over` remplace / complète les champs.
 * Par défaut : station A (COUREUR pré-imprimé, dédiée) à x 40 ; station B universelle (COUREUR, PLANEUR) à x 200 ; budget 2.
 * @param {Object} [over]
 * @returns {Object} JSON du niveau (non construit)
 */
export function stationJson(over = {}) {
  return {
    id: "essai-stations-test", width: 1280, seed: 7,
    stations: [
      { id: "A", x: 40, y: 600, bodies: ["RUNNER"], pre: "RUNNER" },
      { id: "B", x: 200, y: 600, bodies: ["RUNNER", "ATTRACTOR"] },
    ],
    budget: { total: 2 },
    exit: { x: 1200, y: 560, w: 40, h: 80 },
    terrain: [{ x: 0, y: 640, w: 1280, h: 80 }, { x: 0, y: 0, w: 20, h: 640 }, { x: 1260, y: 0, w: 20, h: 640 }],
    ...over,
  };
}
/** Construit le niveau d'essai (voir stationJson). */
export const stationLevel = (over) => buildLevel(stationJson(over));
