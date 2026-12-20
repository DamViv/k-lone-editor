// ÉDITEUR PC, étape 1b (docs/ETUDE-EDITEUR.md §7.8 à §7.11, §8) : créer un petit niveau à la souris, le jouer dans le vrai
// moteur, déclarer la solution, l'enregistrer, le rouvrir.
// Deux façons de servir cette page :
//  - `npm run editor` (serveur de dev) : « Enregistrer » écrit dans levels/perso/ par le relais (relay-client.js) ;
//  - `npm run editor:build` (dist-editor/, sans serveur) : « Enregistrer » télécharge le fichier ; le relais n'existe pas
//    (le code sous import.meta.env.DEV disparaît du build, contrôlé par tools/check-dist.mjs).
// Toute la logique de niveau vient du cœur commun src/editor/core/ ; ce fichier relie l'interface (souris, clavier,
// panneaux) aux opérations pures du cœur.

import { formatLevel, parseLevelFile, isPersoId } from "../src/editor/core/io.js";
import { STATUS, checkLevel, verify, displayStatus, gameplayKey, saveCheck } from "../src/editor/core/status.js";
import { emptyLevel, newLevelId } from "../src/editor/core/doc.js";
import {
  EditError, createHistory, snapTo, GRID_STEPS, DEFAULT_GRID, FREE_STEP, DEFAULT_SIZE, PLATE_SIZE, ROBOT_SIZE, EXIT_SIZE,
  addRect, addPlate, setEntry, setExit, moveTo, snapPosition, placeOnGrid, resizeTo, resizeRect, removeRef, duplicateRef, setProp, setName, setSolution,
  toggleLink, setLinkMode, hitTest, rectOf, isEditable, isResizable, sameRef, linkBadges,
} from "../src/editor/core/edit.js";
import {
  switchStartMode, addStation, setStationBody, setStationPre, setStationUnlock, setBudgetTotal, setBudgetPer, setRosterBody, chooseStartChassis,
  setTeam, addSquad, setSquadChassis, addCheckpoint, setLevelGravity, setMaxCarcasses, rosterOf, CHECKPOINT_SIZE,
} from "../src/editor/core/robots.js";
import { rle, replay } from "../src/core/replay.js";
import { FAMILIES, TOOLS } from "../src/editor/core/options.js";
import { toolState } from "../src/editor/core/rules.js";
import { createView } from "./view.js";
import { createProps } from "./props.js";
import { createPlayer } from "./play.js";

/** Clé du stockage de la page PC (jamais lue par le jeu ; les clés du jeu ne sont pas touchées). */
const DRAFT_KEY = "k-lone:editor-pc:v1";

/** Forme + mot de chaque état (jamais la couleur seule). */
const STATUS_LOOK = {
  [STATUS.VALIDATED]: { icon: "✔", text: "validé" },
  [STATUS.UNVALIDATED]: { icon: "○", text: "non validé" },
  [STATUS.RECHECK]: { icon: "△", text: "à revérifier" },
  [STATUS.INVALID]: { icon: "✕", text: "invalide" },
};

/** Palette par familles (§7.11), construite depuis la table du cœur (options.js, TOOLS). Outil d'une étape suivante, ou
 * qui ferait refuser le niveau (rules.js, toolState) : grisé, avec sa raison écrite. */
const AVAILABLE_STEPS = new Set(["1b", "4d"]);
const PALETTE = [["Sélection", TOOLS.filter((t) => t.family === null)],
  ...Object.entries(FAMILIES).map(([k, name]) => [name, TOOLS.filter((t) => t.family === k)]).filter(([, items]) => items.length)];
const TOOL_HINTS = {
  select: "Cliquez un élément pour le choisir, glissez pour le déplacer, tirez une poignée pour le redimensionner.",
  block: "Tracez un rectangle (clic seul : 64 × 32).", spikes: "Tracez des pointes (clic seul : 64 × 16). Collées sous un bloc, elles pendent.",
  door: "Tracez une porte (clic seul : 20 × 120). Plus large que haute = trappe.", plate: "Cliquez pour poser un bouton, puis reliez-le avec l'outil LIEN.",
  link: "Cliquez un bouton puis une porte (ou l'inverse) : ajoute le lien, ou le retire s'il existe.",
  entry: "Cliquez pour poser le départ (un seul).", exit: "Cliquez pour poser la sortie (une seule).",
  station: "Cliquez pour poser une station (4 au plus). Ses corps, son robot pré-imprimé et son verrou : panneau de droite.",
  squad: "Cliquez pour poser un robot en veille (7 au plus). Son corps : panneau de droite.",
  checkpoint: "Cliquez pour poser un point de contrôle (zone de passage 40 × 80).",
  team: "Équipe finie ajoutée : réglez son ordre et ses corps dans les réglages du niveau.",
};

