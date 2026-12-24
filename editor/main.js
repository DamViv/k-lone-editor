// ÉDITEUR PC, étape 1b (docs/ETUDE-EDITEUR.md §7.8 à §7.11, §8) : créer un petit niveau à la souris, le jouer dans le vrai
// moteur, déclarer la solution, l'enregistrer, le rouvrir.
// Deux façons de servir cette page :
//  - `npm run editor` (serveur de dev) : « Enregistrer » écrit dans levels/perso/ par le relais (relay-client.js) ;
//  - `npm run editor:build` (dist-editor/, sans serveur) : « Enregistrer » télécharge le fichier ; le relais n'existe pas
//    (le code sous import.meta.env.DEV disparaît du build, contrôlé par tools/check-dist.mjs).
// Toute la logique de niveau vient du cœur commun src/editor/core/ ; ce fichier relie l'interface (souris, clavier,
// panneaux) aux opérations pures du cœur.

import { formatLevel, parseLevelFile, isPersoId } from "../src/editor/core/io.js";
import { makeLevelLink, QR_MAX_CHARS } from "../src/editor/core/share.js";
import { drawQr } from "./qr.js";
import { STATUS, checkLevel, verify, displayStatus, gameplayKey, saveCheck } from "../src/editor/core/status.js";
import { emptyLevel, newLevelId } from "../src/editor/core/doc.js";
import {
  EditError, createHistory, snapTo, GRID_STEPS, DEFAULT_GRID, FREE_STEP, DEFAULT_SIZE, PLATE_SIZE, ROBOT_SIZE, EXIT_SIZE,
  addRect, addPlate, setEntry, setExit, moveTo, snapPosition, placeOnGrid, resizeTo, dragHandle, isDrag, removeRef, duplicateRef, setProp, setName, setSolution,
  toggleLink, setLinkMode, hitTest, rectOf, isEditable, isResizable, sameRef, linkBadges, addCleaner, toggleTriggerLink, CLEANER_SIZE,
} from "../src/editor/core/edit.js";
import {
  setOption, setWidth, setView, setSeed, setRequires, setActivation, setLoops, setTether, setStationTether, setStationGravity,
  setDifficulty, setTags, setDesignNotes,
} from "../src/editor/core/settings.js";
import { designChecks, DENSITY_PX } from "../src/editor/core/checks.js";
import { LOOP_TICKS_DEFAULT } from "../src/core/constants.js";
import {
  switchStartMode, addStation, setStationBody, setStationPre, setStationUnlock, setBudgetTotal, setBudgetPer, setRosterBody, chooseStartChassis,
  setTeam, addSquad, setSquadChassis, addCheckpoint, setLevelGravity, setMaxCarcasses, rosterOf, CHECKPOINT_SIZE,
} from "../src/editor/core/robots.js";
import { rle, replay } from "../src/core/replay.js";
import { FAMILIES, TOOLS } from "../src/editor/core/options.js";
import { toolState } from "../src/editor/core/rules.js";
import { createView } from "../src/editor/view.js";
import { createProps } from "../src/editor/props.js";
import { TOOL_HINTS, DRAW_TOOLS, CLICK_TOOLS, FIELD_TOOLS, ACTIONS, applyFieldTool, applyClickTool, applyDrawTool, moveSnapped, surfaceReach } from "../src/editor/core/tools.js";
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
const AVAILABLE_STEPS = new Set(["1b", "4a", "4b", "4c", "4d", "4e"]);
/** Longueur du fil proposée quand on l'ajoute (px ; réglable ensuite, 40 à 2000). */
/** Outils qui se TRACENT (rectangle ; clic seul = taille par défaut). */
// (plus de groupe « Sélection » depuis le 22/12/2026 : cliquer un objet le sélectionne avec n'importe quel outil ; Échap
// ou un 2e clic sur l'outil actif termine l'outil)
const PALETTE = [...Object.entries(FAMILIES).map(([k, name]) => [name, TOOLS.filter((t) => t.family === k)]).filter(([, items]) => items.length)];

