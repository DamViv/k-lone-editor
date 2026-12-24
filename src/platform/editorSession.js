// ÉDITEUR DU TÉLÉPHONE (refonte du 21/12/2026, remplace l'interface du chantier C) : une couche DOM plein écran au-dessus du jeu.
//  - barre du haut : Menu (Nouveau, Ouvrir, Enregistrer, Renommer, Copier, Coller, Supprimer, Grille, Quitter), Annuler,
//    Rétablir, l'outil actif, ▶ Tester, ⚙ Niveau (réglages du niveau) ;
//  - colonne de gauche : les catégories d'outils (familles du cœur commun) ; une fenêtre propose leurs outils en toutes
//    lettres, grisés avec leur raison ; l'outil choisi reste actif pour poser plusieurs objets ;
//  - zone de dessin : le MÊME dessin que l'éditeur PC (src/editor/view.js) et la même conversion écran ↔ monde
//    (src/render/coords.js) ; toucher un objet le sélectionne et montre au-dessus de lui Propriétés / Copier / Suppr. ;
//  - panneau de droite : le MÊME panneau de propriétés que le PC (src/editor/props.js) ; il se ferme d'un glissé vers la droite.
// Toutes les modifications passent par le cœur commun (src/editor/core/) : mêmes règles, même format, mêmes clés de stockage.
// La mise en page (tailles, positions) est calculée par src/editor/phoneLayout.js (pure, testée).

import { createView } from "../editor/view.js";
import { createProps } from "../editor/props.js";
import {
  createHistory, elementsOf, hitTest, rectOf, isEditable, isResizable, removeRef, duplicateRef, snapTo, resizeTo,
  dragHandle, isDrag, toggleLink, toggleTriggerLink, linkBadges, sameRef, setName, setSolution, EditError, FREE_STEP,
} from "../editor/core/edit.js";
import { TOOLS } from "../editor/core/options.js";
import { toolState } from "../editor/core/rules.js";
import { switchStartMode } from "../editor/core/robots.js";
import { displayStatus, gameplayKey } from "../editor/core/status.js";
import { TOOL_HINTS, DRAW_TOOLS, CLICK_TOOLS, FIELD_TOOLS, ACTIONS, applyFieldTool, applyClickTool, applyDrawTool, moveSnapped, surfaceReach } from "../editor/core/tools.js";
import {
  phoneLayout, categoryPopup, menuPopup, popupLayout, panelRect, visibleStage, actionBar, CATEGORIES, MENU_ITEMS, ACTION_ITEMS,
  GRID_CHOICES, gridLabel, HANDLE_TOUCH_HALF, HIT_TOL, TOUCH,
} from "../editor/phoneLayout.js";
import { validateDoc, newLevelDoc } from "../editor/model.js";
import { exportLevelText, parseLevelText, newCustomId, isValidated } from "./custom.js";
import { copyToClipboard } from "./textModal.js";

// Icônes DESSINÉES (SVG) à côté des mots : certaines polices Android n'ont pas ☰ ▶ ⚙.
const SVG = {
  menu: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M3 6h18M3 12h18M3 18h18" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg>',
  test: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M6 4l14 8-14 8z" fill="currentColor"/></svg>',
  level: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="12" cy="12" r="3.5" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4M4.9 4.9l2.8 2.8M16.3 16.3l2.8 2.8M4.9 19.1l2.8-2.8M16.3 7.7l2.8-2.8" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>',
};
const TOP_LABELS = { menu: "Menu", undo: "Annuler", redo: "Rétablir", test: "Tester", level: "Niveau" };

/**
 * @param {{
 *   win:any, viewport?:()=>{w:number, h?:number, insets:{top:number,left:number,right:number,bottom?:number}},
 *   custom:Object, modal:Object, existingIds:()=>string[],
 *   onTest:(doc:Object, level:Object)=>void, onSaved:(doc:Object)=>void, onDeleted:(id:string)=>void, onExit:()=>void
 * }} d
 */
