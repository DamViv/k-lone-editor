// LevelLoader : transforme un niveau JSON (format "chunk", en PIXELS, lisible par un humain
// ou une IA) en objet Level (en unités 1/16 px, prêt pour la simulation).
// Pur : reçoit un objet déjà parsé (la lecture du fichier se fait dans platform/ ou tools/).
// Le MVP et le futur générateur (section 6) utilisent ce MÊME format.
//
// Format (voir levels/mvp-01.json). Tout est en pixels ; vitesses en px/tick.
//  id, version, width, seed?, entry{x,y,checkpoint?{x,y}}, exit{x,y,w,h}, terrain[{x,y,w,h}],
//  traps[{id,type:"SPIKES"|"CRUMBLE"|"LASER"|"GRAVITY_FLIP"|"DOOR",rect?,params?}]
//    (LASER params : emitter "TOP"|"BOTTOM"|"LEFT"|"RIGHT", warnTicks, durationTicks, pulse{period,on,offset?,warnTicks?}),
//  triggers[{id,rect,trapIds[]}], plates[{id,rect,trapIds[]}] (plaques de pression : portes, lasers, pointes),
//  checkpoints[{id,rect,spawn{x,y}}], purgeZones[{id,rect,dissolveDelayTicks?}],
//  cleaners[{id,behavior,home{x,y},w?,h?,speed?,detectionRadius?,cleanDurationTicks?,
//            targetPriority?,spawnSafeRadius?,activation?,moveAxis?,firesTriggers?}],
//  roster ["RUNNER","SHIELD","ATTRACTOR"], startChassis, maxCarcasses (défaut 3), team? {mode:"ORDERED"|"FREE", bodies[1..8]} (équipe finie), view? {x,y,w,h} (vue fixe, px ; bas = 720), squad? [{chassis,x,y}] (robots vivants en veille),
//  stations? [{id,x,y,bodies[1..4],pre?,unlock?}] + budget {total, per?{chassis:n}} (STATIONS d'impression, docs/ETUDE-STATIONS.md ; remplacent entry, roster, team, squad),
//  loops? {maxTicks?} (BOUCLES REC / REPLAY, docs/ETUDE-BOUCLES.md : un seul robot permis, REC y est refusé ; maxTicks de 30 à 600, 180 par défaut),
//  tether? {length} (FIL, docs/ETUDE-FIL.md : exige stations ; refuse la gravité programmée ; boucles permises ; un portail est un relais du fil ; length en px de 40 à 2000),
//  plates[].minMass (plaque lourde), traps[DOOR].params.powerMode "ANY"|"ALL", traps[LASER].params.always,
//  gravityEvents (réservé, section 6), tags, difficulty, sacrificesRequired, maxDurationS, declaredSolution.

import { px, ROBOT_W, ROBOT_H, DEFAULT_PURGE_DELAY_TICKS, MAX_CARCASSES, TEAM_MAX, STATIONS_MAX, LOGICAL_H, LOOP_TICKS_DEFAULT, LOOP_TICKS_MAX, LOOP_MIN_TICKS, TETHER_MIN_PX, TETHER_MAX_PX } from "./constants.js";
import { CHASSIS } from "./chassis.js";
import { buildTether } from "./tether.js";

const TRAP_TYPES = ["SPIKES", "CRUMBLE", "LASER", "GRAVITY_FLIP", "DOOR", "PORTAL", "INVERTER"];
const EMITTERS = ["TOP", "BOTTOM", "LEFT", "RIGHT"];
/** Contact d'une pastille d'inverseur avec sa surface : 2 px (même marge que la surface en face de sa colonne). */
export const INVERTER_REST_TOL = 2 * 16;
/**
 * La pastille `r` d'un inverseur repose-t-elle sur un bloc solide sous son CENTRE (sol pour UP, plafond pour DOWN), à `tol`
 * près ? Mêmes unités pour tout (1/16 px dans le chargeur, px × 16 dans l'éditeur). Seule source de cette règle.
 * @param {Array<{x:number,y:number,w:number,h:number,ghost?:boolean}>} terrain
 * @param {{x:number,y:number,w:number,h:number}} r
 * @param {boolean} up
 * @param {number} [tol]
 * @returns {boolean}
 */
export function padRests(terrain, r, up, tol = INVERTER_REST_TOL) {
  const cx = r.x + r.w / 2;
  return terrain.some((tr) => tr.ghost !== true && cx >= tr.x && cx <= tr.x + tr.w && Math.abs(up ? tr.y - (r.y + r.h) : tr.y + tr.h - r.y) <= tol);
}
const POWERABLE = ["DOOR", "LASER", "SPIKES", "PORTAL", "INVERTER"];   // pièges à état actif / inactif qu'une plaque commande
/** Ce qu'une plaque (bouton, interrupteur, détecteur) peut commander : les pièges à état, plus l'inverseur de gravité global
 * (22/12/2026 : chaque enfoncement retourne la gravité, traps.js). */
export const PLATE_TARGETS = [...POWERABLE, "GRAVITY_FLIP"];
const BEHAVIORS = ["JANITOR", "WARDEN"];
/** Façons dont un bouton agit sur un objet : MAINTENU (inverse l'état tant qu'il est enfoncé), ACTIVER / DÉSACTIVER (à l'enfoncement, l'état est mémorisé), BASCULER (chaque enfoncement l'inverse). */
export const LINK_MODES = ["HOLD", "SET_ON", "SET_OFF", "TOGGLE"];
/** Types de boutons : la PLAQUE est sensible au poids ; l'INTERRUPTEUR réagit à tout ce qui entre dessus (sauf les Nettoyeurs) ; le DÉTECTEUR est une barrière lumineuse : tout ce qui coupe le faisceau le déclenche, comme un interrupteur. */
export const PLATE_KINDS = ["PLATE", "SWITCH", "DETECTOR"];
/** État initial par défaut des objets commandables : fermée / allumé / sortie (c'est le comportement historique : un bouton enfoncé ouvre la porte, éteint le laser, rentre les pointes). */
export const DEFAULT_START_ON = { DOOR: false, LASER: true, SPIKES: true, PORTAL: true, INVERTER: true };
const PRIORITIES = ["CARCASS_FIRST", "PLAYER_FIRST", "PLAYER_ONLY", "CARCASS_ONLY"];
const ACTIVATIONS = ["ALWAYS", "TIMER", "TRIGGER"];

