// GRAVITÉ INVERSÉE (étape G2, 19/12/2026) : MONDE RETOURNÉ pour le dessin des niveaux à plusieurs robots.
// Quand la gravité du niveau est inversée, les repères (chevron, « Zzz », poids, boucles), les robots en veille, les carcasses et les
// fils se dessinent avec le code habituel (pensé « tête en haut ») dans une COPIE retournée verticalement de l'état et du niveau,
// sous une transformation miroir du canvas : chaque élément se retrouve exactement du côté libre (vers le nouveau « haut »).
// Lecture seule : rien n'est écrit dans l'état ; la copie est refaite à chaque image.
import { LOGICAL_H, ROBOT_H } from "../core/constants.js";
import { dirOf } from "../core/sense.js";

const H16 = LOGICAL_H * 16;

/**
 * Le niveau est-il à plusieurs robots ET à l'envers en ce moment ? (un niveau à un seul robot garde son dessin d'avant)
 * @param {Object} state
 * @returns {boolean}
 */
export const upsideDown = (state) => !!(state && state.others && state.gravityDir < 0);

const flipRect = (r) => ({ ...r, y: H16 - r.y - r.h });
/** Corps retourné : y miroir, vitesse verticale opposée, trajet de boucle et sens d'enroulement du fil retournés. */
function flipBody(b) {
  if (!b) return b;
  const o = { ...b, y: H16 - b.y - b.h, vy: -(b.vy || 0) };
  if (b.loop) o.loop = { ...b.loop, p: b.loop.p.map((v, i) => (i % 2 ? H16 - v - b.h : v)) };
  if (b.wrap) o.wrap = b.wrap.map((w) => (w.length === 3 ? w.slice() : [w[0], -w[1]]));   // un miroir inverse le sens de rotation (un relais de portail reste tel quel)
  return o;
}

/**
 * Copie retournée de l'état (gravité normale) : mêmes corps (mêmes numéros), positions en miroir. Les objets ne sont PAS ceux de
 * l'état : on compare les corps par leur numéro.
 * @param {Object} state
 * @returns {Object}
 */
export function flipState(state) {
  return { ...state, gravityDir: -state.gravityDir, robot: flipBody(state.robot), others: state.others && state.others.map(flipBody), carcasses: state.carcasses.map(flipBody) };
}

/**
 * Copie retournée du niveau : décor, stations (case de 40 px), imprimantes (gravité opposée), sortie, fil (mêmes coins, même ordre).
 * @param {Object} level
 * @returns {Object}
 */
export function flipLevel(level) {
  const spawn = (p) => ({ ...p, y: H16 - p.y - ROBOT_H });
  return {
    ...level,
    terrain: level.terrain.map(flipRect),
    exit: flipRect(level.exit),
    ...(level.stations ? { stations: level.stations.map((s) => ({ ...s, spawn: spawn(s.spawn) })) } : {}),
    printers: (level.printers || []).map((p) => ({ ...p, spawn: spawn(p.spawn), gravity: -(p.gravity || 1) })),
    ...(level.tether ? { tether: { ...level.tether, rects: level.tether.rects.map(flipRect), corners: level.tether.corners.map((c) => ({ x: c.x, y: H16 - c.y })) } } : {}),
  };
}

/**
 * Dessine `draw(state, level)` dans le monde retourné si le niveau est à l'envers, sinon tel quel.
 * @param {CanvasRenderingContext2D} ctx repère : px du monde
 * @param {Object} state
 * @param {Object} level
 * @param {(state:Object, level:Object) => void} draw
 */
export function inGravityFrame(ctx, state, level, draw) {
  if (mixedSenses(state)) {                                              // SENS PAR CORPS : deux passes, chaque corps dans le repère de SON sens
    draw(sensePart(state, false), level, false);
    ctx.save(); ctx.translate(0, LOGICAL_H); ctx.scale(1, -1);
    try { draw(flipState(sensePart(state, true)), flipLevel(level), true); } finally { ctx.restore(); }
    return;
  }
  if (!upsideDown(state)) { draw(state, level, false); return; }
  ctx.save(); ctx.translate(0, LOGICAL_H); ctx.scale(1, -1);
  try { draw(flipState(state), flipLevel(level), true); } finally { ctx.restore(); }   // 3e argument : dessin retourné (textes, « Zzz »)
}

/**
 * SENS PAR CORPS (inverseur local, stations au plafond) : un corps au moins porte `inv` ? (sinon le dessin d'avant, inchangé)
 * @param {Object} state
 * @returns {boolean}
 */
export function mixedSenses(state) {
  if (!state || !state.others) return false;
  return [state.robot, ...state.others, ...state.carcasses].some((b) => b && b.inv);
}

/**
 * Copie de l'état réduite aux corps « tête en bas » (`up` vrai : leur sens est vers le plafond) ou « tête en haut ». Les repères
 * (chevron, « Zzz ») d'un corps ne voient que les corps de son sens : deux corps opposés ne se portent jamais.
 * @param {Object} state
 * @param {boolean} up
 * @returns {Object}
 */
export function sensePart(state, up) {
  const keep = (b) => !!b && (dirOf(state, b) < 0) === up;
  return { ...state, robot: keep(state.robot) ? state.robot : null, others: state.others.filter(keep), carcasses: state.carcasses.filter(keep) };
}

// (21/12/2026) PLUS AUCUN BANDEAU d'annonce du retournement (inverseur ou GRAVITY_FLIP tiré par un Nettoyeur) : choix de
// conception de l'utilisateur. Une option d'accessibilité « annonce avant l'inversion », désactivée par défaut, pourra être
// ajoutée plus tard (docs/ETUDE-GRAVITE-PORTAILS.md §11). Le moteur garde ses délais (40 ticks de montée, 60 ticks d'annonce).
