// CŒUR COMMUN DES ÉDITEURS : CONTRÔLES DE DESIGN (étape 6 ; docs/ETUDE-EDITEUR.md §7.10).
// Des ALERTES, jamais des refus : le niveau reste enregistrable et jouable. Géométrie seulement : aucun contrôle de
// jouabilité (sortie atteignable, difficulté, impasses… exclus à la demande de l'utilisateur). Recalculées à chaque
// modification ; chaque alerte désigne l'objet en cause (ref) et une zone à cadrer (rect).
// Pur : aucun DOM.

import { elementsOf } from "./edit.js";
import { IMPORT_LIMITS } from "./io.js";
import { WORLD_H } from "./doc.js";
import { MINIMAP_WARN_WIDTH } from "./settings.js";

/** Seuil de densité par défaut (px) : un écran sans rien à lire ni à décider (§9, choix 5 ; docs/CHARTE-DENSITE.md). */
export const DENSITY_PX = 1280;
/** Distance minimale entre une station et un bloc à côté d'elle (px ; ETUDE-STATIONS §16). */
export const STATION_WALL_PX = 60;
/** Part d'une limite d'import à partir de laquelle on prévient (90 %). */
export const LIMIT_WARN = 0.9;

const list = (d, k) => (Array.isArray(d[k]) ? d[k] : []);
const overlap = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
const inside = (a, v) => a.x >= v.x && a.y >= v.y && a.x + a.w <= v.x + v.w && a.y + a.h <= v.y + v.h;
const linksOf = (p) => (Array.isArray(p.links) ? p.links.map((l) => l && l.id) : p.trapIds || (p.trap ? [p.trap] : []));
const trapsOfTrigger = (t) => t.trapIds || (t.trap ? [t.trap] : []);

/** Éléments « à lire ou à décider » pour la densité : tout sauf les blocs et les zones invisibles. */
const READABLE = new Set(["spikes", "door", "crumble", "laser", "gravityFlip", "portal", "inverter", "plate", "cleaner", "station", "exit", "entry", "squad", "checkpoint"]);
/** Zones (on les pose exprès par-dessus d'autres objets) : exclues du contrôle de superposition. */
const ZONES = new Set(["trigger", "purge", "gravityFlip", "checkpoint", "other"]);

/**
 * Toutes les alertes du niveau.
 * @param {Object} doc
 * @param {{density?:number}} [opts] seuil de densité (px)
 * @returns {{id:string, text:string, ref:Object|null, rect:{x:number,y:number,w:number,h:number}|null}[]}
 */
export function designChecks(doc, opts = {}) {
  const out = [], els = elementsOf(doc), W = typeof doc.width === "number" && doc.width > 0 ? doc.width : 1280;
  const N = opts.density === undefined ? DENSITY_PX : opts.density;
  const say = (id, text, ref = null, rect = null) => out.push({ id, text, ref, rect });

  // 1. DENSITÉ : tranche horizontale de plus de N px sans rien à lire
  const spans = els.filter((e) => READABLE.has(e.kind)).map((e) => [e.rect.x, e.rect.x + e.rect.w]).sort((a, b) => a[0] - b[0]);
  let reach = 0;
  for (const [a, b] of [...spans, [W, W]]) {
    if (a - reach > N) say("density", `Densité : de x ${Math.round(reach)} à x ${Math.round(a)} (${Math.round(a - reach)} px), rien à lire ni à décider (seuil ${N} px).`, null, { x: reach, y: 0, w: a - reach, h: WORLD_H });
    reach = Math.max(reach, b);
  }

  // 2. STATION TROP PRÈS D'UN BLOC à côté d'elle (le bloc qui la porte ne compte pas)
  for (const e of els.filter((x) => x.kind === "station")) {
    const s = e.rect;
    const near = list(doc, "terrain").find((t) => t && t.y < s.y + s.h && t.y + t.h > s.y && Math.max(t.x - (s.x + s.w), s.x - (t.x + t.w)) < STATION_WALL_PX);
    if (near) say("station-wall", `${e.label} : un bloc à moins de ${STATION_WALL_PX} px à côté (la station a besoin de place pour imprimer et sortir).`, e.ref, s);
  }

  // 3. LIENS ORPHELINS : bouton qui ne commande rien, lien vers un piège disparu
  const trapIds = new Set(list(doc, "traps").map((t) => t && t.id));
  for (const p of list(doc, "plates")) {
    const ids = linksOf(p);
    if (!ids.length && list(doc, "hints").some((h) => h && h.when === "button" && h.button === p.id)) continue;   // il fait apparaître une bulle d'aide
    if (!ids.length) say("orphan-plate", `Bouton « ${p.id} » : il ne commande rien (outil Relier).`, { kind: "plate", id: p.id }, p.rect);
    else for (const id of ids) if (!trapIds.has(id)) say("orphan-link", `Bouton « ${p.id} » : lien vers « ${id} », qui n'existe plus.`, { kind: "plate", id: p.id }, p.rect);
  }

  // 4. PORTE SANS DÉCLENCHEUR : aucune plaque ni aucun déclencheur ne la commande
  const commanded = new Set([...list(doc, "plates").flatMap(linksOf), ...list(doc, "triggers").flatMap(trapsOfTrigger)]);
  for (const t of list(doc, "traps")) if (t && t.type === "DOOR" && !commanded.has(t.id) && !(t.params && t.params.tempo)) say("door-alone", `Porte « ${t.id} » : aucun bouton ni déclencheur ne la commande (elle reste ${t.params && t.params.startOn ? "ouverte" : "fermée"}).`, { kind: "trap", id: t.id }, t.rect);

  // 5. HORS DE LA VUE FIXE
  const v = doc.view;
  if (v && typeof v.x === "number") for (const e of els) if (e.kind !== "block" && !inside(e.rect, v)) say("out-of-view", `${e.label} : hors des limites du niveau (le joueur ne le verra pas).`, e.ref, e.rect);

  // 6. OBJETS SUPERPOSÉS (hors blocs entre eux et zones) ou objet DANS un bloc
  const objs = els.filter((e) => e.kind !== "block" && !ZONES.has(e.kind));
  for (let i = 0; i < objs.length; i++) for (let j = i + 1; j < objs.length; j++) {
    if (overlap(objs[i].rect, objs[j].rect)) say("overlap", `${objs[i].label} et ${objs[j].label} se recouvrent.`, objs[j].ref, objs[j].rect);
  }
  const solid = list(doc, "terrain").filter((t) => t && !t.ghost && !t.hidden);
  for (const e of objs) if (e.kind !== "door" && solid.some((t) => overlap(e.rect, t))) say("in-block", `${e.label} : en partie dans un bloc.`, e.ref, e.rect);

  // 7. MINI-CARTE ET LIMITES D'IMPORT DU TÉLÉPHONE
  if (W > MINIMAP_WARN_WIDTH) say("minimap", `Largeur ${W} px : au-delà de ${MINIMAP_WARN_WIDTH} px, la mini-carte du jeu devient peu lisible.`);
  for (const [k, field] of [["terrain", "terrain"], ["traps", "traps"], ["plates", "plates"], ["cleaners", "cleaners"]]) {
    const n = list(doc, field).length, max = IMPORT_LIMITS[k];
    if (max && n >= Math.ceil(max * LIMIT_WARN)) say("import-limit", `${n} ${field} : le téléphone refusera l'import au-delà de ${max}.`);
  }
  return out;
}
