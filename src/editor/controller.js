// CONTRÔLEUR D'ÉDITION : transforme des gestes (poser / glisser / relever un doigt) en opérations du modèle.
// Aucun affichage, aucun DOM : il reçoit des coordonnées du MONDE (px) et le niveau de zoom (pour des zones tactiles
// qui restent confortables quand on dézoome), et expose l'état à dessiner (outil, sélection, aperçu).
//
// Réponse de down()/move() : "pan" = ce doigt doit FAIRE DÉFILER la vue (il est posé sur du vide, outil Sélection) ;
// "edit" = le contrôleur traite le geste ; "none" = rien à faire.

import { snap, boundsOf, isPowerable, surfaceBelow, validateDoc, MIN_SIZE, normRect, resizedRect, LINK_HELP } from "./model.js";

/** Les outils. "select" déplace, redimensionne et sélectionne ; les autres posent un élément. */
export const TOOLS = ["select", "terrain", "spikes", "laser", "door", "plate", "detector", "entry", "exit", "checkpoint", "portal", "inverter", "janitor", "warden"];
const DRAW_TOOLS = ["terrain", "spikes", "laser", "door"];
const PLACE_TOOLS = ["plate", "detector", "entry", "exit", "checkpoint", "portal", "inverter", "janitor", "warden"];
/** Un doigt qui bouge de moins que ça (px de l'ÉCRAN) reste un simple toucher. */
const SLOP_SCREEN = 10;

/**
 * @param {ReturnType<import("./model.js").createEditorModel>} model
 * @param {{toast?:(msg:string)=>void}} [opts]
 */