/**
 * Construit un Level à partir d'un JSON de niveau. Lève une Error claire si invalide.
 * @param {Object} json
 * @param {{allowEmptyPlates?:boolean}} [opts] allowEmptyPlates : tolère une plaque qui ne commande rien (éditeur, niveaux perso).
 *   La campagne reste STRICTE : une plaque sans piège y est presque toujours un oubli.
 * @returns {Object} Level
 */
/** BULLES D'AIDE (24/12/2026) : au plus 10 par niveau, 80 caractères au plus chacune. */
export const HINT_MAX = 10, HINT_TEXT_MAX = 80;
/** Action qui fait disparaître une bulle d'aide (`until`). */
export const HINT_UNTIL = ["move", "jump", "off"];
/** Ce qui fait apparaître une bulle : `zone` (le robot dirigé y entre, par défaut) ou `button` (une plaque, un interrupteur ou un détecteur). */
export const HINT_WHEN = ["zone", "button"];

/**
 * BULLES D'AIDE : lues et vérifiées ici, utilisées SEULEMENT par l'affichage (src/platform/hints.js) : la simulation ne les lit
 * jamais (ni état, ni hash). Positions converties en 1/16 px comme le reste du niveau. Absent : aucune bulle (champ absent du niveau).
 * Format : [{id, x, y, text, zone?:{x,y,w,h}, when?:"zone"|"button", button?:id de plaque, until?:"move"|"jump"|"off"}].
 */
function hintsOf(json, rect, num, plates, fail) {
  if (json.hints === undefined) return null;
  if (!Array.isArray(json.hints)) fail("hints doit être une liste");
  if (json.hints.length > HINT_MAX) fail(`hints : ${HINT_MAX} bulles au plus`);
  const seen = new Set();
  return json.hints.map((h, i) => {
    if (!h || typeof h !== "object") fail(`hints[${i}] : objet attendu`);
    if (typeof h.id !== "string" || !h.id) fail(`hints[${i}] sans id`);
    if (seen.has(h.id)) fail(`hints : id "${h.id}" en double`);
    seen.add(h.id);
    if (typeof h.text !== "string" || !h.text.trim()) fail(`bulle "${h.id}" : texte manquant`);
    if (Array.from(h.text).length > HINT_TEXT_MAX) fail(`bulle "${h.id}" : texte de ${HINT_TEXT_MAX} caractères au plus`);
    if (h.until !== undefined && !HINT_UNTIL.includes(h.until)) fail(`bulle "${h.id}" : until doit être ${HINT_UNTIL.join(", ")}`);
    const when = h.when === undefined ? "zone" : h.when;
    if (!HINT_WHEN.includes(when)) fail(`bulle "${h.id}" : when doit être ${HINT_WHEN.join(" ou ")}`);
    const o = { id: h.id, x: px(num(h.x, `bulle "${h.id}".x`)), y: px(num(h.y, `bulle "${h.id}".y`)), text: h.text };
    if (when === "zone") o.zone = rect(h.zone, `bulle "${h.id}".zone`);
    else {
      const k = plates.findIndex((p) => p.id === h.button);
      if (k < 0) fail(`bulle "${h.id}" : le bouton "${h.button}" n'existe pas`);
      o.button = k;
    }
    if (h.until !== undefined) o.until = h.until;
    return o;
  });
}

/** La sortie : un rectangle, éventuellement SUSPENDU au plafond (facing "DOWN") dans un niveau en antigravité. `rect` : l'aide de lecture des rectangles du chargeur. */
function exitOf(e, rect, fail) {
  if (e && e.facing !== undefined && !["UP", "DOWN"].includes(e.facing)) fail("exit : facing doit être UP (au sol) ou DOWN (au plafond)");
  const r = rect(e, "exit");
  if (e.facing === "DOWN") r.facing = "DOWN";
  return r;
}

/**
 * DÉMARRAGE SANS ROBOT (21/12/2026) : un niveau à stations peut-il commencer ? Oui s'il a un robot pré-imprimé ; sinon il faut
 * au moins une station NON verrouillée qui propose un corps EN STOCK (réserve > 0 et plafond absent ou > 0). Partagée avec
 * l'éditeur (rules.js). Champs bruts du fichier (pre, unlock, bodies ; budget { total, per }).
 * @param {Object[]} stations
 * @param {{total:number, per?:Object}} budget
 * @returns {boolean}
 */
export function stationsCanStart(stations, budget) {
  if (stations.some((s) => s.pre !== undefined && s.pre !== null)) return true;
  const per = budget && budget.per, inStock = (k) => !!budget && budget.total > 0 && (!per || per[k] === undefined || per[k] > 0);
  return stations.some((s) => s.unlock === undefined && Array.isArray(s.bodies) && s.bodies.some(inStock));
}

