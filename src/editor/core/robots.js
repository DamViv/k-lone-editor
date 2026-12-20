// CŒUR COMMUN DE L'ÉDITEUR, étape 4d (20/12/2026) : ROBOTS ET STATIONS. Opérations PURES sur le texte du niveau (aucun DOM) :
// mode de départ (départ unique ↔ stations), stations, réserve, corps proposés, corps de départ, équipe finie, robots en veille,
// points de contrôle, gravité des imprimantes, carcasses au plus.
// Les exclusions viennent de la table des options et des règles (options.js, rules.js : toolState / valueState) ; ce fichier
// n'ajoute que les contraintes de STRUCTURE du chargeur (nombre d'éléments, doublons, champ requis), avec leur raison.
// Chaque opération renvoie un NOUVEAU niveau (ou {doc, ref}) ; une impossibilité lève EditError avec la raison en français.

import { EditError, ROBOT_SIZE } from "./edit.js";
import { toolState, valueState } from "./rules.js";
import { CHASSIS_IDS } from "./options.js";
import { TEAM_MAX, STATIONS_MAX } from "../../core/constants.js";
import { CHASSIS } from "../../core/chassis.js";

const clone = (o) => JSON.parse(JSON.stringify(o));
const fail = (m) => { throw new EditError(m); };
const list = (d, k) => (Array.isArray(d[k]) ? d[k] : []);
/** Échoue avec les raisons d'un état {ok, reasons} de rules.js. */
const need = (st) => { if (!st.ok) fail(st.reasons.join(" ")); };
const nextId = (items, prefix) => { const used = new Set(items.map((e) => e && e.id)); for (let n = 1; ; n++) if (!used.has(prefix + n)) return prefix + n; };
const isChassis = (c) => CHASSIS_IDS.includes(c);

/** Noms affichés des corps : ceux du jeu (core/chassis.js). */
export const CHASSIS_LABELS = Object.freeze(Object.fromEntries(CHASSIS_IDS.map((c) => [c, CHASSIS[c].label])));
/** Taille d'un point de contrôle posé par l'éditeur (zone de passage) : comme la sortie. */
export const CHECKPOINT_SIZE = Object.freeze({ w: 40, h: 80 });
/** Réserve donnée à un niveau qui passe aux stations. */
export const DEFAULT_BUDGET = 3;

// ---------------------------------------------------------------- mode de départ

/**
 * Mode de départ du niveau.
 * @param {Object} doc
 * @returns {"SINGLE"|"STATIONS"}
 */
export const startMode = (doc) => (doc.stations !== undefined ? "STATIONS" : "SINGLE");

/**
 * Passage d'un mode de départ à l'autre : nouveau niveau ET liste de ce qui est RETIRÉ (à montrer avant de confirmer).
 * Les champs des deux modes ne sont jamais écrits ensemble.
 *  - vers STATIONS : départ, corps proposés, corps de départ, équipe et robots en veille retirés ; une station à la place du
 *    départ (corps de départ, pré-imprimé), réserve de DEFAULT_BUDGET ;
 *  - vers SINGLE : stations et réserve retirées ; départ à la place de la première station, corps proposés = ceux des stations.
 * La gravité du départ passe à la station (et inversement).
 * @param {Object} doc
 * @param {"SINGLE"|"STATIONS"} mode
 * @returns {{doc:Object, removed:string[]}}
 */
export function switchStartMode(doc, mode) {
  if (mode !== "SINGLE" && mode !== "STATIONS") fail(`Mode de départ inconnu : ${mode}.`);
  if (mode === startMode(doc)) return { doc, removed: [] };
  const n = clone(doc), removed = [];
  if (mode === "STATIONS") {
    const roster = Array.isArray(n.roster) && n.roster.length ? n.roster.filter(isChassis) : ["RUNNER"];
    const first = isChassis(n.startChassis) ? n.startChassis : n.team && Array.isArray(n.team.bodies) && isChassis(n.team.bodies[0]) ? n.team.bodies[0] : roster[0] || "RUNNER";
    const at = n.entry && typeof n.entry.x === "number" ? n.entry : { x: 60, y: 600 };
    const gravity = n.entry && n.entry.gravity === -1 ? -1 : undefined;
    if (n.entry !== undefined) removed.push("le départ");
    if (n.roster !== undefined) removed.push("les corps proposés");
    if (n.startChassis !== undefined) removed.push("le corps de départ");
    if (n.team !== undefined) removed.push("l'équipe finie");
    if (n.squad !== undefined) removed.push(`${list(n, "squad").length} robot(s) en veille`);
    for (const k of ["entry", "roster", "startChassis", "team", "squad"]) delete n[k];
    n.stations = [{ id: "s1", x: at.x, y: at.y, bodies: [first], pre: first, ...(gravity ? { gravity } : {}) }];
    n.budget = { total: DEFAULT_BUDGET };
  } else {
    const st = list(n, "stations"), s0 = st[0] || { x: 60, y: 600 };
    const roster = [...new Set(st.flatMap((s) => (Array.isArray(s.bodies) ? s.bodies : [])).filter(isChassis))];
    removed.push(`${st.length} station(s)`);
    if (n.budget !== undefined) removed.push("la réserve");
    delete n.stations; delete n.budget;
    n.entry = { x: s0.x, y: s0.y, ...(s0.gravity === -1 ? { gravity: -1 } : {}) };
    if (roster.length && !(roster.length === 1 && roster[0] === "RUNNER")) n.roster = roster;
  }
  return { doc: n, removed };
}