const $ = (id) => document.getElementById(id);
const reducedMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const clone = (o) => JSON.parse(JSON.stringify(o));

// ---------------------------------------------------------------- état de la page

let relay = null;                         // client du relais (développement seulement)
let persoIds = [];                        // ids connus de levels/perso/
let history = null;                       // historique du niveau (annuler / rétablir)
let source = { kind: "new" };             // d'où vient le niveau : new | file | text | perso {id, mtime}
let savedText = "";                       // texte au dernier enregistrement / ouverture (pour « modifications non enregistrées »)
let verifiedKey = null;                   // clé du dernier état dont la solution a GAGNÉ en rejeu (status.js)
let selection = null, tool = "select", linkFrom = null;
let preview = null, drag = null, cursor = null;
let spaceHeld = false, altHeld = false;
const prefs = { grid: DEFAULT_GRID, gridOn: true, showAllLinks: false };

const doc = () => preview || history.doc;
const view = createView($("edit-canvas"));
const props = createProps($("props"), { act });
const player = createPlayer({
  canvas: $("play-canvas"), reducedMotion, robots: $("play-robots"), chooser: $("play-chooser"), say: (t) => say(t, "warn"),
  onWin: showWin, onReplayEnd: showReplayEnd, onExit: exitPlay, onRestart: () => { $("play-panel").hidden = true; },
});

// ---------------------------------------------------------------- stockage local

function saveDraft() {
  try { localStorage.setItem(DRAFT_KEY, JSON.stringify({ version: 1, draft: { doc: history.doc, source }, prefs })); } catch (_) { /* stockage plein ou interdit */ }
}
function loadStored() {
  try {
    const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || "null");
    if (d && d.prefs) {
      if (GRID_STEPS.includes(d.prefs.grid)) prefs.grid = d.prefs.grid;
      if (typeof d.prefs.gridOn === "boolean") prefs.gridOn = d.prefs.gridOn;
      if (typeof d.prefs.showAllLinks === "boolean") prefs.showAllLinks = d.prefs.showAllLinks;
    }
    if (d && d.draft && d.draft.doc && typeof d.draft.doc === "object" && !Array.isArray(d.draft.doc)) return d.draft;
  } catch (_) { /* brouillon illisible : on repart d'un niveau vide */ }
  return null;
}

// ---------------------------------------------------------------- affichage

function say(text, kind = "") {
  const m = $("message");
  m.textContent = text; m.title = text;
  m.className = "message " + kind;
}

let drawQueued = false;
function requestDraw() {
  if (drawQueued) return;
  drawQueued = true;
  requestAnimationFrame(() => {
    drawQueued = false;
    view.draw({ doc: doc(), selection, grid: { step: prefs.grid, on: prefs.gridOn }, showAllLinks: prefs.showAllLinks, draft: drag && drag.type === "draw" ? draftRect(drag) : null, linkFrom, cursor });
  });
}

function currentStatus() { return displayStatus(history.doc, verifiedKey); }

/** Tout ce qui dépend du niveau ou de la sélection (sauf pendant un glissement : seulement le dessin). */
function refresh() {
  const d = history.doc, st = currentStatus(), look = STATUS_LOOK[st.state];
  $("status").textContent = `${look.icon} ${look.text}`;
  $("status").title = st.errors.join(" ; ");
  if (selection && !rectOf(d, selection)) selection = null;
  props.render({ doc: d, selection, status: st, hint: TOOL_HINTS[tool] });
  renderTools();
  $("btn-undo").disabled = !history.canUndo();
  $("btn-redo").disabled = !history.canRedo();
  $("btn-replay").disabled = !(Array.isArray(d.declaredSolution) && d.declaredSolution.length) || st.state === STATUS.INVALID;
  $("btn-grid").textContent = prefs.gridOn ? "✔ Grille affichée et aimantée" : "Grille coupée (placement libre)";
  $("btn-grid").setAttribute("aria-pressed", String(prefs.gridOn));
  $("btn-links").textContent = prefs.showAllLinks ? "✔ Tous les liens affichés" : "Afficher tous les liens";
  $("btn-links").setAttribute("aria-pressed", String(prefs.showAllLinks));
  $("grid-step").value = String(prefs.grid);
  requestDraw();
}

