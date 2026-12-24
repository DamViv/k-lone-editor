// CŒUR COMMUN DES ÉDITEURS : TABLE DE TOUTES LES OPTIONS DU CHARGEUR (docs/ETUDE-EDITEUR.md §2 et §7.8).
// Une ligne par option : famille, champ du JSON, valeurs permises, défaut, étape de l'éditeur PC qui la rend modifiable,
// et identifiants des règles d'exclusion (rules.js) qui la concernent, chacune avec sa raison en français.
// Pur : aucun DOM. Les bornes viennent des constantes du moteur quand elles existent (une seule vérité).
// Le chargeur (src/core/loader.js) reste le juge final : cette table sert à GRISER avant de choisir, jamais à accepter.

import { TEAM_MAX, STATIONS_MAX, LOOP_MIN_TICKS, LOOP_TICKS_MAX, LOOP_TICKS_DEFAULT, TETHER_MIN_PX, TETHER_MAX_PX, MAX_CARCASSES, LOGICAL_H } from "../../core/constants.js";
import { CHASSIS } from "../../core/chassis.js";
import { LINK_MODES, PLATE_KINDS } from "../../core/loader.js";
import { MIN_WIDTH } from "./doc.js";

/** Familles de la palette (§7.11), dans l'ordre d'affichage. */
export const FAMILIES = Object.freeze({
  decor: "Décor et monde", mechanisms: "Mécanismes", dangers: "Dangers/Monstres", monsters: "Monstres (réglages, outils rangés dans Dangers/Monstres)",
  robots: "Robots et stations", special: "Spéciaux", info: "Informations du niveau",
});

/** Corps de robot connus du moteur. */
export const CHASSIS_IDS = Object.freeze(Object.keys(CHASSIS));
// Longueur maximale du nom et nombre d'étiquettes : définis dans io.js (seul fichier du cœur embarqué dans l'APK, par
// custom.js), repris ici pour la table.
export { NAME_MAX, TAGS_MAX } from "./io.js";
import { NAME_MAX, TAGS_MAX } from "./io.js";
/** Carcasses : bornes du chargeur (loader.js, maxCarcasses). */
export const CARCASSES_MIN = 1, CARCASSES_MAX = 12;

// Constructeurs des domaines de valeurs. `text` est la description lisible ; `ok(v)` dit si la valeur est dans le domaine.
const oneOf = (list, text) => ({ kind: "enum", list: Object.freeze(list.slice()), text: text || list.join(" / "), ok: (v) => list.includes(v) });
const int = (min, max, unit = "") => ({ kind: "int", min, max, text: `entier de ${min} à ${max}${unit}`, ok: (v) => Number.isInteger(v) && v >= min && v <= max });
const posNum = (max, unit = "") => ({ kind: "number", gt: 0, max, text: `nombre > 0${max !== undefined ? ` et ≤ ${max}` : ""}${unit}`, ok: (v) => typeof v === "number" && Number.isFinite(v) && v > 0 && (max === undefined || v <= max) });
const anyNum = (text = "nombre") => ({ kind: "number", text, ok: (v) => typeof v === "number" && Number.isFinite(v) });
const bool = () => ({ kind: "bool", text: "vrai / faux", ok: (v) => typeof v === "boolean" });
const text = (max) => ({ kind: "text", max, text: max ? `texte (${max} caractères au plus)` : "texte", ok: (v) => typeof v === "string" && v.length > 0 && (!max || v.length <= max) });
const shape = (t) => ({ kind: "shape", text: t, ok: () => true });   // structure vérifiée par le chargeur seulement (rectangle, liste…)

/**
 * Une ligne de la table.
 * @param {string} key Clé unique (utilisée par rules.js et par les interfaces).
 * @param {keyof FAMILIES} family
 * @param {string} field Chemin du champ dans le JSON du niveau.
 * @param {string} label Nom lisible.
 * @param {{kind:string,text:string,ok:(v:any)=>boolean}} values Valeurs permises.
 * @param {*} def Défaut quand le champ est absent (texte si le défaut dépend du niveau).
 * @param {string} step Où l'option devient modifiable dans l'éditeur PC : "1b" (déjà), "4a"…"4e", "auto" (calculée), "gardé" (jamais modifiée, conservée).
 * @param {string[]} [rules] Identifiants des règles d'exclusion (rules.js).
 */