export function buildLevel(json, opts = {}) {
  const id = json && json.id;
  const fail = (msg) => { throw new Error(`Niveau "${id}" invalide : ${msg}`); };
  if (!json || typeof json !== "object") throw new Error("Niveau invalide : objet attendu");
  if (typeof id !== "string" || !id) fail("champ id (texte) manquant");
  const num = (v, what) => { if (typeof v !== "number" || !Number.isFinite(v)) fail(`${what} doit être un nombre`); return v; };
  const rect = (r, what, allowEmpty = false) => {
    if (!r || typeof r !== "object") fail(`${what} manquant`);
    const w = num(r.w, `${what}.w`), h = num(r.h, `${what}.h`);
    if (!allowEmpty && (w <= 0 || h <= 0)) fail(`${what} doit avoir w>0 et h>0`);
    return { x: px(num(r.x, `${what}.x`)), y: px(num(r.y, `${what}.y`)), w: px(w), h: px(h) };
  };
  const unique = (list, what) => {
    const seen = new Set();
    for (const e of list) { if (typeof e.id !== "string" || !e.id) fail(`${what} sans id`); if (seen.has(e.id)) fail(`${what} : id "${e.id}" en double`); seen.add(e.id); }
  };

  const width = num(json.width, "width");
  if (width <= 0) fail("width doit être > 0");
  // --- STATIONS (facultatives) : chaque station imprime SON robot ; elles remplacent entry, roster, startChassis, team et squad. ---
  const stIn = json.stations;
  if (stIn !== undefined) {
    for (const k of ["entry", "roster", "startChassis", "team", "squad"]) if (json[k] !== undefined) fail(`stations : le champ ${k} est interdit (les stations le remplacent)`);
    if (!Array.isArray(stIn) || stIn.length < 1 || stIn.length > STATIONS_MAX) fail(`stations doit contenir de 1 à ${STATIONS_MAX} stations`);
    unique(stIn, "station");
    stIn.forEach((s, i) => {
      const x = num(s.x, `stations[${i}].x`), y = num(s.y, `stations[${i}].y`);
      if (x < 0 || x + 24 > width || y < 0 || y + 40 > LOGICAL_H) fail(`station "${s.id}" : hors du monde`);
      if (!Array.isArray(s.bodies) || s.bodies.length < 1 || s.bodies.length > 4) fail(`station "${s.id}" : bodies doit contenir de 1 à 4 corps`);
      for (const k of s.bodies) if (!CHASSIS[k]) fail(`station "${s.id}" : châssis inconnu "${k}" (${Object.keys(CHASSIS).join("|")})`);
      if (new Set(s.bodies).size !== s.bodies.length) fail(`station "${s.id}" : corps en double dans bodies`);
      if (s.pre !== undefined && !s.bodies.includes(s.pre)) fail(`station "${s.id}" : le robot pré-imprimé "${s.pre}" n'est pas dans bodies`);
      // FIL PAR STATION : null (pas de fil) ou une longueur en px ; absent : la longueur du `tether` du niveau (ou pas de fil)
      if (s.tether !== undefined && s.tether !== null && (!Number.isInteger(s.tether) || s.tether < TETHER_MIN_PX || s.tether > TETHER_MAX_PX)) fail(`station "${s.id}" : tether doit être null (pas de fil) ou un entier de ${TETHER_MIN_PX} à ${TETHER_MAX_PX} (px)`);
    });
    // DÉMARRAGE SANS ROBOT (21/12/2026) : aucun pré-imprimé est permis ; la partie démarre figée (WAITING). Vérifié plus bas
    // avec la réserve : au moins une impression doit être possible au départ.
  } else if (!json.entry) fail("entry manquant");
  // Point d'apparition : la station du PREMIER robot pré-imprimé (niveaux à stations), sinon l'entrée (ou son checkpoint).
  const entry = stIn !== undefined ? stIn.find((s) => s.pre !== undefined) || stIn[0] : json.entry.checkpoint || json.entry;   // sans pré-imprimé : la 1re station
  const spawn = { x: px(num(entry.x, "entry.x")), y: px(num(entry.y, "entry.y")) };
  const spawnCenter = { x: spawn.x + ROBOT_W / 2, y: spawn.y + ROBOT_H / 2 };

  // --- équipe finie (facultative) : { mode: "ORDERED" | "FREE", bodies: [...] }, le premier robot compris ---
  // Absente : vies illimitées (comportement historique, l'état ne change pas d'un octet).
  let team = null;
  if (json.team !== undefined) {
    const t = json.team;
    if (!t || typeof t !== "object" || Array.isArray(t)) fail("team doit être un objet { mode, bodies }");
    if (t.mode !== "ORDERED" && t.mode !== "FREE") fail(`team.mode doit être "ORDERED" ou "FREE"`);
    if (!Array.isArray(t.bodies) || t.bodies.length < 1 || t.bodies.length > TEAM_MAX) fail(`team.bodies doit contenir de 1 à ${TEAM_MAX} robots`);
    for (const k of t.bodies) if (!CHASSIS[k]) fail(`team : châssis inconnu "${k}" (${Object.keys(CHASSIS).join("|")})`);
    if (json.startChassis !== undefined) fail("startChassis est interdit avec team : le premier robot est team.bodies[0]");
    if (json.roster !== undefined && Array.isArray(json.roster)) for (const k of t.bodies) if (!json.roster.includes(k)) fail(`team : le corps "${k}" n'est pas dans le roster`);
    team = { mode: t.mode, bodies: t.bodies.slice() };
  }

  // --- VUE FIXE (facultative) : { x, y, w, h } en px du monde. La caméra montre ce rectangle en entier, immobile (render/camera.js,
  // fixCamera). Le BAS de la vue doit être le bas du monde (720) : une chute hors du monde reste visible. Purement visuel : la simulation
  // ne la lit pas (l'état et les hashes n'en dépendent pas). Gardée en px (la caméra travaille en px du monde).
  let view = null;
  if (json.view !== undefined) {
    const v = json.view;
    if (!v || typeof v !== "object" || Array.isArray(v)) fail("view doit être un objet { x, y, w, h }");
    const [vx, vy, vw, vh] = ["x", "y", "w", "h"].map((k) => num(v[k], "view." + k));
    if (vw < 160 || vh < 90) fail("view : au moins 160 x 90 px");
    if (vx < 0 || vx + vw > width) fail("view : doit tenir dans la largeur du monde");
    if (vy + vh !== LOGICAL_H) fail(`view : le bas de la vue doit être le bas du monde (y + h = ${LOGICAL_H})`);
    view = { x: vx, y: vy, w: vw, h: vh };
  }

  // --- squad (facultatif) : ROBOTS MULTIPLES. Des robots VIVANTS déjà posés dans le niveau, en veille, en plus du robot imprimé au départ.
  // Un seul est contrôlé à la fois (SWAP = changer de robot). Absent : rien ne change (état et hashes identiques à l'historique).
  let squad = null;
  if (json.squad !== undefined) {
    if (!Array.isArray(json.squad) || json.squad.length < 1 || json.squad.length > TEAM_MAX - 1) fail(`squad doit contenir de 1 à ${TEAM_MAX - 1} robots`);
    squad = json.squad.map((b, i) => {
      if (!b || typeof b !== "object" || Array.isArray(b)) fail(`squad[${i}] doit être un objet { chassis, x, y }`);
      if (!CHASSIS[b.chassis]) fail(`squad[${i}] : châssis inconnu "${b.chassis}" (${Object.keys(CHASSIS).join("|")})`);
      const x = num(b.x, `squad[${i}].x`), y = num(b.y, `squad[${i}].y`);
      if (x < 0 || x + 24 > width || y < 0 || y + 40 > LOGICAL_H) fail(`squad[${i}] : hors du monde`);
      return { chassis: b.chassis, x: px(x), y: px(y) };
    });
  }
  // --- roster : les corps que le joueur peut choisir d'imprimer (avec une équipe : ses châssis distincts, dans l'ordre d'apparition) ---
  // Niveau à stations : le roster est l'union des corps des stations (ordre d'apparition), le premier corps est le premier pré-imprimé.
  const roster = stIn !== undefined ? [...new Set(stIn.flatMap((s) => s.bodies))] : json.roster || (team ? [...new Set(team.bodies)] : ["RUNNER"]);
  if (!Array.isArray(roster) || roster.length === 0) fail("roster doit être une liste non vide");
  for (const k of roster) if (!CHASSIS[k]) fail(`roster : châssis inconnu "${k}" (${Object.keys(CHASSIS).join("|")})`);
  const startChassis = stIn !== undefined ? entry.pre || roster[0] : team ? team.bodies[0] : json.startChassis || roster[0];
  if (!roster.includes(startChassis)) fail(`startChassis "${startChassis}" absent du roster`);
  const maxCarcasses = json.maxCarcasses === undefined ? MAX_CARCASSES : num(json.maxCarcasses, "maxCarcasses");
  if (!Number.isInteger(maxCarcasses) || maxCarcasses < 1 || maxCarcasses > 12) fail("maxCarcasses doit être un entier entre 1 et 12");

  const terrain = (json.terrain || []).map((r, i) => { const o = rect(r, `terrain[${i}]`); if (r.hidden === true) o.hidden = true; if (r.ghost === true) o.ghost = true; return o; });          // hidden : bloc caché (voir src/render/reveal.js)
  if (terrain.length === 0) fail("terrain vide");

  // --- pièges ---
  const trapsIn = json.traps || [];
  unique(trapsIn, "piège");
  const traps = trapsIn.map((t, i) => {
    if (!TRAP_TYPES.includes(t.type)) fail(`piège "${t.id}" : type inconnu (${TRAP_TYPES.join("|")})`);
    const params = { ...(t.params || {}) };
    if (params.scope !== undefined && t.type !== "INVERTER") fail(`piège "${t.id}" : scope n'existe que pour un INVERTER`);
    if (t.type === "CRUMBLE" && params.delayTicks === undefined) params.delayTicks = 12;
    if (t.type === "LASER") {
      if (params.warnTicks === undefined) params.warnTicks = 20;     // bleu clignotant avant de virer au rouge
      if (params.durationTicks === undefined) params.durationTicks = 0; // 0 = reste rouge
      params.always = !!params.always;                                // true : rouge en permanence dès le début
      if (params.emitter !== undefined && !EMITTERS.includes(params.emitter)) fail(`laser "${t.id}" : emitter inconnu (${EMITTERS.join("|")})`);
      if (params.pulse) {
        const p = params.pulse;
        if (!(p.period > 0) || !(p.on > 0) || p.on >= p.period) fail(`laser "${t.id}" : pulse invalide (il faut 0 < on < period)`);
        params.pulse = { period: p.period, on: p.on, offset: p.offset || 0, warnTicks: Math.min(p.warnTicks === undefined ? 25 : p.warnTicks, p.period - p.on) };
      }
    }
    const r = t.type === "GRAVITY_FLIP" && !t.rect ? { x: 0, y: 0, w: 0, h: 0 } : t.rect;
    if (t.type === "DOOR") {
      // Orientation : VERTICALE (panneau qui descend du plafond) ou HORIZONTALE (TRAPPE : un panneau qui coulisse depuis un côté). Par défaut : selon la forme.
      if (params.orient !== undefined && !["V", "H"].includes(params.orient)) fail(`porte "${t.id}" : orient doit être V ou H`);
      if (params.side !== undefined && !["LEFT", "RIGHT"].includes(params.side)) fail(`porte "${t.id}" : side doit être LEFT ou RIGHT`);
      params.orient = params.orient || (r && r.w > r.h ? "H" : "V");
      // closeFrom (19/12/2026) : d'où part le panneau d'une porte VERTICALE : "TOP" (plafond, par défaut, champ absent) ou "BOTTOM"
      // (il monte du sol : niveau à l'envers). Une trappe garde son champ side.
      if (params.closeFrom !== undefined && !["TOP", "BOTTOM"].includes(params.closeFrom)) fail(`porte "${t.id}" : closeFrom doit être TOP (le panneau descend du plafond) ou BOTTOM (il monte du sol)`);
      if (params.closeFrom !== undefined && params.orient === "H") fail(`porte "${t.id}" : closeFrom est réservé aux portes verticales (une trappe se règle avec side)`);
      params.side = params.side || "LEFT";                                  // côté du caisson d'une trappe
      if (params.powerMode !== undefined && !["ANY", "ALL"].includes(params.powerMode)) fail(`porte "${t.id}" : powerMode inconnu (ANY|ALL)`);
      params.powerMode = params.powerMode || "ANY";
    }
    if (t.type === "PORTAL") {
      if (params.pair !== undefined && (typeof params.pair !== "string" || !params.pair)) fail(`portail "${t.id}" : params.pair doit être l'identifiant de l'autre portail`);
      params.oneWay = !!params.oneWay;
      if (params.facing !== undefined && !["UP", "DOWN"].includes(params.facing)) fail(`portail "${t.id}" : facing doit être UP ou DOWN`);
      params.facing = params.facing || "UP";
    }
    if (t.type === "SPIKES" && params.facing !== undefined && !["UP", "DOWN"].includes(params.facing)) fail(`pointes "${t.id}" : facing doit être UP (au sol) ou DOWN (au plafond)`);
    if (t.type === "INVERTER") {
      if (params.dir !== undefined && !["UP", "DOWN"].includes(params.dir)) fail(`portail antigravité "${t.id}" : dir doit être UP ou DOWN`);
      params.dir = params.dir || "UP";
    }
    if (t.type in DEFAULT_START_ON) {
      // État initial : actif (porte OUVERTE, laser ALLUMÉ, pointes SORTIES) ou non. Seuil : combien de boutons MAINTENUS il faut (1 = un seul suffit, "ALL" = tous).
      if (params.startOn !== undefined && typeof params.startOn !== "boolean") fail(`piège "${t.id}" : startOn doit être vrai ou faux`);
      if (params.startOn === undefined) params.startOn = DEFAULT_START_ON[t.type];
      if (params.threshold === undefined) params.threshold = params.powerMode === "ALL" ? "ALL" : 1;
      // Tempo : l'objet s'inverse tout seul toutes les `tempo` secondes (voir src/core/tempo.js).
      if (params.tempo !== undefined && !(typeof params.tempo === "number" && params.tempo > 0 && params.tempo <= 60)) fail(`piège "${t.id}" : tempo doit être un nombre de secondes entre 0 et 60`);
      if (params.tempoShift !== undefined && typeof params.tempoShift !== "boolean") fail(`piège "${t.id}" : tempoShift doit être vrai ou faux`);
      if (params.threshold !== "ALL" && !(Number.isInteger(params.threshold) && params.threshold >= 1 && params.threshold <= 8)) fail(`piège "${t.id}" : threshold doit être un entier de 1 à 8 ou "ALL"`);
    }
    return { id: t.id, type: t.type, rect: rect(r, `traps[${i}].rect`, t.type === "GRAVITY_FLIP"), params, ...(t.hidden === true ? { hidden: true } : {}), ...(t.ghost === true ? { ghost: true } : {}) };
  });

  // --- appareils (portails et inverseurs) : paires, colonnes, destinations ---
  let hasGates = false;
  const hasPortals = traps.some((t) => t.type === "PORTAL");
  traps.forEach((t, i) => {
    if (t.type === "PORTAL") {
      hasGates = true;
      if (t.params.pair === undefined) return;                       // portail de SORTIE seulement : sa destination est déclarée par l'autre
      const j = traps.findIndex((x) => x.id === t.params.pair);
      if (j < 0 || j === i || traps[j].type !== "PORTAL") fail(`portail "${t.id}" : le portail "${t.params.pair}" n'existe pas (ou c'est lui-même)`);
      t.gate = { kind: "PORTAL", to: j };
    } else if (t.type === "INVERTER") {
      const r = t.rect, cx = r.x + r.w / 2, up = t.params.dir === "UP";
      // PASTILLE POSÉE (20/12/2026, TOTAL et LOCAL) : elle repose sur un bloc solide sous son centre (sol pour UP, plafond pour
      // DOWN), à INVERTER_REST_TOL près ; une pastille flottante est refusée (un robot PORTÉ pourrait la toucher)
      if (t.params.scope !== undefined && t.params.scope !== "TOTAL" && t.params.scope !== "LOCAL") fail(`portail antigravité "${t.id}" : scope inconnu "${t.params.scope}" (TOTAL : tout le niveau se retourne ; LOCAL : seuls le robot et ce qu'il porte)`);
      const rests = padRests(terrain, r, up);
      if (!rests) fail(up
        ? `portail antigravité "${t.id}" (x ${r.x / 16}, y ${r.y / 16}) : la pastille flotte. Pose-la SUR un bloc (bas de la pastille à y ${(r.y + r.h) / 16} contre le dessus d'un bloc, à 2 px près, sous son centre x ${cx / 16}) ou ajoute un bloc dessous.`
        : `portail antigravité "${t.id}" (x ${r.x / 16}, y ${r.y / 16}) : la pastille flotte. Colle-la SOUS un bloc du plafond (haut de la pastille à y ${r.y / 16} contre le dessous d'un bloc, à 2 px près, au-dessus de son centre x ${cx / 16}) ou ajoute un bloc au-dessus.`);
      let surfaceY = null;
      for (const tr of terrain) {
        if (tr.ghost || cx < tr.x || cx > tr.x + tr.w) continue;                 // un bloc traversable n'est pas une surface
        if (t.params.dir === "UP" && tr.y + tr.h <= r.y + px(2) && (surfaceY === null || tr.y + tr.h > surfaceY)) surfaceY = tr.y + tr.h;          // la 1re surface AU-DESSUS : le plus bas des dessous
        if (t.params.dir === "DOWN" && tr.y >= r.y + r.h - px(2) && (surfaceY === null || tr.y < surfaceY)) surfaceY = tr.y;                     // la 1re surface EN DESSOUS
      }
      if (surfaceY === null) fail(`portail antigravité "${t.id}" : aucune surface en face de sa colonne`);
      t.gate = { kind: "INVERTER", dir: t.params.dir, surfaceY, gravity: t.params.dir === "UP" ? -1 : 1, ...(t.params.scope === "LOCAL" ? { scope: "LOCAL" } : {}) };
      hasGates = true;
    }
  });
  // SENS UNIQUE : l'arrivée n'est qu'une SORTIE, même si elle nomme le départ comme partenaire.
  traps.forEach((t, i) => { if (t.gate && t.gate.kind === "PORTAL" && t.params.oneWay) { const b = traps[t.gate.to]; if (b.gate && b.gate.to === i) delete b.gate; } });
  // ALLER-RETOUR : le partenaire renvoie vers lui (sauf s'il a sa propre destination).
  traps.forEach((t, i) => { if (t.gate && t.gate.kind === "PORTAL" && !t.params.oneWay) { const b = traps[t.gate.to]; if (!b.gate) b.gate = { kind: "PORTAL", to: i }; } });
  // Un portail que personne n'atteint et qui ne mène nulle part n'a pas de sens.
  traps.forEach((t, i) => { if (t.type === "PORTAL" && !t.gate && !traps.some((u) => u.gate && u.gate.kind === "PORTAL" && u.gate.to === i)) fail(`portail "${t.id}" : aucun partenaire (déclarez params.pair sur l'un des deux)`); });

  // --- triggers ---
  const trigIn = json.triggers || [];
  unique(trigIn, "trigger");
  const triggers = trigIn.map((t, i) => {
    const ids = t.trapIds || (t.trap ? [t.trap] : []);
    if (ids.length === 0) fail(`trigger "${t.id}" : aucun piège relié`);
    for (const tid of ids) if (!traps.some((x) => x.id === tid)) fail(`trigger "${t.id}" : piège "${tid}" introuvable`);
    return { id: t.id, rect: rect(t.rect, `triggers[${i}].rect`), trapIds: ids.slice() };
  });

  // --- zones de purge ---
  const purgeIn = json.purgeZones || [];
  unique(purgeIn, "zone de purge");
  const purgeZones = purgeIn.map((z, i) => ({
    id: z.id, rect: rect(z.rect, `purgeZones[${i}].rect`),
    dissolveDelayTicks: z.dissolveDelayTicks === undefined ? DEFAULT_PURGE_DELAY_TICKS : num(z.dissolveDelayTicks, "dissolveDelayTicks"),
  }));

  // --- plaques de pression ---
  const plateIn = json.plates || [];
  unique(plateIn, "plaque");
  const hintButtons = new Set((Array.isArray(json.hints) ? json.hints : []).filter((h) => h && h.when === "button").map((h) => h.button));
  const plates = plateIn.map((p, i) => {
    let requires;                                                               // PRÉREQUIS : ce bouton ne réagit que si d'autres boutons ont été activés (ONCE : une fois suffit, pour toujours ; HELD : tant qu'ils sont enfoncés)
    if (p.requires !== undefined) {
      const rq = p.requires;
      if (!rq || !Array.isArray(rq.ids) || rq.ids.length === 0 || rq.ids.some((x) => typeof x !== "string")) fail(`bouton "${p.id}" : requires.ids doit être une liste d'identifiants de boutons`);
      if (rq.mode !== undefined && !["ONCE", "HELD"].includes(rq.mode)) fail(`bouton "${p.id}" : requires.mode doit être ONCE ou HELD`);
      requires = { ids: rq.ids.slice(), mode: rq.mode || "ONCE" };
    }
    const kind = p.kind === undefined ? "PLATE" : p.kind;
    if (p.facing !== undefined && !["UP", "DOWN"].includes(p.facing)) fail(`bouton "${p.id}" : facing doit être UP (au sol) ou DOWN (au plafond)`);
    if (!PLATE_KINDS.includes(kind)) fail(`plaque "${p.id}" : kind inconnu (${PLATE_KINDS.join("|")})`);
    // Liens : `links` [{id, mode}] (nouveau format) ou `trapIds` (ancien format : tous MAINTENUS).
    const links = Array.isArray(p.links) ? p.links.map((l) => ({ id: l && l.id, mode: (l && l.mode) === undefined ? "HOLD" : l.mode })) : (p.trapIds || (p.trap ? [p.trap] : [])).map((id) => ({ id, mode: "HOLD" }));
    for (const l of links) if (!LINK_MODES.includes(l.mode)) fail(`plaque "${p.id}" : mode de lien inconnu "${l.mode}" (${LINK_MODES.join("|")})`);
    if (new Set(links.map((l) => l.id)).size !== links.length) fail(`plaque "${p.id}" : un même piège est relié deux fois`);
    const ids = links.map((l) => l.id);
    // (une plaque qui ne sert qu'à faire apparaître une BULLE D'AIDE n'est pas un oubli)
    if (ids.length === 0 && !opts.allowEmptyPlates && !hintButtons.has(p.id)) fail(`plaque "${p.id}" : aucun piège relié`);
    for (const tid of ids) {
      const tr = traps.find((x) => x.id === tid);
      if (!tr) fail(`plaque "${p.id}" : piège "${tid}" introuvable`);
      if (!PLATE_TARGETS.includes(tr.type)) fail(`plaque "${p.id}" : "${tid}" (${tr.type}) ne peut pas être commandé par une plaque (${PLATE_TARGETS.join("|")})`);
    }
    const minMass = kind !== "PLATE" ? 0 : p.minMass === undefined ? 0 : num(p.minMass, `plates[${i}].minMass`);   // plaque LOURDE : masse minimale (un interrupteur ignore le poids)
    return { id: p.id, kind, rect: rect(p.rect, `plates[${i}].rect`), trapIds: ids.slice(), links, minMass, ...(requires ? { requires } : {}), ...(p.facing === "DOWN" ? { facing: "DOWN" } : {}), ...(p.hidden === true || p.secret === true ? { hidden: true } : {}), ...(p.secret === true ? { secret: true } : {}), ...(p.ghost === true ? { ghost: true } : {}) };
    // `secret` (22/12/2026) : caché POUR TOUJOURS (jamais révélé au toucher, render/reveal.js) ; il agit comme un `hidden` partout ailleurs
  });

  // --- prérequis entre boutons : ils doivent exister, ne pas se citer eux-mêmes, et ne pas former de boucle
  plates.forEach((pl) => {
    if (!pl.requires) return;
    if (new Set(pl.requires.ids).size !== pl.requires.ids.length) fail(`bouton "${pl.id}" : un même prérequis est cité deux fois`);
    pl.requires.idx = pl.requires.ids.map((id) => {
      const j = plates.findIndex((q) => q.id === id);
      if (j < 0) fail(`bouton "${pl.id}" : le prérequis "${id}" n'existe pas`);
      if (plates[j] === pl) fail(`bouton "${pl.id}" : il ne peut pas être son propre prérequis`);
      return j;
    });
  });
  plates.forEach((pl, i) => {                                                  // boucle ? (A exige B qui exige A : aucun des deux ne pourrait jamais s'activer)
    const seen = new Set(), stack = [i];
    while (stack.length) { const k = stack.pop(); for (const j of plates[k].requires ? plates[k].requires.idx : []) { if (j === i) fail(`bouton "${pl.id}" : boucle de prérequis`); if (!seen.has(j)) { seen.add(j); stack.push(j); } } }
  });

  // --- checkpoints ---
  const cpIn = json.checkpoints || [];
  unique(cpIn, "checkpoint");
  const checkpoints = cpIn.map((c, i) => ({
    id: c.id, rect: rect(c.rect, `checkpoints[${i}].rect`),
    spawn: { x: px(num(c.spawn && c.spawn.x, `checkpoints[${i}].spawn.x`)), y: px(num(c.spawn && c.spawn.y, `checkpoints[${i}].spawn.y`)) },
  }));
  // Imprimantes = le départ (toujours disponible) + chaque checkpoint (débloqué quand on l'atteint) : on choisit où imprimer.
  const gravityOf = (g, what) => { if (g === undefined) return 1; if (g !== 1 && g !== -1) fail(`${what} : gravity doit être 1 (normale) ou -1 (inversée)`); return g; };
  // Niveau à STATIONS : les imprimantes SONT les stations (une par station, gravité normale) ; les checkpoints ne servent qu'à les débloquer.
  const stations = stIn === undefined ? null : stIn.map((s, i) => {
    let unlock = -1;
    if (s.unlock !== undefined) {
      unlock = checkpoints.findIndex((c) => c.id === s.unlock);
      if (unlock < 0) fail(`station "${s.id}" : le point de contrôle "${s.unlock}" n'existe pas`);
      if (s.pre !== undefined) fail(`station "${s.id}" : un robot pré-imprimé ne peut pas être sur une station verrouillée`);
    }
    return { id: s.id, spawn: { x: px(s.x), y: px(s.y) }, bodies: s.bodies.slice(), pre: s.pre === undefined ? null : s.pre, unlock, ...(s.tether !== undefined ? { tether: s.tether === null ? null : px(s.tether) } : {}) };
  });
  let budget = null;
  if (stations) {
    const b = json.budget;
    if (!b || typeof b !== "object" || Array.isArray(b)) fail("stations : budget { total, per? } obligatoire");
    if (!Number.isInteger(b.total) || b.total < 0 || b.total > 99) fail("budget.total doit être un entier de 0 à 99 (impressions possibles, robots pré-imprimés non compris)");
    let per = null;
    if (b.per !== undefined) {
      if (!b.per || typeof b.per !== "object" || Array.isArray(b.per)) fail("budget.per doit être un objet { CHÂSSIS: nombre }");
      per = {};
      for (const k of Object.keys(b.per)) {
        if (!stations.some((s) => s.bodies.includes(k))) fail(`budget.per : aucune station n'imprime "${k}"`);
        if (!Number.isInteger(b.per[k]) || b.per[k] < 0) fail(`budget.per.${k} doit être un entier >= 0`);
        per[k] = b.per[k];
      }
    }
    budget = per ? { total: b.total, per } : { total: b.total };
    if (!stationsCanStart(stIn, b)) {
      fail("stations : aucun robot pré-imprimé et aucune impression possible au départ (réserve à 0, plafonds à 0 ou stations toutes verrouillées) : le niveau ne pourrait jamais commencer");
    }
  } else if (json.budget !== undefined) fail("budget n'a de sens qu'avec stations");
  const printers = stations ? stations.map((s, i) => ({ id: s.id, spawn: { x: s.spawn.x, y: s.spawn.y }, gravity: gravityOf(stIn[i].gravity, `station "${s.id}"`) })) : [{ id: "start", spawn: { x: spawn.x, y: spawn.y }, gravity: gravityOf(json.entry.gravity, "entry") }, ...checkpoints.map((c, k) => ({ id: c.id, spawn: { x: c.spawn.x, y: c.spawn.y }, gravity: gravityOf((json.checkpoints || [])[k] && (json.checkpoints || [])[k].gravity, `checkpoint "${c.id}"`) }))];
  if (printers.length > 5) fail("trop d'imprimantes : le départ + 4 checkpoints au maximum");
  // Tous les points d'apparition possibles (départ + checkpoints) : un Warden ne doit être près d'aucun.
  const spawnCenters = stations ? stations.map((s) => ({ x: s.spawn.x + ROBOT_W / 2, y: s.spawn.y + ROBOT_H / 2 })) : [spawnCenter, ...checkpoints.map((c) => ({ x: c.spawn.x + ROBOT_W / 2, y: c.spawn.y + ROBOT_H / 2 }))];

  // --- nettoyeurs ---
  const cleanIn = json.cleaners || [];
  unique(cleanIn, "nettoyeur");
  const cleaners = cleanIn.map((c, i) => {
    if (!BEHAVIORS.includes(c.behavior)) fail(`nettoyeur "${c.id}" : behavior inconnu (${BEHAVIORS.join("|")})`);
    const warden = c.behavior === "WARDEN";
    const priority = c.targetPriority || (warden ? "CARCASS_FIRST" : "CARCASS_ONLY");
    if (!PRIORITIES.includes(priority)) fail(`nettoyeur "${c.id}" : targetPriority inconnue`);
    if (!warden && priority.startsWith("PLAYER")) fail(`nettoyeur "${c.id}" : un JANITOR ne peut pas viser le joueur`);
    const activation = c.activation || { type: "ALWAYS" };
    if (!ACTIVATIONS.includes(activation.type)) fail(`nettoyeur "${c.id}" : activation inconnue`);
    if (activation.type === "TRIGGER" && !triggers.some((t) => t.id === activation.triggerId)) fail(`nettoyeur "${c.id}" : trigger "${activation.triggerId}" introuvable`);
    const w = px(c.w === undefined ? (warden ? 44 : 36) : num(c.w, "w"));
    const h = px(c.h === undefined ? (warden ? 52 : 36) : num(c.h, "h"));
    const home = { x: px(num(c.home && c.home.x, `cleaners[${i}].home.x`)), y: px(num(c.home && c.home.y, `cleaners[${i}].home.y`)) };
    const spawnSafeRadius = px(c.spawnSafeRadius === undefined ? 200 : num(c.spawnSafeRadius, "spawnSafeRadius"));
    // Règle : un Nettoyeur n'apparaît JAMAIS dans le périmètre de sécurité du SpawnPoint.
    for (const sc of spawnCenters) {
      const dx = home.x + w / 2 - sc.x, dy = home.y + h / 2 - sc.y;
      if (dx * dx + dy * dy < spawnSafeRadius * spawnSafeRadius) fail(`nettoyeur "${c.id}" : placé dans le spawnSafeRadius d'un point d'apparition (départ ou checkpoint)`);
    }
    return {
      id: c.id, uid: i + 1, behavior: c.behavior, w, h, home,
      speed: px(c.speed === undefined ? (warden ? 1.8 : 1) : num(c.speed, "speed")),
      detectionRadius: px(c.detectionRadius === undefined ? 300 : num(c.detectionRadius, "detectionRadius")),
      cleanDurationTicks: c.cleanDurationTicks === undefined ? 180 : num(c.cleanDurationTicks, "cleanDurationTicks"),
      targetPriority: priority, spawnSafeRadius, activation,
      moveAxis: c.moveAxis === "X" ? "X" : "XY",
      firesTriggers: !!c.firesTriggers,
    };
  });

  // Prototype ROBOTS MULTIPLES : la gravité et le transit des portails sont pensés pour UN robot : combinaisons refusées.
  if (stations) {                                          // mêmes limites que les robots multiples (plusieurs robots vivants)
    // G3 (19/12/2026) : inverseurs et GRAVITY_FLIP permis (tout le niveau se retourne, core/invert.js) ; portails : étape G4
    // G4 (19/12/2026) : portails permis (la pile passe avec le robot contrôlé, gates.js) ; refusés avec les boucles (avec le fil : relais du fil, 22/12/2026)
  }
  // --- loops (facultatif) : BOUCLES REC / REPLAY. Le robot rejoué laisse la main à un autre robot vivant (avec un seul robot : REC refusé).
  let loops = null;
  if (json.loops !== undefined) {
    if (!json.loops || typeof json.loops !== "object" || Array.isArray(json.loops)) fail("loops doit être un objet { maxTicks? }");
    const n = json.loops.maxTicks === undefined ? LOOP_TICKS_DEFAULT : num(json.loops.maxTicks, "loops.maxTicks");
    if (!Number.isInteger(n) || n < LOOP_MIN_TICKS || n > LOOP_TICKS_MAX) fail(`loops.maxTicks doit être un entier de ${LOOP_MIN_TICKS} à ${LOOP_TICKS_MAX}`);
    // (22/12/2026) un seul robot permis : REC y est toujours refusé (loops.js, freeRobot), choix de l'utilisateur
    if (hasPortals) fail("loops : portails refusés avec les boucles (un robot rejoué ne traverse pas les portails)");
    loops = { maxTicks: n };
  }
  // --- tether (facultatif) : FIL entre chaque robot et sa station. Stations seulement, sans gravité programmée (boucles permises depuis le 22/12/2026).
  // FIL PAR STATION (21/12/2026) : `tether` du niveau = longueur par défaut ; une station y déroge (longueur ou null). Les refus
  // (gravité programmée) valent dès qu'UNE station a un fil.
  let tether = null, n = null;
  if (json.tether !== undefined) {
    if (!json.tether || typeof json.tether !== "object" || Array.isArray(json.tether)) fail("tether doit être un objet { length }");
    n = num(json.tether.length, "tether.length");
    if (!Number.isInteger(n) || n < TETHER_MIN_PX || n > TETHER_MAX_PX) fail(`tether.length doit être un entier de ${TETHER_MIN_PX} à ${TETHER_MAX_PX} (px)`);
    if (!stations) fail("tether : il faut des stations (le fil part de la station du robot)");
  }
  const anyRope = !!stations && stations.some((s) => (s.tether !== undefined ? s.tether !== null : n !== null));
  if (json.tether !== undefined && !anyRope) fail("tether : aucune station n'a de fil (toutes à null) : retirez tether");
  if (anyRope) {
    // (boucles permises depuis le 22/12/2026 : le robot rejoué refait des positions qui tenaient dans son fil ; loops.js refuse
    // REC à un robot suspendu ou qui se balance)
    // (portails permis depuis le 22/12/2026 : un portail est un RELAIS du fil, src/core/tether.js)
    // inverseurs et GRAVITY_FLIP permis (G3) : un corps retenu est libéré puis rattrapé par son fil ; gravityEvents reste réservé
    if (Array.isArray(json.gravityEvents) && json.gravityEvents.length) fail("tether : gravityEvents (gravité programmée, réservé) non pris en charge avec le fil");
    tether = buildTether(terrain.filter((r) => !r.ghost), n === null ? null : px(n));   // décor fixe SOLIDE (un bloc traversable ne retient pas le fil) : UNE fois
  }
  if (squad) {
  }
  // GRAVITÉ (19/12/2026) : plusieurs robots = UN seul sens de gravité pour tout le niveau ; toutes les imprimantes
  // (stations, ou départ et points de contrôle) doivent donc avoir la même (docs/ETUDE-GRAVITE-PORTAILS.md §9).
  // GRAVITÉ PAR STATION (21/12/2026) : un niveau à STATIONS peut mêler stations au sol et au plafond (chaque robot imprimé prend le
  // sens de sa station, champ inv, sense.js) ; robots en veille (squad) : toujours un seul sens. Refusé avec le fil et les boucles
  // (balancement et rejeu par corps non faits).
  if (squad && printers.some((p) => p.gravity !== printers[0].gravity)) fail("robots en veille : toutes les imprimantes (départ, points de contrôle) doivent avoir la même gravité (un seul sens par niveau)");
  const mixed = !!stations && printers.some((p) => p.gravity !== printers[0].gravity);
  if (mixed && tether) fail("stations au sol et au plafond : pas encore avec le fil (tether) ; donnez la même gravité à toutes les stations ou retirez le fil");
  if (mixed && loops) fail("stations au sol et au plafond : pas encore avec les boucles (loops) ; donnez la même gravité à toutes les stations ou retirez les boucles");
  // INVERSEUR LOCAL (21/12/2026) : il faut plusieurs robots ; pas encore avec le fil ni les boucles
  const local = traps.find((t) => t.gate && t.gate.scope === "LOCAL");
  if (local && !squad && !stations) fail(`portail antigravité "${local.id}" : scope LOCAL demande plusieurs robots (squad ou stations) ; avec un seul robot, utilisez un portail antigravité TOTAL`);
  if (local && tether) fail(`portail antigravité "${local.id}" : scope LOCAL pas encore avec le fil (tether)`);
  if (local && loops) fail(`portail antigravité "${local.id}" : scope LOCAL pas encore avec les boucles (loops)`);
  // sens de référence : celui du premier robot (station du 1er pré-imprimé, sinon la 1re station) ; un robot d'une station de
  // l'autre sens naît opposé au niveau (stationDir)
  const gravityBase = stations ? printers[Math.max(0, stations.findIndex((s) => s.pre !== null))].gravity : 1;

  const hints = hintsOf(json, rect, num, plates, fail);

  return {
    id, version: json.version || 1, seed: json.seed === undefined ? 1 : json.seed,
    roster: roster.slice(), startChassis, maxCarcasses, gravityBase, ...(team ? { team } : {}), ...(view ? { view } : {}), ...(squad ? { squad } : {}), ...(stations ? { stations, budget } : {}), ...(loops ? { loops } : {}), ...(tether ? { tether } : {}),
    width: px(width), spawn, exit: exitOf(json.exit, rect, fail),
    terrain, traps, hasGates, triggers, plates, checkpoints, printers, purgeZones, cleaners, ...(hints ? { hints } : {}),
    meta: {
      name: typeof json.name === "string" && json.name ? json.name : id,
      tags: json.tags || [], difficulty: json.difficulty || 1,
      sacrificesRequired: json.sacrificesRequired === undefined ? null : json.sacrificesRequired,
      maxDurationS: json.maxDurationS || 30, declaredSolution: json.declaredSolution || [],
    },
  };
}