function renderTools() {
  const box = $("tools"), d = history.doc;
  box.replaceChildren();
  for (const [family, items] of PALETTE) {
    const g = document.createElement("div"); g.className = "pgroup";
    const h = document.createElement("h3"); h.textContent = family; g.append(h);
    for (const { id, icon, label, step } of items) {
      const b = document.createElement("button");
      b.type = "button"; b.className = "tool";
      const st = toolState(d, id);
      const whys = [...(!AVAILABLE_STEPS.has(step) ? [`pas encore : étape ${step}`] : []), ...st.reasons];
      const why = whys.join(" · ");
      b.disabled = !!why;
      if (why) b.title = why;
      b.setAttribute("aria-pressed", String(tool === id));
      const i = document.createElement("span"); i.className = "ic"; i.setAttribute("aria-hidden", "true"); i.textContent = icon;
      const t = document.createElement("span"); t.textContent = (tool === id ? "✔ " : "") + label;
      if (why) { const w = document.createElement("span"); w.className = "why"; w.textContent = why; t.append(w); }
      b.append(i, t);
      if (!why) b.addEventListener("click", () => setTool(id));
      g.append(b);
    }
    box.append(g);
  }
}

function setTool(id) {
  if (id === "team") {                                                    // ÉQUIPE : un champ du niveau, pas un objet à poser
    tool = "select"; linkFrom = null; selection = null;
    if (run(() => setTeam(history.doc, { mode: "FREE", bodies: [rosterOf(history.doc)[0]] }))) say(TOOL_HINTS.team, "good");
    refresh();
    return;
  }
  tool = id; linkFrom = null;
  say(TOOL_HINTS[id]);
  refresh();
}

// ---------------------------------------------------------------- modifications

/** Applique un nouveau niveau (une seule entrée d'historique). */
function commit(next, sel) {
  if (sel !== undefined) selection = sel;
  if (history.apply(next)) saveDraft();
  refresh();
}

/** Lance une opération du cœur ; une impossibilité est expliquée, jamais une exception non rattrapée. */
function run(fn) {
  try {
    const r = fn();
    if (r && r.doc) commit(r.doc, r.ref !== undefined ? r.ref : selection);
    else if (r) commit(r);
    return r;
  } catch (e) {
    if (e instanceof EditError) { say(e.message, "bad"); return null; }
    throw e;
  }
}

/** Actions demandées par le panneau des propriétés. */
function act(op, ...a) {
  const d = history.doc;
  if (op === "move") run(() => moveTo(d, a[0], a[1], a[2]));
  else if (op === "resize") run(() => resizeTo(d, a[0], a[1]));
  else if (op === "prop") run(() => setProp(d, a[0], a[1], a[2]));
  else if (op === "linkMode") run(() => setLinkMode(d, a[0], a[1], a[2]));
  else if (op === "unlink") { const r = run(() => toggleLink(d, a[0], a[1])); if (r) say("Lien retiré.", "good"); }
  else if (op === "name") run(() => setName(d, a[0]));
  else if (op === "duplicate") duplicate();
  else if (op === "delete") removeSelection();
  else if (op === "startMode") {
    const r = switchStartMode(d, a[0]);
    if (r.doc === d) return;
    const what = a[0] === "STATIONS" ? "Passer aux STATIONS" : "Passer au DÉPART UNIQUE";
    if (!window.confirm(`${what} retire : ${r.removed.join(", ")}. Continuer ?`)) return;
    selection = null; commit(r.doc); say(`Mode de départ changé. Retiré : ${r.removed.join(", ")}.`, "good");
  }
  else if (op === "stationBody") run(() => setStationBody(d, a[0], a[1], a[2]));
  else if (op === "stationPre") run(() => setStationPre(d, a[0], a[1]));
  else if (op === "stationUnlock") run(() => setStationUnlock(d, a[0], a[1]));
  else if (op === "budgetTotal") run(() => setBudgetTotal(d, a[0]));
  else if (op === "budgetPer") run(() => setBudgetPer(d, a[0], a[1]));
  else if (op === "rosterBody") run(() => setRosterBody(d, a[0], a[1]));
  else if (op === "startChassis") run(() => chooseStartChassis(d, a[0]));
  else if (op === "team") run(() => setTeam(d, a[0]));
  else if (op === "squadChassis") run(() => setSquadChassis(d, a[0], a[1]));
  else if (op === "gravity") run(() => setLevelGravity(d, a[0]));
  else if (op === "maxCarcasses") run(() => setMaxCarcasses(d, a[0]));
  else if (op === "test") startPlay("play");
  else if (op === "replay") startPlay("replay");
}

const step = () => (altHeld || !prefs.gridOn ? FREE_STEP : prefs.grid);
const snap = (v) => snapTo(v, step());