const row = (key, family, field, label, values, def, step, rules = []) => Object.freeze({ key, family, field, label, values, def, step, rules: Object.freeze(rules) });

/** TOUTES les options du chargeur (§2.1 à §2.5). */
export const OPTIONS = Object.freeze([
  // --- §2.1 Monde, départ, fin
  row("id", "info", "id", "Identifiant", text(), "obligatoire", "auto"),
  row("name", "info", "name", "Nom", text(NAME_MAX), "l'identifiant", "1b"),
  row("version", "info", "version", "Version du format", anyNum(), 1, "gardé"),
  row("width", "decor", "width", "Largeur du monde", { kind: "number", min: MIN_WIDTH, text: `nombre ≥ ${MIN_WIDTH} px (un écran ; hauteur fixe ${LOGICAL_H})`, ok: (v) => typeof v === "number" && Number.isFinite(v) && v >= MIN_WIDTH }, "obligatoire (1280 pour un niveau neuf)", "4a"),
  row("seed", "decor", "seed", "Graine du hasard", { kind: "int", text: "nombre entier", ok: (v) => Number.isInteger(v) }, 1, "4a"),
  row("view", "decor", "view {x,y,w,h}", "Limites du niveau", shape(`au moins 160 × 90, dans la largeur, bas = ${LOGICAL_H}`), "absente (caméra qui suit)", "4a", ["view-bounds"]),
  row("entry", "robots", "entry {x,y}", "Départ", shape("position du robot"), "obligatoire sans stations", "1b", ["stations-entry"]),
  row("entry.gravity", "robots", "entry.gravity", "Gravité du départ", oneOf([1, -1], "1 (normale) / −1 (inversée)"), 1, "4d", ["gravity-same"]),
  row("entry.checkpoint", "robots", "entry.checkpoint {x,y}", "Ancien départ décalé", shape("position"), "absent", "gardé"),
  row("exit", "robots", "exit {x,y,w,h}", "Sortie", shape("rectangle (40 × 80 posé par l'éditeur)"), "obligatoire", "1b"),
  row("exit.facing", "robots", "exit.facing", "Sortie au sol ou au plafond", oneOf(["UP", "DOWN"]), "UP", "1b"),
  row("terrain", "decor", "terrain[{x,y,w,h}]", "Blocs", shape("au moins un bloc, w > 0 et h > 0"), "obligatoire", "1b"),
  row("terrain.hidden", "decor", "terrain[].hidden", "Bloc caché", bool(), false, "4a"),
  row("terrain.ghost", "decor", "terrain[].ghost", "Bloc traversable", bool(), false, "4a"),
  row("maxCarcasses", "robots", "maxCarcasses", "Carcasses au plus", int(CARCASSES_MIN, CARCASSES_MAX), MAX_CARCASSES, "4d"),
  row("difficulty", "special", "difficulty", "Difficulté affichée", int(1, 5), 1, "4e"),
  row("tags", "info", "tags", "Étiquettes", shape(`textes (${TAGS_MAX} au plus à l'import)`), "[]", "gardé"),
  row("sacrificesRequired", "info", "sacrificesRequired", "Sacrifices de la solution", anyNum(), null, "auto"),
  row("maxDurationS", "info", "maxDurationS", "Durée maximale", posNum(undefined, " s"), 30, "auto"),
  row("declaredSolution", "info", "declaredSolution", "Solution déclarée", shape("suites [touches, nombre]"), "[]", "auto"),
  row("designNotes", "special", "designNotes", "Notes de conception", shape("texte ou liste de textes, gardés tels quels"), "absent", "4e"),
  row("gravityEvents", "special", "gravityEvents", "Gravité programmée (réservée)", shape("liste, non lue par le moteur"), "[]", "gardé", ["gravityEvents-tether"]),

  // --- §2.2 Pièges et appareils
  row("trap.type", "dangers", "traps[].type", "Type de piège", oneOf(["SPIKES", "CRUMBLE", "LASER", "GRAVITY_FLIP", "DOOR", "PORTAL", "INVERTER"]), "obligatoire", "1b"),
  row("spikes.facing", "dangers", "traps[SPIKES].params.facing", "Pointes vers le haut ou le bas", oneOf(["UP", "DOWN"]), "UP", "1b"),
  row("crumble.delayTicks", "decor", "traps[CRUMBLE].params.delayTicks", "Délai avant effondrement", anyNum("ticks"), 12, "4a"),
  row("laser.emitter", "dangers", "traps[LASER].params.emitter", "Émetteur du laser", oneOf(["TOP", "BOTTOM", "LEFT", "RIGHT"]), "TOP", "4c"),
  row("laser.always", "dangers", "traps[LASER].params.always", "Laser toujours allumé", bool(), false, "4c"),
  row("laser.warnTicks", "dangers", "traps[LASER].params.warnTicks", "Annonce du laser", anyNum("ticks"), 20, "4c"),
  row("laser.durationTicks", "dangers", "traps[LASER].params.durationTicks", "Durée du laser", anyNum("ticks (0 = reste allumé)"), 0, "4c"),
  row("laser.pulse", "dangers", "traps[LASER].params.pulse {period,on,offset,warnTicks}", "Laser pulsé", shape("0 < on < period"), "absent", "4c", ["laser-pulse"]),
  row("gravityFlip", "dangers", "traps[GRAVITY_FLIP]", "Inverseur de gravité global", shape("rectangle facultatif"), "—", "4c"),
  row("door.orient", "mechanisms", "traps[DOOR].params.orient", "Porte ou trappe", oneOf(["V", "H"], "V (porte) / H (trappe)"), "selon la forme", "1b"),
  row("door.side", "mechanisms", "traps[DOOR].params.side", "Côté du caisson d'une trappe", oneOf(["LEFT", "RIGHT"]), "LEFT", "1b"),
  row("door.closeFrom", "mechanisms", "traps[DOOR].params.closeFrom", "Le panneau part du plafond ou du sol", oneOf(["TOP", "BOTTOM"]), "TOP", "1b", ["door-closeFrom-trapdoor"]),
  row("door.powerMode", "mechanisms", "traps[DOOR].params.powerMode", "Ancien réglage des boutons d'une porte", oneOf(["ANY", "ALL"]), "ANY", "gardé"),
  row("portal.pair", "mechanisms", "traps[PORTAL].params.pair", "Portail partenaire", shape("identifiant d'un autre portail"), "—", "4b", ["portal-pair"]),
  row("portal.oneWay", "mechanisms", "traps[PORTAL].params.oneWay", "Portail à sens unique", bool(), false, "4b"),
  row("portal.facing", "mechanisms", "traps[PORTAL].params.facing", "Portail au sol ou au plafond", oneOf(["UP", "DOWN"]), "UP", "4b"),
  row("inverter.dir", "mechanisms", "traps[INVERTER].params.dir", "Sens du portail antigravité", oneOf(["UP", "DOWN"]), "UP", "4b", ["inverter-surface", "inverter-rests"]),
  row("inverter.scope", "mechanisms", "traps[INVERTER].params.scope", "Portée du portail antigravité (TOTAL : tout le niveau ; LOCAL : le robot et ce qu'il porte)", oneOf(["TOTAL", "LOCAL"]), "TOTAL", "4b", ["inverter-local-robots", "inverter-local-tether", "inverter-local-loops"]),
  row("power.startOn", "mechanisms", "traps[commandable].params.startOn", "État au départ", bool(), "selon le type", "1b"),
  row("power.threshold", "mechanisms", "traps[commandable].params.threshold", "Boutons maintenus nécessaires", { kind: "intOrAll", text: "entier de 1 à 8 ou ALL", ok: (v) => v === "ALL" || (Number.isInteger(v) && v >= 1 && v <= 8) }, 1, "4b"),
  row("power.tempo", "mechanisms", "traps[commandable].params.tempo", "Bascule automatique", posNum(60, " s"), "absent", "4b"),
  row("power.tempoShift", "mechanisms", "traps[commandable].params.tempoShift", "Bascule décalée d'une demi-période", bool(), false, "4b"),
  row("trap.hidden", "dangers", "traps[].hidden", "Piège caché", bool(), false, "4b"),
  row("trap.ghost", "dangers", "traps[].ghost", "Piège traversable", bool(), false, "4b"),

  // --- §2.3 Boutons, déclencheurs, purge
  row("plate.kind", "mechanisms", "plates[].kind", "Type de bouton", oneOf(PLATE_KINDS), "PLATE", "4b"),
  row("plate.link", "mechanisms", "plates[].links[].id", "Objet relié", shape("identifiant d'un objet commandable"), "—", "1b", ["link-powerable"]),
  row("plate.linkMode", "mechanisms", "plates[].links[].mode", "Mode du lien", oneOf(LINK_MODES), "HOLD", "1b"),
  row("plate.minMass", "mechanisms", "plates[].minMass", "Plaque lourde", anyNum("masse"), 0, "4b"),
  row("plate.requires", "mechanisms", "plates[].requires {ids, mode}", "Prérequis", shape("boutons existants, sans boucle"), "absent", "4b"),
  row("plate.requiresMode", "mechanisms", "plates[].requires.mode", "Prérequis une fois ou maintenus", oneOf(["ONCE", "HELD"]), "ONCE", "4b"),
  row("plate.facing", "mechanisms", "plates[].facing", "Bouton au sol ou au plafond", oneOf(["UP", "DOWN"]), "UP", "1b"),
  row("plate.hidden", "mechanisms", "plates[].hidden", "Bouton caché", bool(), false, "4b"),
  row("plate.secret", "mechanisms", "plates[].secret", "Détecteur invisible pour toujours", bool(), false, "4b"),
  row("plate.ghost", "mechanisms", "plates[].ghost", "Bouton traversable", bool(), false, "4b"),
  row("trigger", "mechanisms", "triggers[{id,rect,trapIds}]", "Déclencheur", shape("au moins un piège relié"), "[]", "4b"),
  row("hint", "special", "hints[{id,x,y,zone?,text,when?,button?,until?}]", "Bulle d'aide (affichage seulement)", shape("10 au plus ; texte de 80 caractères au plus"), "absent", "4e", ["hint-max"]),
  row("purgeZone", "mechanisms", "purgeZones[{id,rect,dissolveDelayTicks}]", "Zone de purge", shape("rectangle"), "[]", "4b"),
  row("purgeZone.dissolveDelayTicks", "mechanisms", "purgeZones[].dissolveDelayTicks", "Délai de dissolution", anyNum("ticks"), 48, "4b"),

  // --- §2.4 Nettoyeurs
  row("cleaner.behavior", "monsters", "cleaners[].behavior", "Type de nettoyeur", oneOf(["JANITOR", "WARDEN"]), "obligatoire", "4c"),
  row("cleaner.home", "monsters", "cleaners[].home {x,y}", "Position", shape("hors de la zone sûre des départs"), "obligatoire", "4c"),
  row("cleaner.size", "monsters", "cleaners[].w, h", "Taille", anyNum("px"), "36 × 36 / 44 × 52", "gardé"),
  row("cleaner.speed", "monsters", "cleaners[].speed", "Vitesse", anyNum("px/tick"), "1 / 1,8", "4c"),
  row("cleaner.detectionRadius", "monsters", "cleaners[].detectionRadius", "Rayon de détection", anyNum("px"), 300, "4c"),
  row("cleaner.cleanDurationTicks", "monsters", "cleaners[].cleanDurationTicks", "Durée du nettoyage", anyNum("ticks"), 180, "4c"),
  row("cleaner.targetPriority", "monsters", "cleaners[].targetPriority", "Cible", oneOf(["CARCASS_FIRST", "PLAYER_FIRST", "PLAYER_ONLY", "CARCASS_ONLY"]), "CARCASS_ONLY / CARCASS_FIRST", "4c", ["janitor-target"]),
  row("cleaner.spawnSafeRadius", "monsters", "cleaners[].spawnSafeRadius", "Zone sûre autour des départs", anyNum("px"), 200, "4c"),
  row("cleaner.activation", "monsters", "cleaners[].activation {type, triggerId?}", "Activation", oneOf(["ALWAYS", "TIMER", "TRIGGER"]), "ALWAYS", "4c", ["cleaner-trigger"]),
  row("cleaner.moveAxis", "monsters", "cleaners[].moveAxis", "Axe de déplacement", oneOf(["XY", "X"]), "XY", "4c"),
  row("cleaner.firesTriggers", "monsters", "cleaners[].firesTriggers", "Déclenche les déclencheurs", bool(), false, "4c"),

  // --- §2.5 Robots, équipes, stations, boucles, fil
  row("roster", "robots", "roster", "Corps proposés", shape(`liste non vide parmi ${CHASSIS_IDS.join(", ")}`), '["RUNNER"]', "4d", ["stations-roster"]),
  row("startChassis", "robots", "startChassis", "Corps de départ", oneOf(CHASSIS_IDS), "le premier du roster", "4d", ["stations-startChassis", "startChassis-team"]),
  row("team", "robots", "team {mode, bodies}", "Équipe finie", shape(`1 à ${TEAM_MAX} corps`), "absente (vies illimitées)", "4d", ["stations-team", "team-startChassis"]),
  row("team.mode", "robots", "team.mode", "Ordre de l'équipe", oneOf(["ORDERED", "FREE"]), "obligatoire", "4d"),
  row("team.body", "robots", "team.bodies[]", "Corps de l'équipe", oneOf(CHASSIS_IDS), "—", "4d", ["team-body-roster"]),
  row("squad", "robots", "squad[{chassis,x,y}]", "Robots en veille", shape(`1 à ${TEAM_MAX - 1} robots`), "absent", "4d", ["stations-squad", "squad-max"]),
  row("checkpoint", "robots", "checkpoints[{id,rect,spawn,gravity?}]", "Point de contrôle (imprimante)", shape("le départ + 4 au plus"), "[]", "4d", ["printers-max"]),
  row("checkpoint.gravity", "robots", "checkpoints[].gravity", "Gravité d'un point de contrôle", oneOf([1, -1], "1 (normale) / −1 (inversée)"), 1, "4d", ["gravity-same"]),
  row("station", "robots", "stations[{id,x,y,bodies,pre?,unlock?,gravity?}]", "Station d'impression", shape(`1 à ${STATIONS_MAX}`), "absentes", "4d", ["station-needs-no-entry", "stations-max"]),
  row("station.body", "robots", "stations[].bodies[]", "Corps d'une station", oneOf(CHASSIS_IDS), "—", "4d"),
  row("station.pre", "robots", "stations[].pre", "Robot pré-imprimé", oneOf(CHASSIS_IDS), "absent (sans aucun : démarrage figé, la 1re impression compte)", "4d", ["station-pre-body", "station-pre-locked", "station-start"]),
  row("station.unlock", "robots", "stations[].unlock", "Station verrouillée par un point de contrôle", shape("identifiant d'un point de contrôle"), "absent", "4d", ["station-unlock", "station-unlock-start"]),
  row("station.gravity", "robots", "stations[].gravity", "Gravité d'une station (au sol ou au plafond)", oneOf([1, -1], "1 (normale) / −1 (inversée)"), 1, "4d", ["station-gravity-mixed"]),
  row("budget", "robots", "budget {total, per?}", "Réserve d'impressions", shape("obligatoire avec stations"), "—", "4d", ["budget-needs-stations"]),
  row("budget.total", "robots", "budget.total", "Réserve totale", int(0, 99), "obligatoire", "4d", ["budget-start"]),
  row("budget.per", "robots", "budget.per {CORPS: n}", "Corps plafonné (plafond : entier ≥ 0)", oneOf(CHASSIS_IDS), "absent", "4d", ["budget-per-printed"]),
  row("loops", "special", "loops {maxTicks}", "Boucles temporelles REC / REPLAY", shape("sans portail ; un seul robot : REC refusé"), "absentes", "4e", ["loops-portals", "loops-mixed"]),
  row("loops.maxTicks", "special", "loops.maxTicks", "Durée d'un enregistrement", int(LOOP_MIN_TICKS, LOOP_TICKS_MAX, " ticks"), LOOP_TICKS_DEFAULT, "4e"),
  row("portal", "mechanisms", "traps[PORTAL]", "Portail", shape("par paire"), "—", "4b", ["portal-loops"]),
  row("inverter", "mechanisms", "traps[INVERTER]", "Portail antigravité", shape("posé sur une surface, surface en face"), "—", "4b"),
  row("tether", "special", "tether {length}", "Fil (longueur par défaut des stations)", shape("stations"), "absent", "4e", ["tether-needs-stations", "tether-gravityEvents", "tether-all-free", "tether-mixed"]),
  row("tether.length", "special", "tether.length", "Longueur du fil", int(TETHER_MIN_PX, TETHER_MAX_PX, " px"), "obligatoire", "4e"),
  row("station.tether", "special", "stations[].tether", "Fil d'une station (null : pas de fil)", int(TETHER_MIN_PX, TETHER_MAX_PX, " px"), "celui du niveau (absent : pas de fil)", "4e", ["station-tether-gravityEvents", "station-tether-last", "station-tether-mixed"]),
]);

