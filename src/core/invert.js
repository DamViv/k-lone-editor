// INVERSION DE GRAVITÉ EN COURS DE PARTIE dans les niveaux à PLUSIEURS robots (étape G3, 19/12/2026, docs/ETUDE-GRAVITE-PORTAILS.md
// §9 b) : un seul sens de gravité pour tout le niveau ; l'inverseur (à la fin du passage du robot contrôlé) ou le piège GRAVITY_FLIP
// retourne TOUT le niveau d'un coup. Ce module applique ce qui doit l'accompagner. Un niveau à un seul robot n'est pas concerné.
import { cancelRec, stopLoop } from "./loops.js";

/**
 * Juste APRÈS le changement de `state.gravityDir` (niveaux à plusieurs robots seulement) :
 *  - un enregistrement en cours est ANNULÉ (raison "GRAVITY") et toute boucle en rejeu S'ARRÊTE (le robot redevient normal et tombe) :
 *    les positions enregistrées l'ont été dans l'autre sens de gravité ;
 *  - un corps FIGÉ par son fil ou qui se BALANCE (robot ou carcasse) est LIBÉRÉ : il tombe dans le nouveau sens et son fil le
 *    rattrape (mêmes règles, avec le signe) ; son accroche et ses coins enroulés ne changent pas ;
 *  - les robots perdent leur appui (recalculé au tick suivant avec le nouveau signe) ; les vitesses sont gardées.
 * @param {Object} state
 * @param {Object[]} events
 */
export function afterGravityChange(state, events) {
  if (!state.others) return;
  cancelRec(state, events, "GRAVITY");
  for (const r of state.others) if (r.loop) stopLoop(state, r, events);
  for (const b of [state.robot, ...state.others, ...state.carcasses]) {
    if (!b) continue;
    const carcass = state.carcasses.includes(b);
    if (b.hung || b.swing) {
      delete b.hung; delete b.swing;
      if (carcass) delete b.vx;                                         // une carcasse n'a de vitesse horizontale que pendant un arc
      events.push({ type: "ropeReleased", tick: state.tick, id: b.id, carcass });
    }
    if (!carcass) { b.onGround = false; b.coyoteTicks = 0; }
  }
}