export function createEditorSession(d) {
  const win = d.win, doc0 = win.document;
  const viewport = () => { const v = d.viewport ? d.viewport() : { w: win.innerWidth, insets: {} }; return { w: v.w, h: v.h || win.innerHeight, insets: v.insets || {} }; };
  const reducedMotion = () => !!(win.matchMedia && win.matchMedia("(prefers-reduced-motion: reduce)").matches);

  // ---------------------------------------------------------------- état
  let open = false, history = null, savedDoc = null, selection = null, tool = "select", linkFrom = null;
  let grid = 16;                                   // réglage de la grille (GRID_CHOICES) ; en mémoire seulement (aucune clé de stockage nouvelle)
  let popup = null;                                // null | { kind: "cat", i } | { kind: "menu" } | { kind: "open" }
  let panel = null;                                // null | "props" | "level"
  let drag = null, preview = null, message = "", messageT = 0, lastNow = 0;
  let statusCache = { doc: null, status: null, validated: false };
  let lay = null, uiKey = "", drawDirty = true, propsKey = null;

  // ---------------------------------------------------------------- DOM
  const el = (tag, cls, text) => { const e = doc0.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const root = el("div", "ped hidden");
  const canvas = el("canvas", "ped-canvas");
  canvas.setAttribute("aria-label", "Zone de dessin du niveau");
  const ui = el("div", "ped-ui");                                 // boutons, fenêtres, barre d'actions (reconstruits quand ils changent)
  const panelEl = el("div", "ped-panel hidden"), panelHead = el("div", "ped-panel-head"), panelBody = el("div", "ped-panel-body props");
  const live = el("div", "ped-live"); live.setAttribute("role", "status"); live.setAttribute("aria-live", "polite");
  panelEl.appendChild(panelHead); panelEl.appendChild(panelBody);
  root.appendChild(canvas); root.appendChild(ui); root.appendChild(panelEl); root.appendChild(live);
  if (doc0.body) doc0.body.appendChild(root);
  const byId = new Map();
  const view = createView(canvas, { dpr: () => win.devicePixelRatio || 1, box: () => (lay ? { left: lay.stage.x, top: lay.stage.y, width: lay.stage.w, height: lay.stage.h } : { left: 0, top: 0, width: 1, height: 1 }) });
  const props = createProps(panelBody, { act });

  const say = (m, secs = 2.6) => { message = m; messageT = secs; live.textContent = m; uiKey = ""; };
  const step = () => (grid === null ? FREE_STEP : grid);
  const docNow = () => (preview || history.doc);
  const dirty = () => !!history && history.doc !== savedDoc;

  /** Statut (valide, validé) : recalculé quand le niveau change (le rejeu de la solution coûte). */
  function status() {
    const doc = history.doc;
    if (statusCache.doc !== doc) {
      const validated = isValidated(doc);
      statusCache = { doc, validated, status: displayStatus(doc, validated ? gameplayKey(doc) : null) };
    }
    return statusCache;
  }

  // ---------------------------------------------------------------- modifications (toutes par le cœur commun)
  function commit(next, sel) {
    if (sel !== undefined) selection = sel;
    if (history.apply(next)) { drawDirty = true; uiKey = ""; }
    if (selection && !rectOf(history.doc, selection)) selection = null;
  }
  /** Lance une opération du cœur ; un refus est dit en mots (jamais une exception non rattrapée). */
  function run(fn) {
    try {
      const r = fn();
      if (r && r.doc) commit(r.doc, r.ref !== undefined ? r.ref : selection);
      else if (r) commit(r);
      return r;
    } catch (e) {
      if (e instanceof EditError) { say(e.message, 4); return null; }
      throw e;
    }
  }
  /** Actions du panneau des propriétés (les mêmes que l'éditeur PC). */
  function act(op, ...a) {
    const doc = history.doc;
    if (ACTIONS[op]) { run(() => ACTIONS[op](doc, ...a)); refreshPanel(); return; }
    if (op === "duplicate") duplicateSel();
    else if (op === "delete") deleteSel();
    else if (op === "startMode") startModeAsk(a[0]);
    else if (op === "test") startTest();
    else if (op === "replay") say("« Rejouer la solution » : sur l'éditeur PC. Ici : Tester, puis finir le niveau.", 4);
    else if (op === "density") say("Contrôles de design : sur l'éditeur PC.");
    refreshPanel();
  }
  async function startModeAsk(mode) {
    const r = switchStartMode(history.doc, mode);
    if (r.doc === history.doc) return;
    const what = mode === "STATIONS" ? "Passer aux STATIONS" : "Passer au DÉPART UNIQUE";
    if ((await d.modal.ask({ title: what + " ?", message: "Cela retire : " + r.removed.join(", ") + ".", okLabel: "Continuer", cancelLabel: "Annuler" })) === null) return;
    selection = null; commit(r.doc); refreshPanel(); say("Mode de départ changé.");
  }
  function duplicateSel() {
    if (!selection) return;
    const s = Math.max(step(), 8);
    run(() => duplicateRef(history.doc, selection, s, s));
  }
  function deleteSel() {
    if (!selection) return;
    if (!isEditable(history.doc, selection)) { say("Élément non modifiable sur le téléphone (ni sur le PC pour l'instant) : conservé tel quel."); return; }
    if (run(() => removeRef(history.doc, selection))) { selection = null; if (panel === "props") panel = null; say("Supprimé (Annuler pour revenir)."); }
  }
  function linkClick(hit) {
    const doc = history.doc;
    const ok = (r) => r && (r.kind === "plate" || r.kind === "trap" || r.kind === "trigger" || r.kind === "hint");   // BULLE D'AIDE : bouton → bulle
    if (!ok(hit)) { linkFrom = null; say("Touchez un bouton ou un déclencheur, puis un piège (ou l'inverse)."); return; }
    if (!linkFrom || sameRef(linkFrom, hit)) { linkFrom = sameRef(linkFrom, hit) ? null : hit; selection = hit; say(linkFrom ? "Maintenant, touchez l'autre élément du lien." : TOOL_HINTS.link); return; }
    const plate = [linkFrom, hit].find((r) => r.kind === "plate" || r.kind === "trigger") || null;
    const trap = [linkFrom, hit].find((r) => r.kind === "trap" || r.kind === "hint") || null;
    linkFrom = null;
    if (trap && trap.kind === "hint" && plate && plate.kind === "trigger") { say("Une bulle d'aide se relie à un bouton, un interrupteur ou un détecteur."); return; }
    if (!plate || !trap) { say("Relier : touchez ce qui commande (bouton, interrupteur, détecteur), puis ce qu'il actionne (porte, laser, pointes, portail, portail antigravité)."); return; }
    const r = run(() => (plate.kind === "trigger" ? toggleTriggerLink(doc, plate.id, trap.id) : toggleLink(doc, plate.id, trap.id)));
    if (r) say(r.linked ? `Lien ajouté : badge ${linkBadges(history.doc)[trap.kind === "hint" ? "hints" : "traps"][trap.id]} sur le bouton et ${trap.kind === "hint" ? "la bulle" : "le piège"}.` : "Lien retiré.", 3.5);
  }
  function setTool(id) {
    popup = null; linkFrom = null;
    if (FIELD_TOOLS.has(id)) { tool = "select"; if (run(() => applyFieldTool(history.doc, id))) say(TOOL_HINTS[id], 4); refreshPanel(); return; }
    if (id === tool) id = "select";                                    // 2e appui sur l'outil actif : il se termine
    tool = id;
    say(TOOL_HINTS[id] ? TOOL_HINTS[id].replace(/Cliquez/g, "Touchez").replace(/cliquez/g, "touchez").replace(/clic seul/g, "toucher seul") : "", 4);
  }

  // ---------------------------------------------------------------- interface (DOM)
  /** Outils d'une catégorie : ceux du cœur commun, grisés avec leur raison (mêmes règles que le PC). */
  function toolsOf(family) {
    return TOOLS.filter((t) => t.family === family).map((t) => {
      const on = t.id === "loops" && !!history.doc.loops;               // INTERRUPTEUR « Permettre boucles temporelles » : oui / non
      const st = on ? { ok: true, reasons: [] } : toolState(history.doc, t.id);
      return { id: "tool:" + t.id, label: t.label + (t.id === "loops" ? (on ? " : oui" : " : non") : ""), disabled: !st.ok, reasons: st.reasons, active: tool === t.id || on };
    });
  }
  /** Description de tout ce qui est affiché (boutons et positions) : pure, comparée pour ne reconstruire que si elle change. */
  function describe() {
    const st = status(), out = { top: [], column: [], popup: null, actions: null, panel: null };
    const t = lay.top, curTool = TOOLS.find((x) => x.id === tool);
    out.top.push({ id: "menu", label: TOP_LABELS.menu, icon: "menu", rect: t.menu, active: popup && popup.kind === "menu" });
    out.top.push({ id: "undo", label: TOP_LABELS.undo, rect: t.undo, disabled: !history.canUndo() });
    out.top.push({ id: "redo", label: TOP_LABELS.redo, rect: t.redo, disabled: !history.canRedo() });
    // plus de bouton « Sélectionner » (22/12/2026) : toucher un objet le sélectionne avec n'importe quel outil. Pendant une pose,
    // ce bouton nomme l'outil en cours et le termine ; sans outil, il le rappelle seulement (désactivé).
    out.top.push(tool === "select"
      ? { id: "tool", label: "Aucun outil", sub: "touchez un objet pour le choisir", rect: t.tool, disabled: true, wide: true }
      : { id: "tool", label: `Outil : ${curTool ? curTool.label : tool}`, sub: "touchez ici pour le terminer", rect: t.tool, active: true, wide: true });
    out.top.push({ id: "test", label: TOP_LABELS.test, sub: st.validated ? "validé" : "à valider", icon: "test", rect: t.test, accent: true });
    out.top.push({ id: "level", label: TOP_LABELS.level, icon: "level", rect: t.level, active: panel === "level" });
    CATEGORIES.forEach((c, i) => out.column.push({ id: "cat:" + c.id, label: c.label, lines: c.lines, rect: lay.column[i], active: !!(popup && popup.kind === "cat" && popup.i === i) || (curTool && curTool.family === c.id) }));
    if (popup && popup.kind === "cat") {
      const items = toolsOf(CATEGORIES[popup.i].id), p = categoryPopup(lay, popup.i, items.length);
      out.popup = { title: CATEGORIES[popup.i].label, rect: p.rect, items: items.map((it, k) => ({ ...it, rect: p.items[k] })) };
    } else if (popup && popup.kind === "menu") {
      const p = menuPopup(lay);
      out.popup = { title: "Menu", rect: p.rect, items: MENU_ITEMS.map(([id, label], k) => ({ id, label: id === "grid" ? gridLabel(grid) : label, rect: p.items[k] })) };
    } else if (popup && popup.kind === "open") {
      const list = d.custom.list(), p = popupLayout(lay, lay.stage.x, lay.stage.y, lay.stage.y, Math.max(1, list.length) + 1, 260);
      const items = list.map((lv, k) => ({ id: "open:" + lv.id, label: lv.name || lv.id, rect: p.items[k] }));
      if (!list.length) items.push({ id: "none", label: "Aucun niveau enregistré", disabled: true, reasons: ["Enregistrez d'abord un niveau."], rect: p.items[0] });
      items.push({ id: "popup:close", label: "Fermer", rect: p.items[items.length] });
      out.popup = { title: "Ouvrir", rect: p.rect, items };
    }
    const area = visibleStage(lay, !!panel);
    if (selection && tool !== "link" && !drag && !popup) {
      const r = rectOf(docNow(), selection);
      if (r) {
        const a = view.toScreen(r.x, r.y), b = view.toScreen(r.x + r.w, r.y + r.h);
        const obj = { x: lay.stage.x + a.x, y: lay.stage.y + a.y, w: b.x - a.x, h: b.y - a.y };
        const bar = actionBar(area, obj, lay.font);
        out.actions = { rect: bar.rect, items: ACTION_ITEMS.map(([id, label], k) => ({ id, label, rect: bar.items[k], font: bar.font, disabled: id !== "act:props" && !isEditable(history.doc, selection), reasons: ["Élément non modifiable : conservé tel quel."] })) };
      }
    }
    if (panel) out.panel = { kind: panel, rect: panelRect(lay) };
    out.message = messageT > 0 ? message : "";
    return out;
  }
  function button(item, cls) {
    const b = el("button", "ped-btn " + cls + (item.active ? " on" : "") + (item.disabled ? " off" : "") + (item.accent ? " accent" : ""));
    b.type = "button"; b.dataset.id = item.id;
    b.setAttribute("aria-label", item.label + (item.sub ? " : " + item.sub : "") + (item.disabled ? " (indisponible : " + (item.reasons || []).join(" ") + ")" : ""));
    if (item.active) b.setAttribute("aria-pressed", "true");
    if (item.disabled) b.setAttribute("aria-disabled", "true");
    const r = item.rect;
    if (r) Object.assign(b.style, { left: r.x + "px", top: r.y + "px", width: r.w + "px", height: r.h + "px", minWidth: TOUCH + "px", minHeight: TOUCH + "px" });
    if (item.font) b.style.fontSize = item.font + "px";                // police de la mise en page (les largeurs y sont calculées)
    if (item.icon) { const i = el("span", "ped-ico"); i.innerHTML = SVG[item.icon]; b.appendChild(i); }
    const lab = el("span", "ped-label");
    if (item.lines) item.lines.forEach((l) => lab.appendChild(el("span", "ped-line", l))); else lab.textContent = item.label;
    b.appendChild(lab);
    if (item.sub) b.appendChild(el("span", "ped-sub", item.sub));
    if (item.disabled && item.reasons && item.reasons.length) b.appendChild(el("span", "ped-why", "⊘ " + item.reasons.join(" ")));
    b.addEventListener("click", (e) => { if (e && e.preventDefault) e.preventDefault(); onUi(item.id, item); });
    byId.set(item.id, b);
    return b;
  }
  function buildUi(desc) {
    byId.clear();
    if (ui.replaceChildren) ui.replaceChildren(); else ui.children.length = 0;
    const bar = el("div", "ped-bar"); Object.assign(bar.style, { left: "0px", top: lay.bar.y + "px", width: lay.bar.w + "px", height: lay.bar.h + "px" });
    ui.appendChild(bar);
    for (const it of desc.top) ui.appendChild(button({ ...it, font: lay.font }, "ped-top" + (it.wide ? " ped-tool" : "")));
    for (const it of desc.column) ui.appendChild(button(it, "ped-cat"));
    if (desc.popup) {
      const p = el("div", "ped-pop"); p.setAttribute("role", "dialog"); p.setAttribute("aria-label", desc.popup.title);
      Object.assign(p.style, { left: desc.popup.rect.x + "px", top: desc.popup.rect.y + "px", width: desc.popup.rect.w + "px", height: desc.popup.rect.h + "px" });
      ui.appendChild(p);
      for (const it of desc.popup.items) ui.appendChild(button(it, "ped-item"));
    }
    if (desc.actions) for (const it of desc.actions.items) ui.appendChild(button(it, "ped-act"));
    if (desc.message && !desc.popup) {                                  // pas sur une fenêtre ouverte (menu, catégorie)
      const m = el("div", "ped-msg", desc.message), s = visibleStage(lay, !!panel);
      Object.assign(m.style, { left: s.x + 8 + "px", width: Math.max(TOUCH, s.w - 16) + "px", bottom: viewport().h - (s.y + s.h) + 8 + "px", maxHeight: Math.max(TOUCH, s.h - 16) + "px" });   // ancré en BAS : un message long grandit vers le haut, jamais hors de l'écran
      ui.appendChild(m);
    }
  }
  /** Panneau de droite : propriétés de la sélection, ou réglages du niveau. Rebâti seulement quand le niveau ou la sélection change. */
  function refreshPanel() {
    if (!panel) { panelEl.classList.toggle("hidden", true); propsKey = null; return; }
    const r = panelRect(lay);
    Object.assign(panelEl.style, { left: r.x + "px", top: r.y + "px", width: r.w + "px", height: r.h + "px" });
    panelEl.classList.toggle("hidden", false);
    const key = [history.doc, panel, panel === "props" ? JSON.stringify(selection) : ""];
    if (propsKey && propsKey[0] === key[0] && propsKey[1] === key[1] && propsKey[2] === key[2]) return;
    propsKey = key;
    if (panelHead.replaceChildren) panelHead.replaceChildren(); else panelHead.children.length = 0;
    panelHead.appendChild(el("span", "ped-panel-title", panel === "level" ? "Niveau" : "Propriétés"));
    panelClose = button({ id: "panel:close", label: "Fermer ✕" }, "ped-close"); panelHead.appendChild(panelClose);   // hors de byId (vidé à chaque reconstruction de la barre)
    byId.delete("panel:close");
    props.render({ doc: history.doc, selection: panel === "props" ? selection : null, status: status().status, hint: "Glissez le panneau vers la droite pour le fermer.", prefs: null });
  }
  /** Ouvre le panneau des propriétés ; la vue se décale pour que l'objet reste visible à gauche du panneau. */
  function openProps() {
    panel = "props"; popup = null; refreshPanel();
    const r = selection && rectOf(history.doc, selection);
    if (!r) return;
    const area = visibleStage(lay, true), a = view.toScreen(r.x, r.y), b = view.toScreen(r.x + r.w, r.y + r.h);
    const right = lay.stage.x + b.x, left = lay.stage.x + a.x, limit = area.x + area.w - 12;
    if (right > limit || left < area.x + 12) { const cx = (left + right) / 2, target = area.x + area.w / 2; view.panBy(target - cx, 0); drawDirty = true; }
  }
  function closePanel() { panel = null; refreshPanel(); }

  // ---------------------------------------------------------------- boutons
  function onUi(id, item) {
    if (!open) return;
    uiKey = "";
    if (item && item.disabled) { say((item.reasons || []).join(" ") || "Indisponible.", 4.5); return; }
    if (id.startsWith("cat:")) { const i = CATEGORIES.findIndex((c) => "cat:" + c.id === id); popup = popup && popup.kind === "cat" && popup.i === i ? null : { kind: "cat", i }; return; }
    if (id.startsWith("tool:")) { setTool(id.slice(5)); return; }
    if (id.startsWith("open:")) { popup = null; openStored(id.slice(5)); return; }
    switch (id) {
      case "menu": popup = popup && popup.kind === "menu" ? null : { kind: "menu" }; break;
      case "undo": if (history.undo()) { drawDirty = true; if (selection && !rectOf(history.doc, selection)) selection = null; refreshPanel(); } break;
      case "redo": if (history.redo()) { drawDirty = true; if (selection && !rectOf(history.doc, selection)) selection = null; refreshPanel(); } break;
      case "tool": setTool("select"); break;
      case "test": popup = null; startTest(); break;
      case "level": popup = null; panel = panel === "level" ? null : "level"; refreshPanel(); break;
      case "panel:close": closePanel(); break;
      case "popup:close": popup = null; break;
      case "act:props": openProps(); break;
      case "act:copy": duplicateSel(); refreshPanel(); break;
      case "act:delete": deleteSel(); refreshPanel(); break;
      case "grid": { const i = GRID_CHOICES.indexOf(grid); grid = GRID_CHOICES[(i + 1) % GRID_CHOICES.length]; drawDirty = true; say(gridLabel(grid)); break; }
      case "file:new": popup = null; newLevel(); break;
      case "file:open": popup = { kind: "open" }; break;
      case "file:save": popup = null; save(); break;
      case "file:rename": popup = null; rename(); break;
      case "file:copy": popup = null; copy(); break;
      case "file:paste": popup = null; paste(); break;
      case "file:delete": popup = null; remove(); break;
      case "file:quit": popup = null; quit(); break;
      default: break;
    }
  }

  // ---------------------------------------------------------------- gestes sur la zone de dessin
  const pointers = new Map();
  let pinch = null;
  let panelClose = null;                           // bouton « Fermer » du panneau
  /**
   * Demi-côté de la zone de toucher des poignées (px d’écran) : 24 (48 dp) hors de l’objet ; DANS l’objet, au plus le quart
   * de sa taille à l’écran, pour qu’un petit objet reste saisissable par son milieu (sinon ses poignées le couvrent entier).
   */
  function handleHalf(r, s) {
    const a = view.toScreen(r.x, r.y), b = view.toScreen(r.x + r.w, r.y + r.h);
    const inside = s.x > a.x && s.x < b.x && s.y > a.y && s.y < b.y;
    return inside ? Math.min(HANDLE_TOUCH_HALF, Math.max(4, Math.min(b.x - a.x, b.y - a.y) / 4)) : HANDLE_TOUCH_HALF;
  }
  const screenOf = (e) => view.clientToScreen(e.clientX, e.clientY);
  canvas.addEventListener("pointerdown", (e) => {
    if (!open || d.modal.isOpen()) return;
    if (e.preventDefault) e.preventDefault();
    if (canvas.setPointerCapture) { try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* ignoré */ } }
    const s = screenOf(e);
    pointers.set(e.pointerId, { ...s });                              // COPIE : le doigt suivi bouge, le départ du geste (s0) non
    uiKey = "";
    if (pointers.size >= 2) {                                         // 2e doigt : on abandonne le geste en cours, on pince / fait défiler
      drag = null; preview = null; drawDirty = true;
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, m: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
      return;
    }
    if (popup) { popup = null; drag = { type: "none" }; return; }      // toucher le niveau ferme la fenêtre ouverte
    const doc = history.doc, w = view.toWorld(s.x, s.y), zoom = view.cam.zoom;
    {                                                                  // SÉLECTION AUTOMATIQUE : un objet sous le doigt est choisi, quel que soit l'outil
      if (tool !== "link" && selection && isResizable(doc, selection)) {
        const h = view.handleAt(rectOf(doc, selection), s.x, s.y, handleHalf(rectOf(doc, selection), s));
        if (h) { drag = { type: "resize", ref: selection, handle: h, orig: rectOf(doc, selection), start: w, s0: s, moved: false }; return; }
      }
      const hit = hitTest(doc, w.x, w.y, tool === "select" || tool === "link" ? HIT_TOL / zoom : 0, 1 / zoom);   // outil de pose : sans marge (poser juste au-dessus du sol reste possible)
      if (tool === "link") { drag = { type: "tap", hit, s0: s }; return; }
      if (hit) { drag = { type: "move", ref: hit, start: w, s0: s, moved: false, orig: rectOf(doc, hit), was: selection }; selection = hit; return; }
      if (tool === "select") { drag = { type: "pan", s0: s, last: s, moved: false }; return; }
      selection = null;                                                // espace vide + outil de pose : on pose (plus bas)
    }
    if (DRAW_TOOLS.has(tool)) { const x0 = snapTo(w.x, step()), y0 = snapTo(w.y, step()); drag = { type: "draw", kind: tool, x0, y0, x1: x0, y1: y0, s0: s }; drawDirty = true; return; }
    drag = { type: "tap", s0: s };                                     // pose par toucher : au relâchement (un 2e doigt l'annule)
  });
  canvas.addEventListener("pointermove", (e) => {
    const p = pointers.get(e.pointerId);
    if (!p || !open) return;
    const s = screenOf(e), prev = { ...p };
    p.x = s.x; p.y = s.y;
    if (pinch && pointers.size >= 2) {
      const [a, b] = [...pointers.values()], n = Math.hypot(a.x - b.x, a.y - b.y) || 1, m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      view.zoomAt(n / pinch.d, m.x, m.y); view.panBy(m.x - pinch.m.x, m.y - pinch.m.y);
      pinch = { d: n, m }; drawDirty = true; uiKey = "";
      return;
    }
    if (!drag) return;
    const w = view.toWorld(s.x, s.y);
    if (drag.type === "pan") { if (!drag.moved && !isDrag(drag.s0, s)) return; drag.moved = true; view.panBy(s.x - drag.last.x, s.y - drag.last.y); drag.last = s; drawDirty = true; return; }
    if ((drag.type === "move" || drag.type === "resize") && !drag.moved && !isDrag(drag.s0, s)) return;
    const doc = history.doc;
    if (drag.type === "move") {
      drag.moved = true;
      if (!isEditable(doc, drag.ref)) return;
      // bouton, inverseur, station : collés au sol ou au plafond
      try { preview = moveSnapped(doc, drag.ref, drag.orig.x + w.x - drag.start.x, drag.orig.y + w.y - drag.start.y, step(), surfaceReach(view.cam.zoom)); } catch (_) { preview = null; }
    } else if (drag.type === "resize") {
      drag.moved = true;
      try { preview = resizeTo(doc, drag.ref, dragHandle(drag.orig, drag.handle, drag.start, w, step(), Math.max(step(), FREE_STEP))); } catch (_) { preview = null; }
    } else if (drag.type === "draw") { drag.x1 = snapTo(w.x, step()); drag.y1 = snapTo(w.y, step()); }
    drawDirty = true; uiKey = "";
    void prev;
  });
  const finish = (e, cancelled) => {
    if (!pointers.has(e.pointerId)) return;
    const s = screenOf(e);
    pointers.delete(e.pointerId);
    if (pinch) { if (pointers.size === 0) pinch = null; return; }      // après un pincement, rien n'est édité
    const dr = drag; drag = null; uiKey = ""; drawDirty = true;
    if (!dr || cancelled) { preview = null; return; }
    const doc = history.doc, w = view.toWorld(s.x, s.y);
    if (dr.type === "move" || dr.type === "resize") {
      const next = preview; preview = null;
      if (next && next !== doc) { commit(next); refreshPanel(); }
      else if (!dr.moved && dr.type === "move" && !isEditable(doc, dr.ref)) say("Élément non modifiable pour l'instant : conservé tel quel.");
      refreshPanel();
    } else if (dr.type === "pan") { if (!dr.moved) { selection = null; if (panel === "props") closePanel(); } }
    else if (dr.type === "draw") {
      const r = { x: Math.min(dr.x0, dr.x1), y: Math.min(dr.y0, dr.y1), w: Math.abs(dr.x1 - dr.x0), h: Math.abs(dr.y1 - dr.y0) };
      run(() => applyDrawTool(doc, dr.kind, r, step(), surfaceReach(view.cam.zoom))); refreshPanel();
    } else if (dr.type === "tap") {
      if (isDrag(dr.s0, s)) return;                                    // glissé : ce n'était pas un toucher
      if (tool === "link") { linkClick(hitTest(doc, w.x, w.y, HIT_TOL / view.cam.zoom, 1 / view.cam.zoom)); return; }
      if (CLICK_TOOLS.has(tool)) { run(() => applyClickTool(doc, tool, w, step(), surfaceReach(view.cam.zoom))); refreshPanel(); }
    }
  };
  canvas.addEventListener("pointerup", (e) => finish(e, false));
  canvas.addEventListener("pointercancel", (e) => finish(e, true));
  canvas.addEventListener("wheel", (e) => { if (!open) return; if (e.preventDefault) e.preventDefault(); const s = screenOf(e); view.zoomAt(Math.exp(-e.deltaY * 0.0015), s.x, s.y); drawDirty = true; uiKey = ""; });
  // panneau : un glissé vers la droite le ferme
  let swipe = null;
  panelEl.addEventListener("pointerdown", (e) => { swipe = { x: e.clientX, y: e.clientY }; });
  panelEl.addEventListener("pointerup", (e) => { if (swipe && e.clientX - swipe.x > 60 && Math.abs(e.clientY - swipe.y) < 50) closePanel(); swipe = null; });

  // ---------------------------------------------------------------- fichiers
  function save() {
    const v = validateDoc(history.doc);
    if (!v.level || v.errors.length) { say("Impossible d'enregistrer : " + (v.errors[0] || "niveau invalide"), 5); panel = "level"; refreshPanel(); return false; }
    d.custom.put(history.doc);
    savedDoc = history.doc;
    d.onSaved(history.doc);
    say("Niveau « " + history.doc.name + " » enregistré.");
    return true;
  }
  async function rename() {
    const v = await d.modal.ask({ title: "Nom du niveau (40 caractères au plus)", value: history.doc.name, okLabel: "Valider" });
    if (v === null) return;
    if (run(() => setName(history.doc, v))) say("Renommé.");
    refreshPanel();
  }
  async function copy() {
    const text = exportLevelText(history.doc);
    if (await copyToClipboard(win, text)) { say("Niveau copié : collez-le où vous voulez."); return; }
    await d.modal.ask({ title: "Copiez ce texte", message: "Sélectionnez tout le texte ci-dessous et copiez-le (appui long → Copier).", value: text, multiline: true, readOnly: true, cancelLabel: null, okLabel: "Fermer" });
  }
  async function confirmLoseChanges(what) {
    if (!dirty()) return true;
    return (await d.modal.ask({ title: what, message: "Les modifications non enregistrées seront perdues.", okLabel: "Continuer", cancelLabel: "Rester" })) !== null;
  }
  async function paste() {
    const text = await d.modal.ask({ title: "Coller un texte", message: "Collez ici le texte d'un niveau (appui long → Coller).", value: "", multiline: true, okLabel: "Importer" });
    if (text === null) return;
    const r = parseLevelText(text, d.existingIds());
    if (!r.ok) { say(r.error, 5); return; }
    if (!(await confirmLoseChanges("Remplacer le niveau en cours ?"))) return;
    openDoc(r.doc);
    say(r.validated ? "Niveau importé (validé)." : "Niveau importé : à tester pour le valider.", 4);
  }
  async function openStored(id) {
    const lv = d.custom.get(id);
    if (!lv) return;
    if (!(await confirmLoseChanges("Ouvrir un autre niveau ?"))) return;
    openDoc(lv); savedDoc = history.doc;
    say("Niveau « " + lv.name + " » ouvert.");
  }
  async function newLevel() {
    if (!(await confirmLoseChanges("Créer un nouveau niveau ?"))) return;
    openDoc(newLevelDoc(newCustomId(d.existingIds()), "Mon niveau"));
  }
  async function remove() {
    if (!d.custom.has(history.doc.id)) { say("Ce niveau n'est pas enregistré : rien à supprimer."); return; }
    const ok = await d.modal.ask({ title: "Supprimer « " + history.doc.name + " » ?", message: "Cette action est définitive.", okLabel: "Supprimer", cancelLabel: "Garder" });
    if (ok === null) return;
    const id = history.doc.id;
    d.custom.remove(id); d.onDeleted(id); close(); d.onExit();
  }
  async function quit() {
    if (dirty()) {
      const saveFirst = await d.modal.ask({ title: "Enregistrer avant de quitter ?", message: "Le niveau a été modifié.", okLabel: "Enregistrer", cancelLabel: "Non" });
      if (saveFirst !== null) { if (!save()) return; }
      else if ((await d.modal.ask({ title: "Abandonner les modifications ?", message: "Elles seront perdues.", okLabel: "Abandonner", cancelLabel: "Retour" })) === null) return;
    }
    close(); d.onExit();
  }
  function startTest() {
    const v = validateDoc(history.doc);
    if (!v.level || v.errors.length) { say(v.errors[0] || "Ce niveau ne peut pas être joué.", 5); return; }
    d.onTest(history.doc, v.level);
  }

  // ---------------------------------------------------------------- ouverture, rendu
  function openDoc(docJson) {
    history = createHistory(JSON.parse(JSON.stringify(docJson)));
    savedDoc = history.doc; selection = null; tool = "select"; linkFrom = null; popup = null; panel = null; drag = null; preview = null;
    attach(true);
  }
  function attach(fit) {
    open = true; root.classList.toggle("hidden", false);
    layoutNow();
    if (fit) view.fit(history.doc.width || 1280);
    uiKey = ""; drawDirty = true; refreshPanel();
  }
  function close() { open = false; popup = null; panel = null; root.classList.toggle("hidden", true); pointers.clear(); pinch = null; drag = null; refreshPanel(); }
  function layoutNow() {
    const v = viewport();
    const next = phoneLayout(v.w, v.h, v.insets);
    if (!lay || JSON.stringify(next) !== JSON.stringify(lay)) {
      lay = next;
      Object.assign(canvas.style, { left: lay.stage.x + "px", top: lay.stage.y + "px", width: lay.stage.w + "px", height: lay.stage.h + "px" });
      uiKey = ""; drawDirty = true;
    }
  }

  return {
    get open() { return open; },
    get doc() { return history ? history.doc : null; },
    get selection() { return selection; },
    get tool() { return tool; },
    get panel() { return panel; },
    get popup() { return popup; },
    get grid() { return grid; },
    get dirty() { return dirty(); },
    get validated() { return !!history && status().validated; },
    get layout() { return lay; },
    view, root, canvas,
    openDoc, close, onUi, save, startTest, say,
    /** Ce qui est affiché (tests). */
    describe: () => describe(),
    /** Le bouton DOM d'un id (tests). */
    find: (id) => (id === "panel:close" ? (panel ? panelClose : null) : byId.get(id) || null),
    /** L'éditeur couvre tout l'écran : pas de barre du jeu au-dessus. */
    barHeight: () => 0,
    /** Pendant un test : l'éditeur se cache ; le document est conservé. */
    suspend() { open = false; root.classList.toggle("hidden", true); pointers.clear(); drag = null; },
    /** Retour du test : même vue. */
    resume() { attach(false); },
    /** Le test est gagné : la partie jouée (déjà vérifiée par le rejeu) devient la solution. */
    applyTestResult(runs, deaths, ticks) {
      const n = setSolution(history.doc, runs);
      n.sacrificesRequired = deaths;
      n.maxDurationS = Math.max(30, Math.ceil((ticks / 60) * 1.6) + 5);
      commit(n); refreshPanel();
      say(`Niveau validé : ${deaths} mort${deaths > 1 ? "s" : ""}, ${(ticks / 60).toFixed(1)} s.`, 4);
    },
    /** Dessin (appelé par la boucle de l'application). */
    render(nowMs) {
      if (!open) return;
      const dt = lastNow ? Math.max(0, Math.min((nowMs - lastNow) / 1000, 0.1)) : 0; lastNow = nowMs;
      if (messageT > 0) { messageT -= dt; if (messageT <= 0) uiKey = ""; }
      layoutNow();
      if (drawDirty) {
        drawDirty = false;
        const dr = drag && drag.type === "draw" ? { x: Math.min(drag.x0, drag.x1), y: Math.min(drag.y0, drag.y1), w: Math.abs(drag.x1 - drag.x0), h: Math.abs(drag.y1 - drag.y0) } : null;
        view.draw({ doc: docNow(), selection, grid: { step: grid === null ? 16 : Math.max(grid, 8), on: grid !== null }, showAllLinks: false, draft: dr, linkFrom, cursor: null });
      }
      const desc = describe(), key = JSON.stringify(desc);
      if (key !== uiKey) { uiKey = key; buildUi(desc); }
      void reducedMotion;
    },
    /** Touches (ordinateur) : true si la touche a servi. */
    onKey(e) {
      if (!open) return false;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.code === "KeyZ") { onUi(e.shiftKey ? "redo" : "undo"); return true; }
      if (mod && e.code === "KeyY") { onUi("redo"); return true; }
      if (e.code === "Delete" || e.code === "Backspace") { deleteSel(); refreshPanel(); uiKey = ""; return true; }
      if (e.code === "Escape") {
        uiKey = "";
        if (popup) popup = null; else if (panel) closePanel(); else if (linkFrom) linkFrom = null; else if (selection) selection = null; else if (tool !== "select") setTool("select"); else return false;
        return true;
      }
      return false;
    },
  };
}