const BY_KEY = new Map(OPTIONS.map((o) => [o.key, o]));
/**
 * Ligne de la table pour une clé (undefined si inconnue).
 * @param {string} key
 */
export const optionOf = (key) => BY_KEY.get(key);

/**
 * OUTILS de la palette de l'éditeur PC, par famille. `step` : étape où l'outil devient utilisable ("1b" = déjà).
 * `rules` : la clé de l'option (ci-dessus) dont les règles d'exclusion grisent l'outil (rules.js, toolState).
 */
export const TOOLS = Object.freeze([
  { id: "select", family: null, icon: "↖", label: "Sélection", step: "1b" },
  { id: "block", family: "decor", icon: "■", label: "Bloc", step: "1b", option: "terrain" },
  { id: "crumble", family: "dangers", icon: "▤", label: "Sol qui s'effondre", step: "4a", option: "crumble.delayTicks" },
  { id: "view", family: "decor", icon: "▭", label: "Limites du niveau", step: "4a", option: "view" },
  { id: "door", family: "mechanisms", icon: "▥", label: "Porte / trappe", step: "1b", option: "door.orient" },
  { id: "plate", family: "mechanisms", icon: "▁", label: "Bouton", step: "1b", option: "plate.kind" },
  { id: "detector", family: "mechanisms", icon: "┆", label: "Détecteur", step: "4b", option: "plate.kind" },
  { id: "link", family: "mechanisms", icon: "⇄", label: "Relier (commande → objet)", step: "1b", option: "plate.link" },
  { id: "portal", family: "mechanisms", icon: "◎", label: "Portails", step: "4b", option: "portal" },
  { id: "inverter", family: "mechanisms", icon: "⇅", label: "Portail antigravité", step: "4b", option: "inverter" },
  // (outil « Déclencheur » retiré le 22/12/2026, décision de l'utilisateur : le DÉTECTEUR, visible ou invisible, le remplace.
  //  Les déclencheurs des anciens niveaux restent lus par le jeu, et sélectionnables / supprimables dans l'éditeur.)
  { id: "purge", family: "mechanisms", icon: "✧", label: "Zone de purge", step: "4b", option: "purgeZone" },
  { id: "spikes", family: "dangers", icon: "▲", label: "Pointes", step: "1b", option: "spikes.facing" },
  { id: "laser", family: "dangers", icon: "┃", label: "Laser", step: "4c", option: "laser.emitter" },
  { id: "gravityFlip", family: "dangers", icon: "↕", label: "Inverseur de gravité global", step: "4c", option: "gravityFlip" },
  { id: "janitor", family: "dangers", icon: "◉", label: "Nettoyeur JANITOR", step: "4c", option: "cleaner.behavior" },
  { id: "warden", family: "dangers", icon: "◈", label: "Gardien WARDEN", step: "4c", option: "cleaner.behavior" },
  { id: "entry", family: "robots", icon: "☺", label: "Départ", step: "1b", option: "entry" },
  { id: "exit", family: "robots", icon: "⇲", label: "Sortie", step: "1b", option: "exit" },
  { id: "checkpoint", family: "robots", icon: "⚑", label: "Point de contrôle", step: "4d", option: "checkpoint" },
  { id: "station", family: "robots", icon: "⌂", label: "Station", step: "4d", option: "station" },
  { id: "squad", family: "robots", icon: "☻", label: "Robot en veille", step: "4d", option: "squad" },
  { id: "team", family: "robots", icon: "⁂", label: "Équipe finie", step: "4d", option: "team" },
  { id: "loops", family: "special", icon: "∞", label: "Permettre boucles temporelles", step: "4e", option: "loops" },
  { id: "hint", family: "special", icon: "❝", label: "Bulle d'aide", step: "4e", option: "hint" },
  // (outil « Fil » retiré le 22/12/2026, décision de l'utilisateur : chaque STATION règle son fil dans ses propriétés ; le fil
  //  du niveau, longueur par défaut des anciens niveaux, reste lu et se retire dans les réglages du niveau.)
]);