function removeSelection() {
  if (!selection) return;
  if (!isEditable(history.doc, selection)) { say("Élément non modifiable pour l'instant.", "warn"); return; }
  const r = run(() => removeRef(history.doc, selection));
  if (r) { selection = null; refresh(); }
}
function duplicate() {
  if (!selection) return;
  const s = Math.max(step(), 8);
  run(() => duplicateRef(history.doc, selection, s, s));
}
function nudge(dx, dy) {
  if (!selection || !isEditable(history.doc, selection)) return;
  const r = rectOf(history.doc, selection), s = step(), p = snapPosition(history.doc, selection, r.x + dx * s, r.y + dy * s, s);
  run(() => moveTo(history.doc, selection, p.x, p.y));
}
function undo() { if (history.undo()) { saveDraft(); refresh(); } }
function redo() { if (history.redo()) { saveDraft(); refresh(); } }

// ---------------------------------------------------------------- souris

const screenPt = (e) => { const b = $("edit-canvas").getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; };
function draftRect(dr) {
  const x = Math.min(dr.x0, dr.x1), y = Math.min(dr.y0, dr.y1);
  return { x, y, w: Math.abs(dr.x1 - dr.x0), h: Math.abs(dr.y1 - dr.y0) };
}
function showCoords() {
  const c = cursor ? `x ${+cursor.x.toFixed(2)} · y ${+cursor.y.toFixed(2)}` : "";
  $("coords").textContent = `${c}   zoom ${Math.round(view.cam.zoom * 100)} %   grille ${prefs.gridOn ? (prefs.grid < 1 ? "1/16" : prefs.grid) + " px" : "coupée"}${altHeld ? " (Alt : libre)" : ""}`;
}

const canvas = $("edit-canvas");
canvas.addEventListener("contextmenu", (e) => e.preventDefault());
canvas.addEventListener("pointerdown", (e) => {
  canvas.focus();
  const s = screenPt(e), w = view.toWorld(s.x, s.y), d = history.doc;
  if (e.button === 1 || (e.button === 0 && spaceHeld)) { e.preventDefault(); drag = { type: "pan", sx: s.x, sy: s.y }; canvas.setPointerCapture(e.pointerId); return; }
  if (e.button !== 0) return;
  canvas.setPointerCapture(e.pointerId);
  const tol = 4 / view.cam.zoom;
  if (tool === "select") {
    if (selection && isResizable(d, selection)) {
      const r = rectOf(d, selection), h = view.handleAt(r, s.x, s.y);
      if (h) { drag = { type: "resize", ref: selection, handle: h, orig: r, base: d }; return; }
    }
    const hit = hitTest(d, w.x, w.y, tol);
    selection = hit;
    if (hit && isEditable(d, hit)) { const r = rectOf(d, hit); drag = { type: "move", ref: hit, start: w, orig: { x: r.x, y: r.y }, base: d }; }
    else if (hit) say("Élément non modifiable pour l'instant : conservé tel quel.", "warn");
    refresh();
    return;
  }
  if (tool === "block" || tool === "spikes" || tool === "door") { drag = { type: "draw", kind: tool, x0: snap(w.x), y0: snap(w.y), x1: snap(w.x), y1: snap(w.y) }; requestDraw(); return; }
  if (tool === "plate") { const p = placeOnGrid(PLATE_SIZE, w.x, w.y, step()); run(() => addPlate(d, p.x, p.y)); return; }
  if (tool === "entry") { const p = placeOnGrid(ROBOT_SIZE, w.x, w.y, step()); run(() => setEntry(d, p.x, p.y)); return; }
  if (tool === "exit") { const p = placeOnGrid(EXIT_SIZE, w.x, w.y, step()); run(() => setExit(d, p.x, p.y)); return; }
  if (tool === "station") { const p = placeOnGrid(ROBOT_SIZE, w.x, w.y, step()); run(() => addStation(d, p.x, p.y)); return; }
  if (tool === "squad") { const p = placeOnGrid(ROBOT_SIZE, w.x, w.y, step()); run(() => addSquad(d, p.x, p.y)); return; }
  if (tool === "checkpoint") { const p = placeOnGrid(CHECKPOINT_SIZE, w.x, w.y, step()); run(() => addCheckpoint(d, p.x, p.y)); return; }
  if (tool === "link") linkClick(hitTest(d, w.x, w.y, tol));
});
canvas.addEventListener("pointermove", (e) => {
  const s = screenPt(e), w = view.toWorld(s.x, s.y);
  cursor = w;
  if (drag && drag.type === "pan") { view.panBy(s.x - drag.sx, s.y - drag.sy); drag.sx = s.x; drag.sy = s.y; }
  else if (drag && drag.type === "move") {
    try { const p = snapPosition(drag.base, drag.ref, drag.orig.x + w.x - drag.start.x, drag.orig.y + w.y - drag.start.y, step()); preview = moveTo(drag.base, drag.ref, p.x, p.y); } catch (_) { preview = null; }
  } else if (drag && drag.type === "resize") {
    try { preview = resizeTo(drag.base, drag.ref, resizeRect(drag.orig, drag.handle, snap(w.x), snap(w.y), Math.max(step(), FREE_STEP))); } catch (_) { preview = null; }
  } else if (drag && drag.type === "draw") { drag.x1 = snap(w.x); drag.y1 = snap(w.y); }
  showCoords();
  requestDraw();
});
function endDrag() {
  if (!drag) return;
  const dr = drag; drag = null;
  if (dr.type === "move" || dr.type === "resize") {
    const next = preview; preview = null;
    if (next && next !== dr.base) commit(next);
    else refresh();
  } else if (dr.type === "draw") {
    let r = draftRect(dr);
    if (r.w === 0 || r.h === 0) r = { x: dr.x0, y: dr.y0, ...DEFAULT_SIZE[dr.kind] };     // clic seul : taille par défaut
    run(() => addRect(history.doc, dr.kind, r));
  } else requestDraw();
}
canvas.addEventListener("pointerup", endDrag);
canvas.addEventListener("pointercancel", () => { preview = null; drag = null; refresh(); });
canvas.addEventListener("pointerleave", () => { cursor = drag ? cursor : null; showCoords(); });
canvas.addEventListener("wheel", (e) => {
  e.preventDefault();
  const s = screenPt(e);
  view.zoomAt(Math.exp(-e.deltaY * 0.0015), s.x, s.y);
  showCoords(); requestDraw();
}, { passive: false });

