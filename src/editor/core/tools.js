// OUTILS ET ACTIONS de l'éditeur, communs au PC (editor/main.js) et au téléphone (src/platform/editorSession.js) : ce que fait
// un outil au clic ou au tracé, et chaque action du panneau des propriétés (src/editor/props.js). PUR : un niveau entre, un
// nouveau niveau sort (ou une EditError dont le message dit pourquoi c'est refusé).

import {
  addRect, addPlate, setEntry, setExit, addCleaner, placeOnGrid, snapTo, moveTo, resizeTo, setProp, setLinkMode, toggleLink, setName,
  toggleTriggerLink, setHint, PLATE_SIZE, ROBOT_SIZE, EXIT_SIZE, CLEANER_SIZE, DEFAULT_SIZE, snapPosition, settleOnSurface,
} from "./edit.js";
import {
  addStation, addSquad, addCheckpoint, CHECKPOINT_SIZE, setStationBody, setStationPre, setStationUnlock, setBudgetTotal, setBudgetPer,
  setRosterBody, chooseStartChassis, setTeam, setSquadChassis, setLevelGravity, setMaxCarcasses, rosterOf,
} from "./robots.js";
import {
  setOption, setRequires, setActivation, setWidth, setSeed, setView, setLoops, setTether, setStationTether, setStationGravity,
  setDifficulty, setTags, setDesignNotes,
} from "./settings.js";
import { LOOP_TICKS_DEFAULT } from "../../core/constants.js";

/** Portée du collage au sol ou au plafond, en px d'ÉCRAN (convertie en px du monde par surfaceReach). */
export const SURFACE_REACH_PX = 32;
/**
 * Portée du collage en px du monde pour un zoom donné (au moins 16 px du monde).
 * @param {number} zoom
 */
export const surfaceReach = (zoom) => Math.max(16, SURFACE_REACH_PX / (zoom || 1));
/** Le collage ne joue que sur une grille (placement libre, pas < 1 : Alt sur PC, « Grille : coupée » au téléphone : jamais). */
const settles = (step, reach) => reach > 0 && step >= 1;
/** Résultat {doc, ref} d'une pose, collé à sa surface si elle est à portée. */
const settled = (res, step, reach) => (res && res.doc && settles(step, reach) ? { ...res, doc: settleOnSurface(res.doc, res.ref, reach) } : res);

/**
 * Déplacement d'un élément (glisser, flèches) : coin haut-gauche (x, y) aimanté à la grille, puis collé à la surface la plus
 * proche pour un bouton, un inverseur ou une station (src/editor/core/edit.js settleOnSurface).
 * @returns {Object} nouveau niveau
 */
export function moveSnapped(doc, ref, x, y, step, reach = 0) {
  const p = snapPosition(doc, ref, x, y, step), n = moveTo(doc, ref, p.x, p.y);
  return settles(step, reach) ? settleOnSurface(n, ref, reach) : n;
}

/** Longueur du fil posé par l'outil FIL (px). */
export const TETHER_DEFAULT = 400;
/** Outils qui TRACENT un rectangle (un clic seul pose la taille par défaut). */
export const DRAW_TOOLS = Object.freeze(new Set(["block", "spikes", "door", "crumble", "laser", "gravityFlip", "portal", "inverter", "trigger", "purge", "view", "detector", "hint"]));
/** Outils qui POSENT un objet au clic (applyClickTool). */
export const CLICK_TOOLS = Object.freeze(new Set(["janitor", "warden", "plate", "entry", "exit", "station", "squad", "checkpoint"]));
/** Outils qui règlent un champ du niveau au lieu de poser un objet. */
export const FIELD_TOOLS = Object.freeze(new Set(["loops", "tether", "team"]));

/** Aide de chaque outil (une phrase). « Cliquez » vaut aussi pour « touchez ». */
export const TOOL_HINTS = Object.freeze({
  select: "Cliquez un élément pour le choisir, glissez pour le déplacer, tirez une poignée pour le redimensionner.",
  block: "Tracez un rectangle (clic seul : 64 × 32).", spikes: "Tracez des pointes (clic seul : 64 × 16). Collées sous un bloc, elles pendent.",
  door: "Tracez une porte (clic seul : 20 × 120). Plus large que haute = trappe.", plate: "Cliquez pour poser un bouton (près d'un sol ou d'un plafond, il s'y colle), puis reliez-le avec l'outil Relier.",
  link: "Cliquez ce qui commande (bouton, interrupteur, détecteur), puis ce qu'il actionne (porte, laser, pointes, portail, portail antigravité, inverseur de gravité global, bulle d'aide), ou l'inverse : ajoute le lien, ou le retire s'il existe.",
  entry: "Cliquez pour poser le départ (un seul).", exit: "Cliquez pour poser la sortie (une seule).",
  station: "Cliquez pour poser une station (4 au plus ; près du sol, elle s'y pose). Ses corps, son robot pré-imprimé et son verrou : panneau des propriétés.",
  squad: "Cliquez pour poser un robot en veille (7 au plus). Son corps : panneau des propriétés.",
  checkpoint: "Cliquez pour poser un point de contrôle (zone de passage 40 × 80).",
  team: "Équipe finie ajoutée : réglez son ordre et ses corps dans les réglages du niveau.",
  detector: "Tracez la zone d'un détecteur (clic seul : faisceau 6 × 120) : tout ce qui y entre l'actionne. Puis outil Relier : ce détecteur, puis une porte, un laser… Visible ou invisible : ses propriétés.", crumble: "Tracez un sol qui s'effondre quand un robot s'y pose (clic seul : 64 × 16).", view: "Tracez les limites du niveau : le joueur ne verra rien au-delà, même en dézoomant ; leur bas est collé au bas du monde (720).",
  portal: "Tracez un portail (clic seul : 40 × 80). Le suivant se relie au portail resté seul.",
  inverter: "Tracez la pastille d'un portail antigravité (clic seul : 44 × 8), posée SUR le sol (↑) ou SOUS le plafond (↓) : près d'une surface, elle s'y colle.",
  trigger: "Tracez la zone d'un déclencheur, puis outil Relier : touchez-le, puis un piège (au moins un).",
  purge: "Tracez une zone de purge (clic seul : 120 × 80).",
  hint: "Tracez la zone d'une bulle d'aide (clic seul : 160 × 120) : en jeu, un grand panneau s'ouvre au centre quand le robot dirigé y entre, et le jeu attend OK. Pour l'ouvrir quand un bouton est enfoncé, reliez-la depuis ce bouton (outil Relier). Texte : dans ses réglages. Jetons : {gauche} {droite} {saut} {off}.",
  laser: "Tracez un laser (clic seul : 10 × 160). Son émetteur et son rythme : panneau des propriétés.",
  gravityFlip: "Posez un inverseur de gravité global (clic seul : 40 × 80), puis reliez-lui un bouton, un interrupteur ou un détecteur (outil Relier) : chaque appui retourne la gravité de tout le niveau.",
  janitor: "Cliquez pour poser un nettoyeur JANITOR (jamais près d'un départ).", warden: "Cliquez pour poser un gardien WARDEN (jamais près d'un départ).",
  loops: "Boucles temporelles : touchez de nouveau pour les retirer ; durée d'un enregistrement dans les réglages du niveau.", tether: "Fil ajouté : réglez sa longueur dans les réglages du niveau.",
});