// ---------------------------------------------------------------- stations

const findStation = (doc, id) => { const s = list(doc, "stations").find((x) => x.id === id); if (!s) fail(`Station « ${id} » introuvable.`); return s; };

/**
 * Ajoute une station (coin haut-gauche de sa case de robot en x, y). Corps : COUREUR, sans robot pré-imprimé (sauf la première).
 * @returns {{doc:Object, ref:Object}}
 */
export function addStation(doc, x, y) {
  need(toolState(doc, "station"));
  const n = clone(doc), st = list(n, "stations"), first = st.length === 0;
  const g = st.length && st[0].gravity === -1 ? -1 : undefined;            // un seul sens (règle gravity-same)
  const s = { id: nextId(st, "s"), x, y, bodies: ["RUNNER"], ...(first ? { pre: "RUNNER" } : {}), ...(g ? { gravity: g } : {}) };
  n.stations = [...st, s];
  if (first && n.budget === undefined) n.budget = { total: DEFAULT_BUDGET };
  return { doc: n, ref: { kind: "station", id: s.id } };
}

/**
 * Peut-on ajouter (on = true) ou retirer ce corps d'une station ? Structure du chargeur : 1 à 4 corps distincts ; le corps
 * pré-imprimé reste dans la liste ; un plafond de réserve garde au moins une station qui imprime son corps.
 * @returns {{ok:boolean, reasons:string[]}}
 */
export function stationBodyState(doc, id, chassis, on) {
  const s = findStation(doc, id), bodies = Array.isArray(s.bodies) ? s.bodies : [], reasons = [];
  if (!isChassis(chassis)) reasons.push(`Corps inconnu : ${chassis}.`);
  else if (on) { if (bodies.includes(chassis)) reasons.push("Ce corps est déjà proposé."); else if (bodies.length >= 4) reasons.push("4 corps au plus par station."); }
  else {
    if (!bodies.includes(chassis)) reasons.push("Ce corps n'est pas proposé.");
    else if (bodies.length <= 1) reasons.push("Une station propose au moins un corps.");
    else if (s.pre === chassis) reasons.push("C'est le robot pré-imprimé : choisissez-en un autre d'abord.");
    else if (doc.budget && doc.budget.per && doc.budget.per[chassis] !== undefined && !list(doc, "stations").some((o) => o.id !== id && Array.isArray(o.bodies) && o.bodies.includes(chassis))) reasons.push("Ce corps a un plafond de réserve : retirez d'abord le plafond.");
  }
  return { ok: reasons.length === 0, reasons };
}

/** Ajoute ou retire un corps d'une station. @returns {Object} nouveau niveau */
export function setStationBody(doc, id, chassis, on) {
  need(stationBodyState(doc, id, chassis, on));
  const n = clone(doc), s = findStation(n, id);
  s.bodies = on ? [...s.bodies, chassis] : s.bodies.filter((b) => b !== chassis);
  return n;
}

/** Robot pré-imprimé d'une station (null : aucun). Règles station-pre-*. @returns {Object} nouveau niveau */
export function setStationPre(doc, id, chassis) {
  const s0 = findStation(doc, id);
  need(valueState(doc, "station.pre", chassis, { station: s0 }));
  const n = clone(doc), s = findStation(n, id);
  if (chassis === null) delete s.pre; else s.pre = chassis;
  return n;
}

/** Verrou d'une station (id d'un point de contrôle, null : aucun). Règle station-unlock. @returns {Object} nouveau niveau */
export function setStationUnlock(doc, id, cp) {
  const s0 = findStation(doc, id);
  need(valueState(doc, "station.unlock", cp, { station: s0 }));
  const n = clone(doc), s = findStation(n, id);
  if (cp === null) delete s.unlock; else s.unlock = cp;
  return n;
}

// ---------------------------------------------------------------- réserve

/** Réserve totale (0 à 99). @returns {Object} nouveau niveau */
export function setBudgetTotal(doc, total) {
  need(toolState(doc, "budget"));
  need(valueState(doc, "budget.total", total));
  const n = clone(doc);
  n.budget = { ...(n.budget || {}), total };
  return n;
}