function linkClick(hit) {
  const d = history.doc;
  const ok = (r) => r && (r.kind === "plate" || r.kind === "trap");
  if (!ok(hit)) { linkFrom = null; say("Cliquez un bouton, puis une porte (ou l'inverse).", "warn"); refresh(); return; }
  if (!linkFrom || sameRef(linkFrom, hit)) { linkFrom = sameRef(linkFrom, hit) ? null : hit; selection = hit; say(linkFrom ? "Maintenant, cliquez l'autre élément du lien (Échap : annuler)." : TOOL_HINTS.link); refresh(); return; }
  const plate = linkFrom.kind === "plate" ? linkFrom : hit.kind === "plate" ? hit : null;
  const trap = linkFrom.kind === "trap" ? linkFrom : hit.kind === "trap" ? hit : null;
  linkFrom = null;
  if (!plate || !trap) { say("Un lien relie un bouton à un piège (porte, pointes…).", "warn"); refresh(); return; }
  const r = run(() => toggleLink(d, plate.id, trap.id));
  if (r) say(r.linked ? `Lien ajouté : badge ${linkBadges(history.doc).traps[trap.id]} sur le bouton et le piège.` : "Lien retiré.", "good");
}

// ---------------------------------------------------------------- clavier

const typing = (t) => t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
const dialogOpen = () => [...document.querySelectorAll("dialog")].some((d) => d.open);

window.addEventListener("keydown", (e) => {
  if (player.running) {
    if (e.code === "Escape" && !player.choosing) { e.preventDefault(); exitPlay(); return; }
    player.key(e);
    return;
  }
  if (typing(e.target) || dialogOpen()) return;
  const mod = e.ctrlKey || e.metaKey;
  if (e.key === "Alt") { altHeld = true; e.preventDefault(); showCoords(); return; }
  if (e.code === "Space") { spaceHeld = true; e.preventDefault(); canvas.style.cursor = "grab"; return; }
  if (mod && e.code === "KeyZ") { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
  if (mod && e.code === "KeyY") { e.preventDefault(); redo(); return; }
  if (mod && e.code === "KeyS") { e.preventDefault(); save(); return; }
  if (mod && e.code === "KeyD") { e.preventDefault(); duplicate(); return; }
  if (mod) return;
  if (e.code === "Delete" || e.code === "Backspace") { e.preventDefault(); removeSelection(); return; }
  const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.code];
  if (arrow) { e.preventDefault(); nudge(arrow[0], arrow[1]); return; }
  if (e.code === "KeyT") { e.preventDefault(); startPlay("play"); return; }
  if (e.code === "Escape") {
    if (linkFrom) linkFrom = null; else if (selection) selection = null; else if (tool !== "select") { setTool("select"); return; }
    refresh();
  }
});
window.addEventListener("keyup", (e) => {
  if (player.running) { player.key(e); return; }
  if (e.key === "Alt") { altHeld = false; showCoords(); }
  if (e.code === "Space") { spaceHeld = false; canvas.style.cursor = ""; }
});
window.addEventListener("blur", () => { altHeld = false; spaceHeld = false; canvas.style.cursor = ""; });