export function createEditorController(model, opts = {}) {
  const toast = opts.toast || (() => {});
  let tool = "select";
  let sel = null;
  let linking = false, requiring = false;
  let drag = null;                 // geste en cours : { mode, ... }
  let preview = null;              // aperçu à dessiner : { kind, rect, ok }

  const tolOf = (zoom) => Math.max(10, 26 / zoom);
  const handleR = (zoom) => Math.max(14, 30 / zoom);
  const slop = (zoom) => SLOP_SCREEN / zoom;

  /** Après annuler/rétablir ou une suppression, la sélection peut ne plus exister. */
  function clampSelection() {
    if (sel && !boundsOf(model.doc, sel)) { sel = null; linking = false; requiring = false; }
  }
  model.onChange(clampSelection);

  /** Rectangle par défaut d'un geste "toucher" (sans tirer) pour chaque outil de dessin. */
  function defaultRect(t, x, y) {
    const doc = model.doc;
    const surf = surfaceBelow(doc, x, y - 5);
    if (t === "terrain") return { x: snap(x - 50), y: snap(y - 20), w: 100, h: 40 };
    if (t === "spikes") { const y0 = surf !== null ? surf - 20 : snap(y); return { x: snap(x - 50), y: y0, w: 100, h: 20 }; }
    // laser et porte : un trait vertical du plafond (y=100) au sol
    const bottom = surf !== null ? surf : 640;
    return { x: snap(x - (t === "laser" ? 6 : 10)), y: 100, w: t === "laser" ? 12 : 20, h: Math.max(MIN_SIZE, bottom - 100) };
  }

  /** Nettoyeur posé trop près d'un point d'apparition : le chargeur le refuse. On annule et on le dit. */
  function rejectIfBadCleaner() {
    const v = validateDoc(model.doc);
    if (!v.level && v.errors.some((e) => /spawnSafeRadius/.test(e))) {
      model.undo();
      toast("Trop près du départ ou d'une imprimante : éloignez le Nettoyeur.");
      return true;
    }
    return false;
  }

  function commitPlace(t, x, y) {
    let s = null;
    if (t === "plate") s = model.addPlate(x, y);
    else if (t === "entry") s = model.setEntry(x, y);
    else if (t === "exit") s = model.setExit(x, y);
    else if (t === "checkpoint") { s = model.addCheckpoint(x, y); if (!s) { toast("5 imprimantes au maximum (le départ + 4)."); return; } }
    else if (t === "detector") s = model.addDetector(x, y);
    else if (t === "portal") { s = model.addPortalPair(x, y); if (!s) { toast("Trop d'éléments dans ce niveau."); return; } toast("Deux portails posés : déplacez chacun où vous voulez."); }
    else if (t === "inverter") { s = model.addInverter(x, y); if (!s) { toast("L'inverseur se pose sur un sol, avec une surface (plafond) en face de sa colonne."); return; } }
    else if (t === "janitor" || t === "warden") {
      s = model.addCleaner(t === "janitor" ? "JANITOR" : "WARDEN", x, y);
      if (rejectIfBadCleaner()) return;
    }
    sel = s; tool = "select"; linking = false; requiring = false;
  }

  const api = {
    get tool() { return tool; },
    get selection() { return sel; },
    get linking() { return linking; },
    get requiring() { return requiring; },
    get preview() { return preview; },
    get dragging() { return drag !== null && drag.mode !== "tap"; },

    setTool(t) {
      if (!TOOLS.includes(t)) return false;
      tool = t; linking = false; requiring = false; drag = null; preview = null;
      if (t !== "select") sel = null;
      return true;
    },
    select(s) { sel = s && boundsOf(model.doc, s) ? s : null; linking = false; requiring = false; },

    // ------------------------------------------------------------------ GESTES ------------------------------------------------------------------
    /** Un doigt se pose. Coordonnées du monde (x,y), zoom courant. */
    down(x, y, zoom = 1) {
      preview = null;
      if (DRAW_TOOLS.includes(tool)) { const sx = snap(x), sy = snap(y); drag = { mode: "draw", sx, sy, x0: x, y0: y }; preview = { kind: "draw", rect: { x: sx, y: sy, w: MIN_SIZE, h: MIN_SIZE }, ok: true }; return "edit"; }
      if (PLACE_TOOLS.includes(tool)) { drag = { mode: "place", x0: x, y0: y }; preview = { kind: "place", at: { x, y }, tool, ok: true }; return "edit"; }
      // --- outil Sélection ---
      if ((linking || requiring) && sel && sel.kind === "plate") { drag = { mode: "tap", x0: x, y0: y, link: linking, req: requiring }; return "edit"; }
      if (sel) {
        const h = model.handleAt(sel, x, y, handleR(zoom));
        if (h) { drag = { mode: "resize", handle: h, x0: x, y0: y, orig: boundsOf(model.doc, sel) }; return "edit"; }
      }
      const hit = model.hit(x, y, tolOf(zoom));
      if (hit) { sel = hit; linking = false; requiring = false; drag = { mode: "move", x0: x, y0: y, moved: false, orig: boundsOf(model.doc, hit) }; return "edit"; }
      sel = null; linking = false; requiring = false; drag = { mode: "pan" };
      return "pan";
    },

    /** Le doigt bouge. */
    move(x, y, zoom = 1) {
      if (!drag) return "none";
      if (drag.mode === "pan") return "pan";
      if (drag.mode === "tap") return "edit";
      if (drag.mode === "draw") {
        const r = normRect({ x: drag.sx, y: drag.sy, w: snap(x) - drag.sx, h: snap(y) - drag.sy });
        preview = { kind: "draw", rect: r, ok: true };
        return "edit";
      }
      if (drag.mode === "place") { preview = { kind: "place", at: { x, y }, tool, ok: true }; return "edit"; }
      if (drag.mode === "move") {
        const dx = x - drag.x0, dy = y - drag.y0;
        if (!drag.moved && Math.hypot(dx, dy) < slop(zoom)) return "edit";
        drag.moved = true;
        const o = drag.orig;
        preview = { kind: "move", rect: { x: o.x + snap(dx), y: o.y + snap(dy), w: o.w, h: o.h }, ok: true };
        return "edit";
      }
      if (drag.mode === "resize") {
        const o = drag.orig;
        const dx = x - drag.x0, dy = y - drag.y0;
        preview = { kind: "resize", rect: resizedRect(o, drag.handle, dx, dy), ok: true };
        return "edit";
      }
      return "none";
    },

    /** Le doigt se relève : on valide le geste. */
    up(x, y, zoom = 1) {
      const d = drag; drag = null;
      const pv = preview; preview = null;
      if (!d) return "none";
      if (d.mode === "pan") return "pan";
      if (d.mode === "tap") {
        if (d.link && Math.hypot(x - d.x0, y - d.y0) <= slop(zoom) * 2) linkTap(x, y, zoom);
        if (d.req && Math.hypot(x - d.x0, y - d.y0) <= slop(zoom) * 2) requireTap(x, y, zoom);
        return "edit";
      }
      if (d.mode === "draw") {
        const dragged = Math.hypot(x - d.x0, y - d.y0) > slop(zoom) * 2;
        const r = dragged ? pv.rect : defaultRect(tool, x, y);
        const s = tool === "terrain" ? model.addTerrain(r) : model.addTrap(tool === "spikes" ? "SPIKES" : tool === "laser" ? "LASER" : "DOOR", r);
        sel = s; tool = "select"; linking = false; requiring = false;
        return "edit";
      }
      if (d.mode === "place") { commitPlace(tool, x, y); return "edit"; }
      if (d.mode === "move") {
        if (d.moved && sel) { model.move(sel, x - d.x0, y - d.y0); }
        return "edit";
      }
      if (d.mode === "resize") { if (sel) model.resize(sel, d.handle, x - d.x0, y - d.y0); return "edit"; }
      return "none";
    },

    /** Un deuxième doigt arrive (pincer/défiler) ou le geste est interrompu : on abandonne sans rien valider. */
    cancel() { drag = null; preview = null; },

    // ------------------------------------------------------------------ COMMANDES ------------------------------------------------------------------
    deleteSelection() {
      if (!sel) return false;
      if (sel.kind === "entry" || sel.kind === "exit") { toast("Le départ et la sortie ne se suppriment pas : déplacez-les."); return false; }
      const ok = model.remove(sel);
      if (ok) { sel = null; linking = false; requiring = false; }
      return ok;
    },
    undo() { const ok = model.undo(); clampSelection(); return ok; },
    redo() { const ok = model.redo(); clampSelection(); return ok; },
    /** Touche d'un bouton de propriété de la sélection. */
    pressProperty(id) {
      if (!sel) return false;
      if (id === "require") {
        requiring = !requiring; linking = false;
        if (requiring) toast(model.doc.plates.length > 1 ? "Touchez le bouton qui doit être activé EN PREMIER (touchez-le encore pour le retirer)." : "Posez d'abord un autre bouton : il servira de prérequis.", 3.2);
        return true;
      }
      if (id === "link") {
        linking = !linking; requiring = false;
        if (linking) toast(model.doc.traps.some(isPowerable) ? "Touchez une porte, un laser ou des pointes pour les relier (plusieurs touchers : autre mode)." : "Aucun piège à relier : posez d'abord une porte, un laser ou des pointes.");
        return true;
      }
      return model.cycleProperty(sel, id);
    },
  };

  /** En mode « dépend d'un bouton » : un toucher sur un autre bouton l'ajoute (ou le retire) des prérequis du bouton sélectionné. */
  function requireTap(x, y, zoom) {
    const hit = model.hit(x, y, tolOf(zoom));
    if (!hit || hit.kind !== "plate") { toast("Touchez le bouton qui doit être activé en premier."); return; }
    const r = model.toggleRequire(sel.index, hit.index);
    if (r) toast(r.msg, 3.2);
  }

  /** En mode liaison : un toucher sur un piège relie/délie la plaque sélectionnée. */
  function linkTap(x, y, zoom) {
    const hit = model.hit(x, y, tolOf(zoom));
    if (!hit || hit.kind !== "trap") { toast("Touchez une porte, un laser ou des pointes."); return; }
    const mode = model.cycleLink(sel.index, hit.index);
    if (mode === null) toast("Ce piège ne peut pas être relié à un bouton.");
    else if (mode === "NONE") toast("Lien supprimé.");
    else toast(LINK_HELP[mode] + "  (touchez encore pour changer)", 3.2);
  }

  return api;
}