/**
 * Plafond d'un corps dans la réserve (entier ≥ 0, au plus la réserve totale ; null : retirer le plafond). Règle budget-per-printed.
 * @returns {Object} nouveau niveau
 */
export function setBudgetPer(doc, chassis, cap) {
  need(toolState(doc, "budget"));
  if (cap !== null) {
    need(valueState(doc, "budget.per", chassis));
    if (!Number.isInteger(cap) || cap < 0 || cap > 99) fail("Plafond : un entier de 0 à 99.");
  }
  const n = clone(doc);
  n.budget = n.budget ? { ...n.budget } : { total: DEFAULT_BUDGET };
  const per = { ...(n.budget.per || {}) };
  if (cap === null) delete per[chassis]; else per[chassis] = cap;
  if (Object.keys(per).length) n.budget.per = per; else delete n.budget.per;
  return n;
}

// ---------------------------------------------------------------- départ unique : corps, corps de départ, équipe

/** Corps proposés effectifs, comme le chargeur : roster, sinon les corps de l'équipe, sinon COUREUR seul. */
export const rosterOf = (doc) => (Array.isArray(doc.roster) && doc.roster.length ? doc.roster
  : doc.team && Array.isArray(doc.team.bodies) && doc.team.bodies.length ? [...new Set(doc.team.bodies)] : ["RUNNER"]);

/**
 * Peut-on ajouter ou retirer ce corps des corps proposés ? Liste non vide ; le corps de départ et ceux de l'équipe y restent.
 * Règle stations-roster (niveau à stations).
 * @returns {{ok:boolean, reasons:string[]}}
 */
export function rosterBodyState(doc, chassis, on) {
  const reasons = [...toolState(doc, "roster").reasons], r = rosterOf(doc);
  if (!isChassis(chassis)) reasons.push(`Corps inconnu : ${chassis}.`);
  else if (on) { if (r.includes(chassis)) reasons.push("Ce corps est déjà proposé."); }
  else if (!r.includes(chassis)) reasons.push("Ce corps n'est pas proposé.");
  else if (r.length <= 1) reasons.push("Il faut au moins un corps proposé.");
  else if (doc.startChassis === chassis) reasons.push("C'est le corps de départ : changez-le d'abord.");
  else if (doc.team && Array.isArray(doc.team.bodies) && doc.team.bodies.includes(chassis)) reasons.push("Ce corps est dans l'équipe : retirez-le d'abord de l'équipe.");
  return { ok: reasons.length === 0, reasons };
}

/** Ajoute ou retire un corps proposé. COUREUR seul = champ absent (défaut du chargeur). @returns {Object} nouveau niveau */
export function setRosterBody(doc, chassis, on) {
  need(rosterBodyState(doc, chassis, on));
  const n = clone(doc), r = on ? [...rosterOf(doc), chassis] : rosterOf(doc).filter((c) => c !== chassis);
  n.roster = r;
  return n;
}

/** Corps de départ (null : le premier des corps proposés). Règles stations-startChassis, startChassis-team. @returns {Object} nouveau niveau */
export function setStartChassis(doc, chassis) {
  if (chassis !== null) {
    need(toolState(doc, "startChassis"));
    need(valueState(doc, "startChassis", chassis));
    if (!rosterOf(doc).includes(chassis)) fail("Le corps de départ doit être un des corps proposés.");
  }
  const n = clone(doc);
  if (chassis === null) delete n.startChassis; else n.startChassis = chassis;
  return n;
}

/**
 * Peut-on choisir ce corps de départ (null : le premier proposé) ? Règles stations-startChassis et startChassis-team ; un corps
 * absent des corps proposés est permis : chooseStartChassis l'y ajoute.
 * @returns {{ok:boolean, reasons:string[]}}
 */
export function startChassisState(doc, chassis) {
  if (chassis === null) return { ok: true, reasons: [] };
  const a = toolState(doc, "startChassis"), b = valueState(doc, "startChassis", chassis), reasons = [...a.reasons, ...b.reasons];
  if (!isChassis(chassis)) reasons.push(`Corps inconnu : ${chassis}.`);
  return { ok: reasons.length === 0, reasons };
}

/**
 * Corps de départ choisi depuis le Départ : ajoute d'abord le corps aux corps proposés s'il n'y est pas, puis le fixe.
 * @param {Object} doc
 * @param {string|null} chassis
 * @returns {Object} nouveau niveau
 */
export function chooseStartChassis(doc, chassis) {
  need(startChassisState(doc, chassis));
  const d = chassis !== null && !rosterOf(doc).includes(chassis) ? setRosterBody(doc, chassis, true) : doc;
  return setStartChassis(d, chassis);
}