// ---------------------------------------------------------------- essai

function startPlay(mode) {
  const d = history.doc;
  const { level, errors } = checkLevel(d);
  if (!level) { say("Le jeu refuse ce niveau, rien n'est lancé : " + errors.join(" ; "), "bad"); return; }
  if (mode === "replay" && !(Array.isArray(d.declaredSolution) && d.declaredSolution.length)) { say("Aucune solution déclarée.", "warn"); return; }
  linkFrom = null; drag = null; preview = null;
  $("play").hidden = false; $("play-panel").hidden = true;
  $("play-hint").textContent = mode === "replay"
    ? "Rejeu de la solution déclarée (aucune touche). R : recommencer · Échap : retour à l'édition"
    : "Essai : touches du jeu (← → ou Q D, saut Espace / ↑ / Z, ⏻ X)" + (level.stations ? " · clic sur une station = imprimer (F G H J aussi)" : "") + (level.stations || level.squad ? " · robots : boutons ou 1 à 4, SWAP E" : "") + ". R : recommencer · Échap : retour à l'édition";
  const st = $("stage");
  player.fitInto(st.clientWidth, st.clientHeight - 30);
  player.start(d, level, mode);
  say(mode === "replay" ? "Rejeu de la solution…" : "Essai en cours : chaque tick est enregistré.");
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();   // Espace ne doit pas recliquer « Tester »
}

function exitPlay() {
  if (!player.running) return;
  player.stop();
  $("play").hidden = true; $("play-panel").hidden = true;
  canvas.focus();
  refresh();
}

function panel(text, buttons) {
  const p = $("play-panel");
  p.replaceChildren();
  const t = document.createElement("p"); t.textContent = text; p.append(t);
  const row = document.createElement("div"); row.className = "row";
  for (const [label, fn, primary] of buttons) {
    const b = document.createElement("button"); b.type = "button"; b.textContent = label; if (primary) b.className = "primary";
    b.addEventListener("click", fn); row.append(b);
  }
  p.append(row);
  p.hidden = false;
  const first = row.querySelector("button"); if (first) first.focus();
}

function showWin(r) {
  panel(`✔ Gagné en ${(r.ticks / 60).toFixed(1)} s, ${r.deaths} mort${r.deaths > 1 ? "s" : ""}.`, [
    ["Déclarer comme solution", () => declare(r.rec), true],
    ["Recommencer (R)", () => { $("play-panel").hidden = true; player.restart(); }],
    ["Retour à l'édition (Échap)", exitPlay],
  ]);
}

/** La partie gagnée devient la solution, seulement si son REJEU gagne aussi (preuve). */
function declare(rec) {
  const runs = rle(rec), lv = player.level, d = player.doc;
  const rep = replay(lv, runs);
  if (rep.phase !== "WON") { say(`Solution refusée : son rejeu ne gagne pas (fin : ${rep.phase}, ${rep.ticks} ticks).`, "bad"); return; }
  const next = setSolution(d, runs);
  exitPlay();
  commit(next);
  verifiedKey = gameplayKey(next);
  refresh();
  say(`Solution déclarée : niveau validé (${(rep.ticks / 60).toFixed(1)} s). Enregistrez-le (Ctrl+S).`, "good");
}

function showReplayEnd(won) {
  if (won) verifiedKey = gameplayKey(player.doc); else verifiedKey = null;
  panel(won ? "✔ La solution déclarée gagne : niveau validé." : "△ La solution déclarée ne gagne pas : niveau à revérifier (elle est gardée).", [
    ["Rejouer encore (R)", () => { $("play-panel").hidden = true; player.restart(); }],
    ["Retour à l'édition (Échap)", exitPlay, true],
  ]);
}

// ---------------------------------------------------------------- ouvrir

const dirty = () => formatLevel(history.doc) !== savedText;
const confirmLeave = () => !dirty() || window.confirm("Le niveau en cours a des modifications non enregistrées. Le remplacer quand même ?");

/** Met un niveau dans la page (historique vidé, vue recadrée, état vérifié par rejeu). */
function load(d, src) {
  history.reset(d);
  source = src; selection = null; linkFrom = null; preview = null; drag = null;
  savedText = formatLevel(d);
  verifiedKey = verify(d).verifiedKey;
  view.fit(typeof d.width === "number" && d.width > 0 ? d.width : 1280);
  saveDraft(); refresh();
}

