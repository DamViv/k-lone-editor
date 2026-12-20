// GESTES DE L'ÉDITEUR (doigts, souris, molette) : décide, pour chaque doigt, s'il manipule un BOUTON, ÉDITE le niveau, ou
// fait défiler / zoomer la vue. Règle d'or pour un éditeur tactile : un deuxième doigt ANNULE l'édition en cours et ne fait
// que pincer/défiler : on ne modifie jamais un niveau par accident en voulant zoomer.
//
//   1 doigt sur un bouton       -> le bouton se déclenche au RELÂCHEMENT, s'il est encore dessus
//   1 doigt dans le monde       -> le contrôleur (poser, dessiner, déplacer, redimensionner) ou, sur du vide, défiler
//   2 doigts                    -> pincer = zoom, déplacer les deux = défiler ; l'édition en cours est annulée
//   molette                     -> zoom sous le pointeur

import { hitEditorUi } from "./ui.js";

/**
 * @param {EventTarget} el Élément qui reçoit les évènements (le canvas).
 * @param {{
 *   active:()=>boolean, toScreen:(cx:number,cy:number)=>{x:number,y:number}, layout:()=>Object,
 *   view:{toWorld:(sx:number,sy:number)=>{x:number,y:number}, pan:(dx:number,dy:number)=>void, pinch:(f:number,ax:number,ay:number)=>void, zoom:()=>number},
 *   ctl:Object, onUi:(id:string)=>void
 * }} d
 */
export function createEditorPointer(el, d) {
  const pointers = new Map();            // pointerId -> { x, y } en pixels logiques d'écran
  let mode = null;                       // null | "ui" | "edit" | "pan" | "pinch" | "none"
  let uiTarget = null;
  let pinchDist = 0;

  const world = (s) => d.view.toWorld(s.x, s.y);
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) || 1;
  const pts = () => [...pointers.values()];
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

  el.addEventListener("pointerdown", (e) => {
    if (!d.active()) return;
    if (e.preventDefault) e.preventDefault();
    if (el.setPointerCapture) { try { el.setPointerCapture(e.pointerId); } catch (_) { /* ignoré */ } }
    const s = d.toScreen(e.clientX, e.clientY);
    pointers.set(e.pointerId, { ...s });
    if (pointers.size === 1) {
      const ui = hitEditorUi(d.layout(), s.x, s.y);
      if (ui) { mode = "ui"; uiTarget = ui; return; }
      if (s.y < 72 || s.y > 640) { mode = "none"; return; }                 // dans une barre, entre deux boutons
      const w = world(s);
      mode = d.ctl.down(w.x, w.y, d.view.zoom()) === "pan" ? "pan" : "edit";
    } else if (pointers.size === 2) {
      if (mode === "edit") d.ctl.cancel();                                  // un 2e doigt : on abandonne l'édition
      mode = "pinch";
      const [a, b] = pts(); pinchDist = dist(a, b);
    }
  });

  el.addEventListener("pointermove", (e) => {
    const p = pointers.get(e.pointerId);
    if (!p || !d.active()) return;
    const s = d.toScreen(e.clientX, e.clientY);
    const prev = { x: p.x, y: p.y };
    p.x = s.x; p.y = s.y;
    if (mode === "edit") { const w = world(s); d.ctl.move(w.x, w.y, d.view.zoom()); }
    else if (mode === "pan") d.view.pan(s.x - prev.x, s.y - prev.y);
    else if (mode === "pinch" && pointers.size >= 2) {
      const [a, b] = pts();
      const m = mid(a, b), n = dist(a, b);
      d.view.pinch(n / pinchDist, m.x, m.y);
      pinchDist = n;
      const other = pts().find((q) => q !== p);
      const oldMid = mid(prev, other);
      d.view.pan(m.x - oldMid.x, m.y - oldMid.y);
    }
  });

  const finish = (e, cancelled) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    const s = d.toScreen(e.clientX, e.clientY);
    pointers.delete(e.pointerId);
    if (mode === "ui") {
      const still = hitEditorUi(d.layout(), s.x, s.y);
      if (!cancelled && uiTarget && still && still.id === uiTarget.id && !uiTarget.disabled) d.onUi(uiTarget.id);
      mode = null; uiTarget = null;
    } else if (mode === "edit") {
      if (cancelled) d.ctl.cancel(); else { const w = world(s); d.ctl.up(w.x, w.y, d.view.zoom()); }
      mode = null;
    } else if (mode === "pinch") {
      if (pointers.size === 1) mode = "pan";                               // il reste un doigt : il continue à faire défiler (jamais à éditer)
      else if (pointers.size === 0) mode = null;
    } else if (pointers.size === 0) mode = null;
  };
  el.addEventListener("pointerup", (e) => finish(e, false));
  el.addEventListener("pointercancel", (e) => finish(e, true));
  el.addEventListener("lostpointercapture", (e) => finish(e, true));

  el.addEventListener("wheel", (e) => {
    if (!d.active()) return;
    if (e.preventDefault) e.preventDefault();
    const s = d.toScreen(e.clientX, e.clientY);
    d.view.pinch(Math.exp(-e.deltaY * 0.0015), s.x, s.y);
  });

  return { get mode() { return mode; }, reset() { pointers.clear(); mode = null; uiTarget = null; } };
}
