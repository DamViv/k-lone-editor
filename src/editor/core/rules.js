// CŒUR COMMUN DES ÉDITEURS : RÈGLES D'EXCLUSION (docs/ETUDE-EDITEUR.md §3 et §7.8).
// Un outil ou une valeur qui ferait REFUSER le niveau par le chargeur est grisé AVANT d'être choisi, avec sa raison.
// Le chargeur (src/core/loader.js) reste le juge final : ces règles ne font qu'éviter d'écrire un niveau invalide ;
// un refus qu'il ferait quand même est affiché tel quel (status.js).
// Pur : aucun DOM. Chaque règle est testée dans les deux sens (tests/editor-rules.test.js) : la combinaison grisée,
// forcée, est refusée par le chargeur ; la combinaison permise est acceptée.

import { px } from "../../core/constants.js";
import { DEFAULT_START_ON, padRests, stationsCanStart } from "../../core/loader.js";
import { OPTIONS, TOOLS, optionOf } from "./options.js";

const hasStations = (d) => d.stations !== undefined;
const multiRobots = (d) => d.stations !== undefined || d.squad !== undefined;     // comme le chargeur : squad ou stations
const has = (d, k) => d[k] !== undefined;
const list = (d, k) => (Array.isArray(d[k]) ? d[k] : []);
const portals = (d) => list(d, "traps").some((t) => t && t.type === "PORTAL");
const POWERABLE = Object.keys(DEFAULT_START_ON);
/** FIL PAR STATION : la station a-t-elle un fil (le sien, sinon celui du niveau) ? Comme le chargeur. */
const stationRoped = (d, s) => (s.tether !== undefined ? s.tether !== null : has(d, "tether"));
/** Au moins une station à fil (les refus du fil valent alors pour tout le niveau). */
const roped = (d) => list(d, "stations").some((s) => stationRoped(d, s));
/** GRAVITÉ PAR STATION (21/12/2026) : des stations au sol et au plafond dans le même niveau ? (comme le chargeur) */
const sense = (g) => (g === -1 ? -1 : 1);
const mixedStations = (d) => new Set(list(d, "stations").map((s) => sense(s.gravity))).size > 1;
/** INVERSEUR LOCAL : au moins un inverseur LOCAL dans le niveau. */
const localInverter = (d) => list(d, "traps").some((t) => t && t.type === "INVERTER" && t.params && t.params.scope === "LOCAL");
/** Les deux cas refusés avec le fil et les boucles (sens par corps : balancement et rejeu pas encore faits). */
const perBodySense = (d) => mixedStations(d) || localInverter(d);
/** DÉMARRAGE SANS ROBOT : le niveau pourrait-il encore commencer si la station `id` (ou la réserve) changeait ainsi ? (chargeur) */
const startsAfter = (d, id, patch, budget = d.budget) => stationsCanStart(list(d, "stations").map((s) => (s.id === id ? { ...s, ...patch } : s)), budget);

/** Gravité de chaque imprimante : stations, sinon départ + points de contrôle (1 si absente), comme le chargeur. */
function printers(d) {
  if (hasStations(d)) return list(d, "stations").map((s) => ({ kind: "station", id: s.id, gravity: s.gravity === undefined ? 1 : s.gravity }));
  return [{ kind: "entry", id: "entry", gravity: d.entry && d.entry.gravity !== undefined ? d.entry.gravity : 1 },
    ...list(d, "checkpoints").map((c) => ({ kind: "checkpoint", id: c.id, gravity: c.gravity === undefined ? 1 : c.gravity }))];
}
/** Une porte est-elle une trappe ? (orientation donnée, sinon selon la forme : plus large que haute) */
const isTrapdoor = (t) => (t.params && t.params.orient ? t.params.orient === "H" : !!t.rect && t.rect.w > t.rect.h);
/** Surface en face d'un inverseur, calculée EXACTEMENT comme le chargeur (unités 1/16 px, marge 2 px, blocs traversables ignorés). */
function inverterHasSurface(d, t, dir) {
  if (!t.rect) return false;
  const r = { x: px(t.rect.x), y: px(t.rect.y), w: px(t.rect.w), h: px(t.rect.h) }, cx = r.x + r.w / 2;
  return list(d, "terrain").some((b) => {
    if (b.ghost === true) return false;
    const tr = { x: px(b.x), y: px(b.y), w: px(b.w), h: px(b.h) };
    if (cx < tr.x || cx > tr.x + tr.w) return false;
    return dir === "UP" ? tr.y + tr.h <= r.y + px(2) : tr.y >= r.y + r.h - px(2);
  });
}