/** Ouvre un texte : refusé en entier s'il est illisible ou invalide (jamais à moitié accepté), le niveau en cours reste. */
function openText(text, src) {
  const p = parseLevelFile(text);
  if (!p.ok) { say(p.error + " Rien n'a été ouvert.", "bad"); return false; }
  const { level, errors } = checkLevel(p.doc);
  if (!level) { say("Niveau invalide, rien n'a été ouvert : " + errors.join(" ; "), "bad"); return false; }
  load(p.doc, src);
  say(`Ouvert. État : ${currentStatus().state}.`, "good");
  return true;
}

async function refreshPerso() {
  if (!relay) return;
  const ul = $("perso-list");
  try {
    const r = await relay.listLevels();
    persoIds = r.levels.map((l) => l.id);
    ul.replaceChildren();
    if (!r.levels.length) { const li = document.createElement("li"); li.textContent = "Aucun niveau pour l'instant."; ul.append(li); }
    for (const l of r.levels) {
      const li = document.createElement("li"), span = document.createElement("span"), b = document.createElement("button");
      span.textContent = `${l.name || "(sans nom)"} — ${l.id} — ${new Date(l.mtime).toLocaleString("fr-FR")}`;
      b.type = "button"; b.textContent = "Ouvrir";
      b.addEventListener("click", () => { $("dlg-perso").close(); openPerso(l.id); });
      li.append(span, b); ul.append(li);
    }
  } catch (e) {
    ul.replaceChildren();
    say("Liste de levels/perso/ impossible à lire : le serveur de développement est-il lancé ? (" + e.message + ")", "bad");
  }
}

async function openPerso(id) {
  if (!confirmLeave()) return;
  try { const { text, mtime } = await relay.readLevel(id); openText(text, { kind: "perso", id, mtime }); } catch (e) { say(e.message, "bad"); }
}

// ---------------------------------------------------------------- enregistrer / exporter

/**
 * Contrôle commun avant enregistrement ou export : niveau invalide refusé (il reste dans le brouillon), id « perso-… »
 * donné si besoin, solution REJOUÉE et état recalculé.
 * @returns {Object|null} résultat de saveCheck, ou null si refusé
 */
function prepareExport() {
  let c = saveCheck(history.doc);
  if (!c.ok) { say("Niveau invalide : il reste dans le brouillon de la page, rien n'est enregistré ni exporté. " + c.errors.join(" ; "), "bad"); return null; }
  if (!isPersoId(history.doc.id)) {
    const old = history.doc.id, next = { ...clone(history.doc), id: newLevelId(history.doc.name, persoIds) };
    commit(next);
    source = { kind: "new" };
    c = saveCheck(history.doc);
    say(`Nouvel identifiant « ${next.id} » (au lieu de « ${old} ») : les niveaux de l'éditeur commencent par « perso- ».`, "warn");
  }
  verifiedKey = c.verifiedKey;
  refresh();
  return c;
}

const kindOf = (state) => (state === STATUS.VALIDATED ? "good" : "warn");

async function saveToPerso(c) {
  const d = history.doc;
  let r = await relay.saveLevel(d, false);
  if (r.code === "exists") {
    const when = new Date(r.mtime).toLocaleString("fr-FR");
    if (!window.confirm(`Remplacer « ${r.name || d.id} » (${d.id}.json, enregistré le ${when}) ?`)) { say("Rien n'a été remplacé.", "warn"); return; }
    const mtime = source.kind === "perso" && source.id === d.id ? source.mtime : r.mtime;   // fichier ouvert : remplacé seulement s'il n'a pas changé depuis
    r = await relay.saveLevel(d, true, mtime);
  }
  if (!r.ok) { say(r.error || "Enregistrement refusé.", "bad"); return; }
  source = { kind: "perso", id: d.id, mtime: r.mtime };
  savedText = formatLevel(d);
  saveDraft(); refresh();
  await refreshPerso();
  say(`Enregistré dans ${r.file}. État : ${c.state}. ${c.warning}`, kindOf(c.state));
}