const $ = (id) => document.getElementById(id);
const reducedMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const clone = (o) => JSON.parse(JSON.stringify(o));

// ---------------------------------------------------------------- état de la page

let relay = null;                         // client du relais (développement seulement)
let dirHandle = null;                     // dossier choisi par File System Access (page construite, Chrome / Edge)
let persoIds = [];                        // ids connus de levels/perso/
let history = null;                       // historique du niveau (annuler / rétablir)
let source = { kind: "new" };             // d'où vient le niveau : new | file | text | perso {id, mtime}
let savedText = "";                       // texte au dernier enregistrement / ouverture (pour « modifications non enregistrées »)
let verifiedKey = null;                   // clé du dernier état dont la solution a GAGNÉ en rejeu (status.js)
let selection = null, tool = "select", linkFrom = null;
let preview = null, drag = null, cursor = null;
let spaceHeld = false, altHeld = false;
const prefs = { grid: DEFAULT_GRID, gridOn: true, showAllLinks: false, density: DENSITY_PX, folded: [] };   // folded : familles repliées de la palette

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
      if (Number.isInteger(d.prefs.density) && d.prefs.density >= 320) prefs.density = d.prefs.density;
      if (Array.isArray(d.prefs.folded)) prefs.folded = d.prefs.folded.filter((f) => PALETTE.some(([name]) => name === f) || STATIC_FOLDS.includes(f));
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
  props.render({ doc: d, selection, status: st, hint: TOOL_HINTS[tool], prefs });
  renderTools();
  renderChecks(d);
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

/** Groupes FIXES de la palette (editor.html, attribut data-fold) qui se replient aussi : « Grille et affichage ». */
const STATIC_FOLDS = ["Grille et affichage"];
/** Replie ou déplie les groupes fixes selon prefs.folded ; leur titre devient un bouton (une seule fois). */
function renderStaticFolds() {
  for (const g of document.querySelectorAll(".palette .pgroup[data-fold]")) {
    const name = g.dataset.fold, folded = prefs.folded.includes(name), h = g.querySelector("h3");
    let hb = h.querySelector(".pfold");
    if (!hb) {
      hb = document.createElement("button"); hb.type = "button"; hb.className = "pfold"; h.replaceChildren(hb);
      hb.addEventListener("click", () => { prefs.folded = prefs.folded.includes(name) ? prefs.folded.filter((f) => f !== name) : [...prefs.folded, name]; saveDraft(); renderStaticFolds(); });
    }
    hb.textContent = (folded ? "▸ " : "▾ ") + name; hb.setAttribute("aria-expanded", String(!folded));
    g.classList.toggle("folded", folded);
    for (const c of g.children) if (c !== h) c.hidden = folded;
  }
}

function renderTools() {
  const box = $("tools"), d = history.doc;
  box.replaceChildren();
  for (const [family, items] of PALETTE) {
    // FAMILLE REPLIABLE (24/12/2026) : son titre la replie ou la déplie (mémorisé avec les réglages de l'éditeur) ; repliée,
    // seul l'outil actif reste visible
    const folded = prefs.folded.includes(family);
    const g = document.createElement("div"); g.className = "pgroup" + (folded ? " folded" : "");
    const h = document.createElement("h3"), hb = document.createElement("button");
    hb.type = "button"; hb.className = "pfold"; hb.textContent = (folded ? "▸ " : "▾ ") + family; hb.setAttribute("aria-expanded", String(!folded));
    hb.addEventListener("click", () => { prefs.folded = folded ? prefs.folded.filter((f) => f !== family) : [...prefs.folded, family]; saveDraft(); renderTools(); });
    h.append(hb); g.append(h);
    for (const { id, icon, label, step } of items) {
      if (folded && tool !== id) continue;
      const b = document.createElement("button");
      b.type = "button"; b.className = "tool";
      const on = id === "loops" && !!d.loops;                              // INTERRUPTEUR « Permettre boucles temporelles » : oui / non
      const st = on ? { reasons: [] } : toolState(d, id);
      const whys = [...(!AVAILABLE_STEPS.has(step) ? [`pas encore : étape ${step}`] : []), ...st.reasons];
      const why = whys.join(" · ");
      b.disabled = !!why;
      if (why) b.title = why;
      b.setAttribute("aria-pressed", String(tool === id));
      const i = document.createElement("span"); i.className = "ic"; i.setAttribute("aria-hidden", "true"); i.textContent = icon;
      const t = document.createElement("span"); t.textContent = (tool === id ? "✔ " : "") + label + (id === "loops" ? (on ? " : oui" : " : non") : "");
      if (why) { const w = document.createElement("span"); w.className = "why"; w.textContent = why; t.append(w); }
      b.append(i, t);
      if (!why) b.addEventListener("click", () => setTool(id));
      g.append(b);
    }
    box.append(g);
  }
}