/** La pastille d'un inverseur REPOSE-t-elle sur un bloc (sol pour UP, plafond pour DOWN), EXACTEMENT comme le chargeur (2 px) ? */
export function inverterRests(d, t, dir) {
  return !!t.rect && padRests(list(d, "terrain").map(rectPx), rectPx(t.rect), dir === "UP");
}
/** Rectangle en 1/16 px (comme le chargeur). */
const rectPx = (b) => ({ x: px(b.x), y: px(b.y), w: px(b.w), h: px(b.h), ghost: b.ghost === true });

/**
 * Une règle : `on` = "tool" (ajouter l'élément ou le champ) ou "value" (choisir une valeur) ;
 * `blocked(doc, value, ctx)` vrai si le choix ferait refuser le niveau ; `reason` en français.
 * `ctx` : l'élément concerné ({ station }, { trap }, { printer: {kind, id} }…).
 */
const rule = (id, on, reason, blocked) => Object.freeze({ id, on, reason, blocked });

/** TOUTES les règles d'exclusion, par identifiant (cités par options.js). */
export const RULES = Object.freeze([
  // §3.2 Stations
  rule("stations-entry", "tool", "Niveau à stations : le départ est remplacé par les stations.", (d) => hasStations(d)),
  rule("stations-roster", "tool", "Niveau à stations : les corps proposés sont ceux des stations.", (d) => hasStations(d)),
  rule("stations-startChassis", "tool", "Niveau à stations : le premier robot est le robot pré-imprimé d'une station.", (d) => hasStations(d)),
  rule("stations-team", "tool", "Niveau à stations : pas d'équipe finie (la réserve la remplace).", (d) => hasStations(d)),
  rule("stations-squad", "tool", "Niveau à stations : les robots viennent des stations, pas de robot en veille.", (d) => hasStations(d)),
  rule("station-needs-no-entry", "tool", "Un niveau à départ unique n'a pas de station : retirez d'abord le départ, les corps, l'équipe et les robots en veille.",
    (d) => ["entry", "roster", "startChassis", "team", "squad"].some((k) => has(d, k))),
  rule("stations-max", "tool", "4 stations au plus.", (d) => list(d, "stations").length >= 4),
  rule("station-pre-body", "value", "Le robot pré-imprimé doit être un des corps de cette station.",
    (d, v, c) => v !== null && !(c.station && Array.isArray(c.station.bodies) && c.station.bodies.includes(v))),
  rule("station-pre-locked", "value", "Une station verrouillée par un point de contrôle ne peut pas avoir de robot pré-imprimé.",
    (d, v, c) => v !== null && c.station && c.station.unlock !== undefined),
  rule("station-start", "value", "Sans robot pré-imprimé, une impression doit être possible au départ (réserve > 0, une station non verrouillée avec un corps en stock).",
    (d, v, c) => v === null && c.station && !startsAfter(d, c.station.id, { pre: undefined })),
  rule("station-unlock", "value", "Verrou : il faut un point de contrôle existant, et une station sans robot pré-imprimé.",
    (d, v, c) => v !== null && (!list(d, "checkpoints").some((k) => k.id === v) || (c.station && c.station.pre !== undefined))),
  rule("station-unlock-start", "value", "Sans robot pré-imprimé, au moins une station doit rester ouverte au départ.",
    (d, v, c) => v !== null && c.station && !startsAfter(d, c.station.id, { unlock: v })),
  rule("budget-start", "value", "Sans robot pré-imprimé, la réserve doit permettre au moins une impression au départ.",
    (d, v) => hasStations(d) && Number.isInteger(v) && !startsAfter(d, null, {}, { ...(d.budget || {}), total: v })),
  rule("budget-needs-stations", "tool", "La réserve d'impressions n'existe qu'avec des stations.", (d) => !hasStations(d)),
  rule("budget-per-printed", "value", "Plafond par corps : seulement pour un corps qu'une station imprime.",
    (d, v) => !list(d, "stations").some((s) => Array.isArray(s.bodies) && s.bodies.includes(v))),
  // §3.3 Équipe
  rule("team-startChassis", "tool", "Une équipe fixe elle-même son premier robot : retirez d'abord le corps de départ.", (d) => has(d, "startChassis")),
  rule("startChassis-team", "value", "Avec une équipe, le premier robot est le premier de l'équipe : pas de corps de départ.", (d) => has(d, "team")),
  rule("team-body-roster", "value", "Ce corps n'est pas dans les corps proposés du niveau.", (d, v) => Array.isArray(d.roster) && !d.roster.includes(v)),
  rule("squad-max", "tool", "7 robots en veille au plus (8 robots en tout).", (d) => list(d, "squad").length >= 7),
  // §3.4 Vue
  rule("view-bounds", "value", "Vue fixe : au moins 160 × 90, dans la largeur du monde, et son bas sur le bas du monde (720).",
    (d, v) => !v || typeof v !== "object" || !(v.w >= 160 && v.h >= 90 && v.x >= 0 && v.x + v.w <= d.width && v.y + v.h === 720)),
  // §3.5 Robots en veille : un seul sens de gravité (un niveau à STATIONS peut mêler sol et plafond depuis le 21/12/2026)
  rule("gravity-same", "value", "Robots en veille : toutes les imprimantes ont la même gravité (un seul sens par niveau).",
    (d, v, c) => has(d, "squad") && !hasStations(d) && printers(d).some((p) => !(c.printer && p.kind === c.printer.kind && p.id === c.printer.id) && p.gravity !== v)),
  rule("station-gravity-mixed", "value", "Stations au sol et au plafond : pas encore avec le fil ni avec les boucles.",
    (d, v, c) => (roped(d) || has(d, "loops")) && list(d, "stations").some((s) => !(c.station && s.id === c.station.id) && sense(s.gravity) !== sense(v))),
  rule("tether-mixed", "tool", "Fil : pas encore avec des stations au sol et au plafond, ni avec un inverseur local.", (d) => perBodySense(d)),
  rule("loops-mixed", "tool", "Boucles : pas encore avec des stations au sol et au plafond, ni avec un inverseur local.", (d) => perBodySense(d)),
  rule("station-tether-mixed", "value", "Fil d'une station : pas encore avec des stations au sol et au plafond, ni avec un inverseur local.", (d, v) => v !== null && perBodySense(d)),
  // INVERSEUR LOCAL (21/12/2026) : seuls le robot qui le traverse et ce qu'il porte se retournent
  rule("inverter-local-robots", "value", "Inverseur local : il faut plusieurs robots (stations ou robots en veille) ; avec un seul robot, inverseur total.",
    (d, v) => v === "LOCAL" && !multiRobots(d)),
  rule("inverter-local-tether", "value", "Inverseur local : pas encore avec le fil.", (d, v) => v === "LOCAL" && roped(d)),
  rule("inverter-local-loops", "value", "Inverseur local : pas encore avec les boucles.", (d, v) => v === "LOCAL" && has(d, "loops")),
  // §3.6-3.7 Boucles et fil
  rule("loops-needs-robots", "tool", "Boucles : il faut plusieurs robots (stations ou robots en veille).", (d) => !multiRobots(d)),
  rule("loops-portals", "tool", "Boucles : impossibles avec des portails (un robot rejoué ne les traverse pas).", (d) => portals(d)),
  rule("loops-tether", "tool", "Boucles : impossibles avec le fil (au moins une station a un fil).", (d) => roped(d)),
  rule("portal-loops", "tool", "Portail : impossible avec les boucles.", (d) => has(d, "loops")),
  rule("portal-tether", "tool", "Portail : impossible avec le fil (il le couperait ; au moins une station a un fil).", (d) => roped(d)),
  rule("tether-needs-stations", "tool", "Fil : il faut des stations (le fil part de la station du robot).", (d) => !hasStations(d)),
  rule("tether-loops", "tool", "Fil : impossible avec les boucles.", (d) => has(d, "loops")),
  rule("tether-portals", "tool", "Fil : impossible avec des portails.", (d) => portals(d)),
  rule("tether-gravityEvents", "tool", "Fil : impossible avec une gravité programmée.", (d) => list(d, "gravityEvents").length > 0),
  rule("gravityEvents-tether", "tool", "Gravité programmée : impossible avec le fil.", (d) => roped(d)),
  rule("tether-all-free", "tool", "Fil du niveau : toutes les stations sont sans fil (null) ; donnez d'abord un fil à une station.",
    (d) => hasStations(d) && list(d, "stations").every((s) => s.tether === null)),
  // FIL PAR STATION (21/12/2026) : longueur propre (40 à 2000 px) ou null (pas de fil)
  rule("station-tether-loops", "value", "Fil d'une station : impossible avec les boucles.", (d, v) => v !== null && has(d, "loops")),
  rule("station-tether-portals", "value", "Fil d'une station : impossible avec des portails.", (d, v) => v !== null && portals(d)),
  rule("station-tether-gravityEvents", "value", "Fil d'une station : impossible avec une gravité programmée.", (d, v) => v !== null && list(d, "gravityEvents").length > 0),
  rule("station-tether-last", "value", "Le fil du niveau exige au moins une station à fil : retirez d'abord le fil du niveau.",
    (d, v, c) => v === null && has(d, "tether") && c.station && !list(d, "stations").some((s) => s.id !== c.station.id && stationRoped(d, s))),
  // §3.8 Pièges
  rule("door-closeFrom-trapdoor", "value", "Une trappe se règle avec le côté de son caisson, pas « du plafond / du sol ».",
    (d, v, c) => v !== null && !!c.trap && isTrapdoor(c.trap)),
  rule("portal-pair", "value", "Le partenaire doit être un AUTRE portail du niveau.",
    (d, v, c) => !(c.trap && v !== c.trap.id && list(d, "traps").some((t) => t.id === v && t.type === "PORTAL"))),
  rule("inverter-surface", "value", "Inverseur : aucune surface en face dans ce sens (il faut un bloc solide dans sa colonne).",
    (d, v, c) => !c.trap || !inverterHasSurface(d, c.trap, v)),
  rule("inverter-rests", "value", "Inverseur : la pastille doit reposer sur un bloc (sur le sol pour ↑, sous le plafond pour ↓), jamais flotter.",
    (d, v, c) => !c.trap || !inverterRests(d, c.trap, v)),
  rule("laser-pulse", "value", "Laser pulsé : il faut 0 < durée allumée < période.",
    (d, v) => !v || !(v.period > 0 && v.on > 0 && v.on < v.period)),
  // §3.9 Boutons
  rule("link-powerable", "value", "Un bouton ne commande qu'une porte, un laser, des pointes, un portail ou un inverseur.",
    (d, v) => !list(d, "traps").some((t) => t.id === v && POWERABLE.includes(t.type))),
  // §3.10 Nettoyeurs
  rule("janitor-target", "value", "Un JANITOR ne vise jamais le joueur (seul le WARDEN le peut).",
    (d, v, c) => typeof v === "string" && v.startsWith("PLAYER") && !(c.cleaner && c.cleaner.behavior === "WARDEN")),
  rule("cleaner-trigger", "value", "Activation par déclencheur : il faut un déclencheur existant.",
    (d, v, c) => v === "TRIGGER" && !list(d, "triggers").some((t) => t.id === (c.triggerId !== undefined ? c.triggerId : c.cleaner && c.cleaner.activation && c.cleaner.activation.triggerId))),
  // §3.11 Imprimantes
  rule("printers-max", "tool", "5 imprimantes au plus : le départ et 4 points de contrôle.", (d) => !hasStations(d) && list(d, "checkpoints").length >= 4),
]);