/**
 * Équipe finie : {mode:"ORDERED"|"FREE", bodies:[1 à 8 corps proposés]} ou null (retirer : vies illimitées).
 * Règles stations-team, team-startChassis (pour l'ajouter), team-body-roster (chaque corps).
 * @returns {Object} nouveau niveau
 */
export function setTeam(doc, team) {
  const n = clone(doc);
  if (team === null) { delete n.team; return n; }
  if (doc.team === undefined) need(toolState(doc, "team"));
  need(valueState(doc, "team.mode", team && team.mode));
  const bodies = team && Array.isArray(team.bodies) ? team.bodies : [];
  if (bodies.length < 1 || bodies.length > TEAM_MAX) fail(`Équipe : de 1 à ${TEAM_MAX} robots.`);
  for (const b of bodies) need(valueState(doc, "team.body", b));
  n.team = { mode: team.mode, bodies: bodies.slice() };
  return n;
}

// ---------------------------------------------------------------- robots en veille

/** Ajoute un robot en veille (coin haut-gauche de sa case en x, y). Règles stations-squad, squad-max. @returns {{doc:Object, ref:Object}} */
export function addSquad(doc, x, y, chassis = "RUNNER") {
  need(toolState(doc, "squad"));
  if (!isChassis(chassis)) fail(`Corps inconnu : ${chassis}.`);
  const n = clone(doc);
  n.squad = [...list(n, "squad"), { chassis, x, y }];
  return { doc: n, ref: { kind: "squad", i: n.squad.length - 1 } };
}

/** Corps d'un robot en veille. @returns {Object} nouveau niveau */
export function setSquadChassis(doc, i, chassis) {
  if (!list(doc, "squad")[i]) fail("Robot en veille introuvable.");
  if (!isChassis(chassis)) fail(`Corps inconnu : ${chassis}.`);
  const n = clone(doc);
  n.squad[i].chassis = chassis;
  return n;
}

// ---------------------------------------------------------------- points de contrôle

/** Ajoute un point de contrôle (zone 40 × 80, coin haut-gauche en x, y ; robot réimprimé au pied de la zone). Règle printers-max. */
export function addCheckpoint(doc, x, y) {
  need(toolState(doc, "checkpoint"));
  const n = clone(doc), cps = list(n, "checkpoints"), g = levelGravity(doc) === -1 ? -1 : undefined;
  const c = { id: nextId(cps, "cp"), rect: { x, y, ...CHECKPOINT_SIZE }, spawn: { x: x + (CHECKPOINT_SIZE.w - ROBOT_SIZE.w) / 2, y: y + CHECKPOINT_SIZE.h - ROBOT_SIZE.h }, ...(g ? { gravity: g } : {}) };
  n.checkpoints = [...cps, c];
  return { doc: n, ref: { kind: "checkpoint", id: c.id } };
}

// ---------------------------------------------------------------- gravité des imprimantes

/** Imprimantes du niveau qui portent une gravité : départ, points de contrôle, stations. */
const printersOf = (d) => [...(d.entry ? [d.entry] : []), ...list(d, "checkpoints"), ...list(d, "stations")].filter((p) => p && typeof p === "object");

/**
 * Gravité des imprimantes : 1 (normale), −1 (inversée) ou "MIXED" (sens différents : permis seulement avec un seul robot).
 * @param {Object} doc
 * @returns {1|-1|"MIXED"}
 */
export function levelGravity(doc) {
  const gs = [...new Set(printersOf(doc).map((p) => (p.gravity === -1 ? -1 : 1)))];
  return gs.length > 1 ? "MIXED" : gs[0] || 1;
}

/** Le niveau a-t-il plusieurs robots (stations ou robots en veille) ? Un seul sens de gravité est alors permis. */
export const hasManyRobots = (doc) => doc.stations !== undefined || doc.squad !== undefined;

/**
 * Donne la MÊME gravité à toutes les imprimantes (1 : champ retiré, −1 : écrit). Règle gravity-same respectée par construction.
 * @param {Object} doc
 * @param {1|-1} g
 * @returns {Object} nouveau niveau
 */
export function setLevelGravity(doc, g) {
  if (g !== 1 && g !== -1) fail("Gravité : 1 (normale) ou −1 (inversée).");
  const n = clone(doc);
  for (const p of printersOf(n)) { if (g === -1) p.gravity = -1; else delete p.gravity; }
  return n;
}

// ---------------------------------------------------------------- carcasses

/** Carcasses au plus (1 à 12). @returns {Object} nouveau niveau */
export function setMaxCarcasses(doc, v) {
  need(valueState(doc, "maxCarcasses", v));
  return { ...clone(doc), maxCarcasses: v };
}

export { STATIONS_MAX, TEAM_MAX };