/**
 * Outil qui règle un champ du niveau (boucles, fil, équipe).
 * @returns {Object} nouveau niveau
 */
export function applyFieldTool(doc, id) {
  if (id === "loops") return setLoops(doc, doc.loops ? null : LOOP_TICKS_DEFAULT);   // INTERRUPTEUR (22/12/2026) : oui / non
  if (id === "tether") return setTether(doc, TETHER_DEFAULT);
  if (id === "team") return setTeam(doc, { mode: "FREE", bodies: [rosterOf(doc)[0]] });
  throw new Error("outil de champ inconnu : " + id);
}

/**
 * Outil à pose par CLIC au point du monde w (grille `step`). null : cet outil ne pose rien au clic (tracé, lien, sélection).
 * @returns {Object|{doc:Object, ref:Object}|null}
 */
export function applyClickTool(doc, tool, w, step, reach = 0) {
  const snap = (v) => snapTo(v, step);
  if (tool === "janitor" || tool === "warden") { const b = tool === "warden" ? "WARDEN" : "JANITOR", z = CLEANER_SIZE[b]; return addCleaner(doc, b, snap(w.x - z.w / 2), snap(w.y - z.h / 2)); }
  const at = (size) => placeOnGrid(size, w.x, w.y, step);
  if (tool === "plate") { const p = at(PLATE_SIZE); return settled(addPlate(doc, p.x, p.y), step, reach); }
  if (tool === "entry") { const p = at(ROBOT_SIZE); return setEntry(doc, p.x, p.y); }
  if (tool === "exit") { const p = at(EXIT_SIZE); return setExit(doc, p.x, p.y); }
  if (tool === "station") { const p = at(ROBOT_SIZE); return settled(addStation(doc, p.x, p.y), step, reach); }
  if (tool === "squad") { const p = at(ROBOT_SIZE); return addSquad(doc, p.x, p.y); }
  if (tool === "checkpoint") { const p = at(CHECKPOINT_SIZE); return addCheckpoint(doc, p.x, p.y); }
  return null;
}

/**
 * Fin d'un TRACÉ (outil de DRAW_TOOLS) : rectangle tracé r ; un clic seul (r de taille nulle) pose la taille par défaut.
 * @returns {Object|{doc:Object, ref:Object}}
 */
export function applyDrawTool(doc, kind, r, step = 16, reach = 0) {
  if (kind === "view") return setView(doc, r.w === 0 || r.h === 0 ? { x: r.x, y: 0, w: 1280, h: 720 } : r);
  const res = addRect(doc, kind, r.w === 0 || r.h === 0 ? { x: r.x, y: r.y, ...DEFAULT_SIZE[kind] } : r);
  return kind === "inverter" ? settled(res, step, reach) : res;
}

/** Actions du panneau des propriétés : op → fonction du cœur (niveau, ...arguments) → nouveau niveau. */
export const ACTIONS = Object.freeze({
  move: moveTo, resize: resizeTo, prop: setProp, linkMode: setLinkMode, unlink: toggleLink, name: setName,
  stationBody: setStationBody, stationPre: setStationPre, stationUnlock: setStationUnlock, budgetTotal: setBudgetTotal, budgetPer: setBudgetPer,
  rosterBody: setRosterBody, startChassis: chooseStartChassis, team: setTeam, squadChassis: setSquadChassis, gravity: setLevelGravity,
  maxCarcasses: setMaxCarcasses, option: setOption, requires: setRequires, triggerLink: toggleTriggerLink, activation: setActivation,
  width: setWidth, seed: setSeed, view: setView, loops: setLoops, tether: setTether, stationTether: setStationTether,
  stationGravity: setStationGravity, difficulty: setDifficulty, tags: setTags, notes: setDesignNotes, hint: setHint,
});