const RULE_BY_ID = new Map(RULES.map((r) => [r.id, r]));
/** Règle par identifiant (undefined si inconnue). */
export const ruleOf = (id) => RULE_BY_ID.get(id);

/**
 * Peut-on AJOUTER cet élément ou ce champ ? (outil de la palette, ou clé d'option comme "loops", "budget")
 * @param {Object} doc Niveau.
 * @param {string} what Identifiant d'outil (options.js TOOLS) ou clé d'option.
 * @returns {{ok:boolean, reasons:string[]}}
 */
export function toolState(doc, what) {
  const tool = TOOLS.find((t) => t.id === what);
  const opt = optionOf(tool ? tool.option : what);
  const reasons = [];
  for (const id of opt ? opt.rules : []) {
    const r = RULE_BY_ID.get(id);
    if (r && r.on === "tool" && r.blocked(doc, undefined, {})) reasons.push(r.reason);
  }
  return { ok: reasons.length === 0, reasons };
}

/**
 * Peut-on CHOISIR cette valeur pour cette option ? Domaine de la table (options.js), puis règles de combinaison.
 * `null` = retirer le champ (seules les règles de combinaison s'appliquent).
 * @param {Object} doc Niveau.
 * @param {string} key Clé d'option (options.js).
 * @param {*} value
 * @param {Object} [ctx] Élément concerné : { station }, { trap }, { cleaner, triggerId }, { printer: {kind, id} }.
 * @returns {{ok:boolean, reasons:string[]}}
 */
export function valueState(doc, key, value, ctx = {}) {
  const opt = optionOf(key);
  const reasons = [];
  if (!opt) return { ok: false, reasons: [`Option inconnue : ${key}.`] };
  if (value !== null && !opt.values.ok(value)) reasons.push(`${opt.label} : valeur permise ${opt.values.text}.`);
  for (const id of opt.rules) {
    const r = RULE_BY_ID.get(id);
    if (r && r.on === "value" && r.blocked(doc, value, ctx)) reasons.push(r.reason);
  }
  return { ok: reasons.length === 0, reasons };
}

/** Identifiants des règles citées par la table des options (pour vérifier qu'aucune n'est orpheline). */
export const citedRuleIds = () => [...new Set(OPTIONS.flatMap((o) => o.rules))];
