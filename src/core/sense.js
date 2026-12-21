// SENS PAR CORPS (inverseur local et gravité par station, 21/12/2026, docs/ETUDE-INVERSEUR-LOCAL.md §1) :
// `state.gravityDir` reste le sens du NIVEAU (retourné par l'inverseur total et par GRAVITY_FLIP). Un corps (robot, robot en veille,
// carcasse) qui porte `inv: true` est à l'OPPOSÉ du niveau. Absent = il suit le niveau : un niveau sans inverseur local ni stations
// de sens différents n'a jamais ce champ, donc son état et ses hashes ne changent pas.

/**
 * Sens réel d'un corps : 1 (vers le bas) ou -1 (vers le haut).
 * @param {{gravityDir:number}} state
 * @param {{inv?:boolean}|null} body
 * @returns {1|-1}
 */
export const dirOf = (state, body) => (body && body.inv ? -state.gravityDir : state.gravityDir);

/**
 * Sens d'un robot imprimé à la station n°i : celui du niveau si la station a le même sens que la station de référence
 * (`level.gravityBase`, celle du premier robot), l'opposé sinon. Ainsi l'inverseur total, qui retourne le niveau, garde l'écart.
 * @param {{gravityDir:number}} state
 * @param {Object} level
 * @param {number} i
 * @returns {1|-1}
 */
export const stationDir = (state, level, i) => ((level.printers[i].gravity || 1) === (level.gravityBase || 1) ? state.gravityDir : -state.gravityDir);

/**
 * Donne au corps le sens `dir` : `inv` écrit seulement s'il est opposé au niveau (absent sinon).
 * @param {{gravityDir:number}} state
 * @param {Object} body modifié en place
 * @param {1|-1} dir
 */
export function setDir(state, body, dir) { if (dir === state.gravityDir) delete body.inv; else body.inv = true; }