/** CONTRÔLES DE DESIGN (étape 6) : alertes en direct ; cliquer une alerte choisit l'objet en cause et le cadre. */
function renderChecks(d) {
  const box = $("checks"), list = designChecks(d, { density: prefs.density });
  box.replaceChildren();
  if (!list.length) return;
  const h = document.createElement("span"); h.className = "cklabel"; h.textContent = `Contrôles (${list.length}) :`; box.append(h);
  for (const a of list.slice(0, 40)) {
    const b = document.createElement("button"); b.type = "button"; b.className = "ck"; b.textContent = a.text;
    b.addEventListener("click", () => {
      if (a.ref && rectOf(history.doc, a.ref)) selection = a.ref;
      if (a.rect) view.frame(a.rect);
      refresh(); showCoords();
    });
    box.append(b);
  }
}

function setTool(id) {
  if (FIELD_TOOLS.has(id)) {                                              // BOUCLES, FIL, ÉQUIPE : des champs du niveau, pas des objets à poser
    tool = "select"; linkFrom = null; selection = null;
    if (run(() => applyFieldTool(history.doc, id))) say(TOOL_HINTS[id], "good");
    refresh();
    return;
  }
  if (id === tool && id !== "select") id = "select";                     // 2e clic sur l'outil actif : il se termine
  tool = id; linkFrom = null;
  say(id === "select" ? "Plus d'outil de pose : cliquez un objet pour le sélectionner." : TOOL_HINTS[id] + " Un clic sur un objet existant le sélectionne ; Échap termine l'outil.");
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
  if (ACTIONS[op] && op !== "unlink" && op !== "width") { run(() => ACTIONS[op](d, ...a)); return; }   // actions du cœur (src/editor/core/tools.js)
  else if (op === "unlink") { const r = run(() => toggleLink(d, a[0], a[1])); if (r) say("Lien retiré.", "good"); }
  else if (op === "duplicate") duplicate();
  else if (op === "delete") removeSelection();
  else if (op === "startMode") {
    const r = switchStartMode(d, a[0]);
    if (r.doc === d) return;
    const what = a[0] === "STATIONS" ? "Passer aux STATIONS" : "Passer au DÉPART UNIQUE";
    if (!window.confirm(`${what} retire : ${r.removed.join(", ")}. Continuer ?`)) return;
    selection = null; commit(r.doc); say(`Mode de départ changé. Retiré : ${r.removed.join(", ")}.`, "good");
  }
  else if (op === "width") { if (run(() => setWidth(d, a[0]))) { view.fit(a[0]); requestDraw(); } }
  else if (op === "density") { prefs.density = a[0]; saveDraft(); refresh(); }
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

// clic → « écran » de la vue par l'image du canvas telle qu'elle est affichée (src/editor/view.js, src/render/coords.js)
const screenPt = (e) => view.clientToScreen(e.clientX, e.clientY);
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
  if (tool !== "link") {                                                   // SÉLECTION AUTOMATIQUE : un objet sous le clic est sélectionné, quel que soit l'outil
    if (selection && isResizable(d, selection)) {
      const r = rectOf(d, selection), h = view.handleAt(r, s.x, s.y);
      if (h) { drag = { type: "resize", ref: selection, handle: h, orig: r, base: d, start: w, s0: s, moved: false }; return; }
    }
    const hit = hitTest(d, w.x, w.y, tool === "select" ? tol : 0, 1 / view.cam.zoom);   // outil de pose : sans marge (poser juste au-dessus du sol reste possible)
    if (hit || tool === "select") {                                        // (espace vide + outil de pose : on pose, plus bas)
      selection = hit;
      if (hit && isEditable(d, hit)) { const r = rectOf(d, hit); drag = { type: "move", ref: hit, start: w, s0: s, moved: false, orig: { x: r.x, y: r.y }, base: d }; }
      else if (hit) say("Élément non modifiable pour l'instant : conservé tel quel.", "warn");
      refresh();
      return;
    }
    selection = null;
  }
  if (DRAW_TOOLS.has(tool)) { drag = { type: "draw", kind: tool, x0: snap(w.x), y0: snap(w.y), x1: snap(w.x), y1: snap(w.y) }; requestDraw(); return; }
  if (CLICK_TOOLS.has(tool)) { run(() => applyClickTool(d, tool, w, step(), surfaceReach(view.cam.zoom))); return; }   // (outils à pose par clic : src/editor/core/tools.js)
  if (tool === "link") linkClick(hitTest(d, w.x, w.y, tol, 1 / view.cam.zoom));
});
canvas.addEventListener("pointermove", (e) => {
  const s = screenPt(e), w = view.toWorld(s.x, s.y);
  cursor = w;
  if (drag && drag.type === "pan") { view.panBy(s.x - drag.sx, s.y - drag.sy); drag.sx = s.x; drag.sy = s.y; }
  else if (drag && (drag.type === "move" || drag.type === "resize") && !drag.moved && !isDrag(drag.s0, s)) { /* encore un clic : rien ne bouge */ }
  else if (drag && drag.type === "move") {
    drag.moved = true;
    // bouton, inverseur, station : collés au sol ou au plafond
    try { preview = moveSnapped(drag.base, drag.ref, drag.orig.x + w.x - drag.start.x, drag.orig.y + w.y - drag.start.y, step(), surfaceReach(view.cam.zoom)); } catch (_) { preview = null; }
  } else if (drag && drag.type === "resize") {
    drag.moved = true;
    try { preview = resizeTo(drag.base, drag.ref, dragHandle(drag.orig, drag.handle, drag.start, w, step(), Math.max(step(), FREE_STEP))); } catch (_) { preview = null; }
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
    const r = draftRect(dr);                                             // clic seul : taille par défaut (vue fixe : un écran entier)
    if (run(() => applyDrawTool(history.doc, dr.kind, r, step(), surfaceReach(view.cam.zoom))) && dr.kind === "view") say("Limites du niveau posées (bas collé à 720). Cliquez leur bord ou leur étiquette pour les sélectionner (déplacer, redimensionner, Suppr).", "good");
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
  const ok = (r) => r && (r.kind === "plate" || r.kind === "trap" || r.kind === "trigger" || r.kind === "hint");   // BULLE D'AIDE : bouton → bulle
  if (!ok(hit)) { linkFrom = null; say("Cliquez un bouton ou un déclencheur, puis un piège (ou l'inverse).", "warn"); refresh(); return; }
  if (!linkFrom || sameRef(linkFrom, hit)) { linkFrom = sameRef(linkFrom, hit) ? null : hit; selection = hit; say(linkFrom ? "Maintenant, cliquez l'autre élément du lien (Échap : annuler)." : TOOL_HINTS.link); refresh(); return; }
  const plate = [linkFrom, hit].find((r) => r.kind === "plate" || r.kind === "trigger") || null;
  const trap = [linkFrom, hit].find((r) => r.kind === "trap" || r.kind === "hint") || null;
  linkFrom = null;
  if (trap && trap.kind === "hint" && plate && plate.kind === "trigger") { say("Une bulle d'aide se relie à un bouton, un interrupteur ou un détecteur.", "warn"); refresh(); return; }
  if (!plate || !trap) { say("Relier : cliquez ce qui commande (bouton, interrupteur, détecteur), puis ce qu'il actionne (porte, laser, pointes, portail, portail antigravité).", "warn"); refresh(); return; }
  const r = run(() => (plate.kind === "trigger" ? toggleTriggerLink(d, plate.id, trap.id) : toggleLink(d, plate.id, trap.id)));
  if (r) say(r.linked ? `Lien ajouté : badge ${linkBadges(history.doc)[trap.kind === "hint" ? "hints" : "traps"][trap.id]} sur le bouton et ${trap.kind === "hint" ? "la bulle" : "le piège"}.` : "Lien retiré.", "good");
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
    : "Essai : touches du jeu (← → ou Q D, saut Espace / ↑ / Z, ⏻ X)" + (level.stations ? " · clic sur une station = imprimer (F G H J aussi)" : "") + (level.stations || level.squad ? " · robots : boutons ou 1 à 4, SWAP E" : "") + " · vue : molette, glisser, Z = zoom, C = recentrer. R : recommencer · Échap : retour à l'édition";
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

/** FILE SYSTEM ACCESS (étape 5, page construite) : écrit `<id>.json` dans le dossier choisi ; remplacement confirmé. */
async function saveToDir(c) {
  const d = history.doc, name = `${d.id}.json`;
  let exists = true;
  try { await dirHandle.getFileHandle(name); } catch (_) { exists = false; }
  if (exists && !window.confirm(`Remplacer « ${name} » dans le dossier « ${dirHandle.name} » ?`)) { say("Rien n'a été remplacé.", "warn"); return; }
  try {
    if ((await dirHandle.queryPermission({ mode: "readwrite" })) !== "granted" && (await dirHandle.requestPermission({ mode: "readwrite" })) !== "granted") throw new Error("permission refusée");
    const w = await (await dirHandle.getFileHandle(name, { create: true })).createWritable();
    await w.write(formatLevel(d)); await w.close();
  } catch (e) { say(`Écriture dans « ${dirHandle.name} » impossible (${e.message}) : rien n'a été écrit. Choisissez un autre dossier ou téléchargez.`, "bad"); return; }
  savedText = formatLevel(d); saveDraft(); refresh();
  say(`Enregistré dans « ${dirHandle.name}/${name} ». État : ${c.state}. ${c.warning}`, kindOf(c.state));
}

async function save() {
  const c = prepareExport();
  if (!c) return;
  if (relay) await saveToPerso(c); else if (dirHandle) await saveToDir(c); else download(c);
}

/** VOIR SUR TÉLÉPHONE (étape 5, serveur de dev) : enregistre, puis affiche en grand l'adresse ?essai= du niveau. */
async function showOnPhone() {
  const c = prepareExport();
  if (!c) return;
  if (!(source.kind === "perso" && source.id === history.doc.id && !dirty())) await saveToPerso(c);   // déjà enregistré tel quel : pas de nouvelle écriture
  if (source.kind !== "perso" || source.id !== history.doc.id) return;    // pas enregistré : rien à montrer
  let ips = [];
  try { ips = await relay.lanAddresses(); } catch (e) { say(e.message, "bad"); return; }
  const port = location.port ? ":" + location.port : "";
  $("phone-url").textContent = ips.length ? ips.map((ip) => `http://${ip}${port}/?essai=${history.doc.id}`).join("\n") : "Aucune adresse réseau trouvée : ce PC est-il relié au Wi-Fi ?";
  $("dlg-phone").showModal();
}

async function copyText() {
  const c = prepareExport();
  if (!c) return;
  if (c.warning && !window.confirm(`${c.warning}\nExporter quand même ?`)) { say("Export annulé.", "warn"); return; }   // AVERTIR sans refuser (§9, choix 4)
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

/** QR POUR LE TÉLÉPHONE : le niveau (solution déclarée comprise) en lien klone://import compressé, affiché en grand QR. */
async function qrForPhone() {
  const c = prepareExport();
  if (!c) return;
  if (c.warning && !window.confirm(`${c.warning}\nExporter quand même ?`)) { say("Export annulé.", "warn"); return; }   // comme « Copier le texte »
  let r;
  try { r = await makeLevelLink(history.doc); } catch (e) { say("QR impossible (compression indisponible dans ce navigateur) : utilisez « Copier le texte ».", "bad"); return; }
  if (!r.ok) { say(r.error, "bad"); return; }
  const side = Math.min(window.innerWidth * 0.9, window.innerHeight - 260, 820);
  const q = drawQr($("qr-canvas"), r.link, Math.max(240, side));
  $("qr-info").textContent = `« ${history.doc.name} » : ${r.chars} caractères compressés (au plus ${QR_MAX_CHARS}), QR version ${q.version}. État : ${c.state}.`;
  $("dlg-qr").showModal();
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
    mode.textContent = "Page sans serveur : « Enregistrer » télécharge le fichier" + (window.showDirectoryPicker ? ", ou l'écrit dans un dossier choisi (Chrome / Edge)." : ".") + " L'écriture dans levels/perso/ demande « npm run editor ».";
    mode.classList.add("off");
  }
  if (!relay && window.showDirectoryPicker) {                              // FILE SYSTEM ACCESS : en option, sur la page construite
    $("btn-dir").hidden = false;
    $("btn-dir").addEventListener("click", async () => {
      try { dirHandle = await window.showDirectoryPicker({ mode: "readwrite" }); } catch (_) { return; }   // fenêtre fermée : rien ne change
      $("btn-save").textContent = `Enregistrer dans « ${dirHandle.name} » (Ctrl+S)`;
      say(`Dossier choisi : « ${dirHandle.name} ». « Enregistrer » y écrira <id>.json (remplacement toujours confirmé).`, "good");
    });
  }
  if (relay) { $("btn-phone").hidden = false; $("btn-phone").addEventListener("click", showOnPhone); }
  const stored = loadStored();
  renderStaticFolds();                                       // « Grille et affichage » : repliée ou non (réglages mémorisés)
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
  $("btn-qr").addEventListener("click", qrForPhone);
  $("btn-text").addEventListener("click", () => { $("preview").textContent = formatLevel(history.doc); $("dlg-text").showModal(); });
  $("btn-undo").addEventListener("click", undo);
  $("btn-redo").addEventListener("click", redo);
  $("btn-test").addEventListener("click", () => startPlay("play"));
  $("btn-replay").addEventListener("click", () => startPlay("replay"));
  $("btn-fit").addEventListener("click", () => { view.fit(history.doc.width || 1280); requestDraw(); showCoords(); });
  $("btn-grid").addEventListener("click", () => { prefs.gridOn = !prefs.gridOn; saveDraft(); refresh(); showCoords(); });
  $("btn-links").addEventListener("click", () => { prefs.showAllLinks = !prefs.showAllLinks; saveDraft(); refresh(); });
  $("grid-step").addEventListener("change", (e) => { const v = Number(e.target.value); if (GRID_STEPS.includes(v)) { prefs.grid = v; saveDraft(); refresh(); showCoords(); } });
  // la ZONE change de taille sans la fenêtre (bandeau des contrôles, panneaux) : on redessine (le dessin remesure la zone)
  if (typeof ResizeObserver === "function") new ResizeObserver(() => requestDraw()).observe(canvas);
  // mise à l'échelle de Windows ou zoom du navigateur : devicePixelRatio change (parfois sans « resize », écran déplacé)
  const watchDpr = () => {
    if (!window.matchMedia) return;
    const mq = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    mq.addEventListener("change", () => { requestDraw(); watchDpr(); }, { once: true });
  };
  watchDpr();
  window.addEventListener("resize", () => {
    view.resize(); requestDraw();
    if (player.running) { const st = $("stage"); player.fitInto(st.clientWidth, st.clientHeight - 30); }
  });
  showCoords();
}

start();