function download(c) {
  const d = history.doc;
  const url = URL.createObjectURL(new Blob([formatLevel(d)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url; a.download = `${d.id}.json`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  savedText = formatLevel(d);
  refresh();
  say(`Fichier « ${d.id}.json » téléchargé. État : ${c.state}. ${c.warning}`, kindOf(c.state));
}

async function save() {
  const c = prepareExport();
  if (!c) return;
  if (relay) await saveToPerso(c); else download(c);
}

async function copyText() {
  const c = prepareExport();
  if (!c) return;
  const text = formatLevel(history.doc);
  try {
    await navigator.clipboard.writeText(text);
    say(`Texte copié : collez-le dans l'import du téléphone. État : ${c.state}. ${c.warning}`, kindOf(c.state));
  } catch (_) {
    $("preview").textContent = text; $("dlg-text").showModal();
    const sel = window.getSelection(), range = document.createRange();
    range.selectNodeContents($("preview")); sel.removeAllRanges(); sel.addRange(range);
    say("Copie automatique impossible : le texte est sélectionné, faites Ctrl+C. " + c.warning, "warn");
  }
}

// ---------------------------------------------------------------- démarrage

async function start() {
  if (import.meta.env.DEV) relay = await import("./relay-client.js");
  const mode = $("mode");
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
  if (relay && local) {
    mode.textContent = "Serveur de développement : « Enregistrer » écrit dans levels/perso/ (jamais de remplacement sans confirmation).";
    $("btn-perso").hidden = false;
  } else if (relay) {
    mode.textContent = `Page ouverte par l'adresse réseau : l'écriture n'est permise que depuis ce PC (http://localhost:${location.port}/editor.html). « Enregistrer » télécharge le fichier.`;
    mode.classList.add("off");
    relay = null;
  } else {
    mode.textContent = "Page sans serveur : « Enregistrer » télécharge le fichier. L'écriture dans levels/perso/ demande « npm run editor ».";
    mode.classList.add("off");
  }
  const stored = loadStored();
  history = createHistory(emptyLevel(newLevelId("Nouveau niveau", [])));
  view.resize();
  await refreshPerso();
  if (stored) {
    const { level } = checkLevel(stored.doc);
    load(stored.doc, stored.source || { kind: "new" });
    savedText = "";                                          // brouillon repris : on ne sait pas s'il a été enregistré
    if (!level) say("Brouillon repris (encore invalide : posez au moins un départ et une sortie).", "warn");
    else say("Brouillon repris.", "");
  } else { load(history.doc, { kind: "new" }); say("Niveau vide : posez des blocs, un départ et une sortie, puis Tester (T)."); }

  $("btn-new").addEventListener("click", () => {
    if (!confirmLeave()) return;
    load(emptyLevel(newLevelId("Nouveau niveau", persoIds)), { kind: "new" });
    say("Niveau vide créé : il reste invalide tant qu'il n'a ni départ ni sortie.", "warn");
  });
  $("btn-open").addEventListener("click", () => { if (confirmLeave()) $("file-input").click(); });
  $("file-input").addEventListener("change", async (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = "";
    if (f) openText(await f.text(), { kind: "file", name: f.name });
  });
  $("btn-paste").addEventListener("click", () => { $("paste-text").value = ""; $("dlg-paste").showModal(); });
  $("paste-ok").addEventListener("click", () => {
    if (!confirmLeave()) return;
    if (openText($("paste-text").value, { kind: "text" })) $("dlg-paste").close();
  });
  $("btn-perso").addEventListener("click", async () => { await refreshPerso(); $("dlg-perso").showModal(); });
  $("btn-refresh").addEventListener("click", refreshPerso);
  $("btn-save").addEventListener("click", save);
  $("btn-save").textContent = relay ? "Enregistrer dans levels/perso/ (Ctrl+S)" : "Enregistrer : télécharger (Ctrl+S)";
  $("btn-copy").addEventListener("click", copyText);
  $("btn-text").addEventListener("click", () => { $("preview").textContent = formatLevel(history.doc); $("dlg-text").showModal(); });
  $("btn-undo").addEventListener("click", undo);
  $("btn-redo").addEventListener("click", redo);
  $("btn-test").addEventListener("click", () => startPlay("play"));
  $("btn-replay").addEventListener("click", () => startPlay("replay"));
  $("btn-fit").addEventListener("click", () => { view.fit(history.doc.width || 1280); requestDraw(); showCoords(); });
  $("btn-grid").addEventListener("click", () => { prefs.gridOn = !prefs.gridOn; saveDraft(); refresh(); showCoords(); });
  $("btn-links").addEventListener("click", () => { prefs.showAllLinks = !prefs.showAllLinks; saveDraft(); refresh(); });
  $("grid-step").addEventListener("change", (e) => { const v = Number(e.target.value); if (GRID_STEPS.includes(v)) { prefs.grid = v; saveDraft(); refresh(); showCoords(); } });
  window.addEventListener("resize", () => {
    view.resize(); requestDraw();
    if (player.running) { const st = $("stage"); player.fitInto(st.clientWidth, st.clientHeight - 30); }
  });
  showCoords();
}

start();
