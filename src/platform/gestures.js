// Gestes sur la zone de jeu : GLISSER (un doigt ou la souris) déplace la vue, PINCER (deux doigts) ou la
// MOLETTE zoome, DOUBLE-TOUCHER recentre sur le robot. Ces gestes ne commandent JAMAIS le robot (ses boutons
// sont dans les colonnes latérales) : ils ne servent qu'à explorer le niveau.
//
// Tout est exprimé en pixels LOGIQUES d'écran (0..1280 x 0..720) grâce à `toScreen`, donc indépendant de la
// taille réelle du téléphone.

/** Distance (px du téléphone) au-delà de laquelle un toucher devient un GLISSEMENT (en dessous : c'est un simple toucher). */
export const DRAG_THRESHOLD = 8;
/** Deux touchers rapprochés dans ce délai (ms) et cette distance (px) forment un double-toucher. */
export const DOUBLE_TAP_MS = 320;
export const DOUBLE_TAP_PX = 36;

/**
 * @param {EventTarget} el Élément qui reçoit les gestes (le canvas).
 * @param {{
 *   toScreen:(clientX:number, clientY:number)=>{x:number,y:number},
 *   onBegin:()=>void, onPan:(dx:number,dy:number)=>void, onPinch:(factor:number, ax:number, ay:number)=>void,
 *   onEnd:()=>void, onDoubleTap:()=>void,
 *   onTap?:(x:number,y:number)=>boolean   (toucher bref ; renvoie true s'il est CONSOMMÉ, par ex. sur une icône : il ne compte alors pas pour un double-toucher)
 *   now?:()=>number
 * }} h
 */
export function createGestures(el, h) {
  const now = h.now || (() => Date.now());
  const pointers = new Map();                 // pointerId -> { x, y } (px du téléphone)
  let dragging = false;                       // un glissement est en cours
  let downAt = 0, startX = 0, startY = 0, travel = 0;
  let lastTap = { t: -1e9, x: 0, y: 0 };
  let pinchDist = 0;

  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const pts = () => [...pointers.values()];
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const begin = () => { if (!dragging) { dragging = true; h.onBegin(); } };

  el.addEventListener("pointerdown", (e) => {
    if (e.preventDefault) e.preventDefault();
    if (el.setPointerCapture) { try { el.setPointerCapture(e.pointerId); } catch (_) { /* ignoré */ } }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) { downAt = now(); startX = e.clientX; startY = e.clientY; travel = 0; }
    if (pointers.size === 2) { begin(); const [a, b] = pts(); pinchDist = dist(a, b) || 1; }
  });

  el.addEventListener("pointermove", (e) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    const prev = { x: p.x, y: p.y };
    p.x = e.clientX; p.y = e.clientY;
    if (pointers.size === 1) {
      travel = Math.max(travel, Math.hypot(p.x - startX, p.y - startY));
      if (!dragging && travel < DRAG_THRESHOLD) return;       // encore un simple toucher
      begin();
      const a = h.toScreen(prev.x, prev.y), b = h.toScreen(p.x, p.y);
      h.onPan(b.x - a.x, b.y - a.y);
    } else if (pointers.size === 2) {
      const [a, b] = pts();
      const m = mid(a, b);
      const d = dist(a, b) || 1;
      if (pinchDist > 0) h.onPinch(d / pinchDist, h.toScreen(m.x, m.y).x, h.toScreen(m.x, m.y).y);
      pinchDist = d;
      // le déplacement du centre des deux doigts fait aussi glisser la vue
      const other = pts().find((q) => q !== p);
      const oldMid = mid(prev, other);
      const s0 = h.toScreen(oldMid.x, oldMid.y), s1 = h.toScreen(m.x, m.y);
      h.onPan(s1.x - s0.x, s1.y - s0.y);
    }
  });

  const release = (e, cancelled) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (pointers.size === 1) { const q = pts()[0]; startX = q.x; startY = q.y; travel = DRAG_THRESHOLD; pinchDist = 0; }   // il reste un doigt : on continue en glissement
    if (pointers.size === 0) {
      if (dragging) { dragging = false; h.onEnd(); }
      else if (!cancelled && now() - downAt < 450 && travel < DRAG_THRESHOLD) {                                       // un toucher bref
        const s = h.toScreen(e.clientX, e.clientY);
        if (h.onTap && h.onTap(s.x, s.y)) { lastTap = { t: -1e9, x: 0, y: 0 }; return; }                              // consommé (icône...) : pas un double-toucher
        if (now() - downAt >= 300) return;                                                                             // trop long pour un double-toucher
        const t = now();
        if (t - lastTap.t < DOUBLE_TAP_MS && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < DOUBLE_TAP_PX) { h.onDoubleTap(); lastTap = { t: -1e9, x: 0, y: 0 }; }
        else lastTap = { t, x: e.clientX, y: e.clientY };
      }
    }
  };
  el.addEventListener("pointerup", (e) => release(e, false));
  el.addEventListener("pointercancel", (e) => release(e, true));
  el.addEventListener("lostpointercapture", (e) => release(e, true));

  // molette de souris : zoom ancré sous le pointeur (ordinateur)
  el.addEventListener("wheel", (e) => {
    if (e.preventDefault) e.preventDefault();
    const s = h.toScreen(e.clientX, e.clientY);
    h.onBegin();
    h.onPinch(Math.exp(-e.deltaY * 0.0015), s.x, s.y);
    h.onEnd();
  });
}
