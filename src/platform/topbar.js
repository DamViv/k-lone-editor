// BARRE DU HAUT (DOM) : MENU, mini-carte (au rapport du niveau ; la toucher ou y glisser le doigt déplace la caméra), loupe et cible. Elle a sa PROPRE bande, sur toute la largeur de l'écran, au-dessus du
// plateau : elle ne cache jamais le jeu. Ce sont de vrais boutons (zones tactiles confortables), pas des dessins dans le jeu.
//
// Les COMPTEURS (morts, chronomètre, corps laissés, gravité inversée) et les BOUTONS DE CORPS existent en DEUX vues,
// (avec une ÉQUIPE FINIE : en ordre imposé, la FILE des robots remplace les boutons ; en ordre libre, chaque bouton porte son compteur « ×n ») mises à jour par le
// même code : l'une dans la barre, l'autre dans la colonne de gauche des commandes tactiles. dock() montre l'une ou l'autre, d'après la
// mise en page calculée (platform/scale.js, computeScreenLayout) : dans la colonne quand elle a la hauteur, sinon (repli, ou ordinateur
// sans commandes tactiles) dans la barre.

import { drawIcon } from "../render/icons.js";
import { dirOf } from "../core/sense.js";
import { MAX_CARCASSES, REPRINT_TICKS, TICK_RATE, TEAM_MAX } from "../core/constants.js";
import { CONTROL_GEOM } from "./scale.js";
import { squadRoster, SQUAD_BUTTONS, stationSlots } from "./squadui.js";
import { drawBattery, batteryWidth } from "../render/stations.js";
import { miniWidth } from "../render/minimap.js";

/** Hauteur de la BATTERIE (réserve d'impressions des niveaux à stations), px CSS. */
export const BATTERY_H = 18;

/**
 * TAILLES de la barre (px CSS, = dp sur Android), appliquées en style direct par createTopBar : c'est la seule source (le CSS ne fait que
 * l'apparence), donc les tests peuvent les vérifier. Chaque zone tactile fait au moins 48 dp.
 */
export const BAR_SIZES = Object.freeze({
  h: 64,              // hauteur de la barre
  pad: 8, gap: 6,     // marge intérieure (gauche/droite) et espace entre les blocs
  menuW: 64, menuH: 56, menuIcon: 28,
  countersW: 140,     // compteurs, quand ils sont dans la barre (repli / ordinateur)
  slot: 24,           // case « corps laissé »
  robot: 56, robotIcon: 48, robotGap: 6,
  weightDot: 5, weightGap: 2,   // POIDS d'un robot (niveaux à plusieurs robots) : 1 à 4 carrés sous l'icône de son bouton
  // mini-carte : hauteur fixe ; largeur = celle qui garde le RAPPORT de la zone montrée (minimap.js : 92 px pour un niveau 16:9),
  // au moins miniTouch (zone tactile), au plus miniMax ; miniMin = la largeur d'un niveau 16:9 (largeur minimale de la barre)
  miniH: 52, miniMin: 92, miniTouch: 48, miniMax: 380,
  tool: 56, toolIcon: 34, toolGap: 6,
});
/** Hauteur de la barre (px CSS). */
export const BAR_H = BAR_SIZES.h;
const ICON_PX = BAR_SIZES.robotIcon;   // côté des icônes de robots
const SLOT_PX = BAR_SIZES.slot;        // côté d'une case « corps laissé »

/**
 * Largeur MINIMALE de la barre, zones sûres gauche/droite comprises. Par défaut (commandes tactiles avec colonne) : MENU, mini-carte,
 * loupe et cible. En repli (ou sur ordinateur), elle porte aussi les compteurs et, à partir de 2 corps, les boutons de corps.
 * La mini-carte a la largeur qui garde le rapport du niveau (92 px pour un niveau 16:9) : elle ne s'étire plus.
 * @param {number} robots Boutons de corps DANS LA BARRE (0 ou 1 : aucun).  @param {{left?:number,right?:number}} [insets]
 * @param {{counters?:boolean}} [opts] counters : compteurs dans la barre.
 * @returns {number}
 */
export function barMinWidth(robots, insets = {}, { counters = robots > 1 } = {}) {
  const s = BAR_SIZES, withRobots = robots > 1;
  const blocks = [s.menuW, ...(counters ? [s.countersW] : []), ...(withRobots ? [robots * s.robot + (robots - 1) * s.robotGap] : []), s.miniMin, 2 * s.tool + s.toolGap];
  return Math.max(insets.left || 0, s.pad) + Math.max(insets.right || 0, s.pad) + blocks.reduce((a, b) => a + b, 0) + (blocks.length - 1) * s.gap;
}

/** Chronomètre du niveau « m:ss » à partir des ticks de la simulation (60 par seconde). */
export function formatClock(ticks) {
  const s = Math.max(0, Math.floor(ticks / TICK_RATE));
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
}

/**
 * @param {Document} doc
 * @param {HTMLElement} parent  où poser la barre
 * @param {{paintIcon:(g:any, chassis:string, px:number, dead:boolean)=>void, drawMiniMap:(g:any,w:number,h:number,state:any,level:any)=>void,
 *          getLevel:()=>any, getState:()=>any, onMenu:()=>void, onSelect:(i:number)=>void,
 *          onMini:(phase:"begin"|"move"|"end", x:number, y:number, w:number, h:number)=>void, onZoom:()=>void, onRecenter:()=>void}} api
 *   onMini : toucher (begin), glisser (move) et lâcher (end) sur la mini-carte ; x, y en px CSS dans son cadre w × h.
 * @param {{sideParent?:HTMLElement}} [opts] sideParent : conteneur de la vue « colonne » (les commandes tactiles, positionnées à l'écran).
 */
export function createTopBar(doc, parent, api, { sideParent = null } = {}) {
  const el = (tag, cls) => { const e = doc.createElement(tag); e.className = cls; return e; };
  const bar = el("div", "topbar hidden");
  const button = (cls, label) => { const b = el("button", "tb-btn " + cls); b.setAttribute("aria-label", label); return b; };
  const tap = (node, fn) => node.addEventListener("pointerdown", (e) => { if (e.preventDefault) e.preventDefault(); fn(e); });
  const S = BAR_SIZES, sz = (node, w, h) => { if (w !== undefined) node.style.width = w + "px"; if (h !== undefined) node.style.height = h + "px"; };

  /** Une VUE des compteurs et des boutons de corps (la barre en a une, la colonne une autre). */
  function makeView(where) {
    const counters = el("div", "tb-counters" + (where === "side" ? " side" : "")), head = el("div", "tb-head"), row = el("div", "tb-row");
    const deaths = el("span", "tb-deaths"), clock = el("span", "tb-clock"), grav = el("span", "tb-grav hidden"), budget = el("canvas", "tb-budget hidden");
    budget.setAttribute("aria-label", "Réserve d'impressions");
    tap(budget, () => { if (api.onBudget) api.onBudget(); });
    const slotsBox = el("div", "tb-slots");
    const slots = [0, 1, 2, 3].map(() => { const s = el("div", "tb-slot"), c = el("canvas", "ico"); s.appendChild(c); slotsBox.appendChild(s); sz(s, S.slot, S.slot); return { s, c, key: "" }; });
    head.appendChild(deaths); head.appendChild(clock); row.appendChild(slotsBox); row.appendChild(grav); row.appendChild(budget);
    counters.appendChild(head); counters.appendChild(row);
    const robotsBox = el("div", "tb-robots hidden" + (where === "side" ? " side" : ""));
    const robots = [0, 1, 2, 3].map((i) => {
      const b = button("tb-robot hidden", "Robot " + (i + 1)), c = el("canvas", "ico"), n = el("span", "tb-count hidden"), w = el("canvas", "tb-weight hidden");
      b.appendChild(c); b.appendChild(n); b.appendChild(w); robotsBox.appendChild(b);
      tap(b, () => api.onSelect(i));
      return { b, c, n, w, key: "", wkey: "" };
    });
    // FILE d'une équipe en ordre imposé : de petites icônes (pas des boutons), dans l'ordre de sortie
    const queueBox = el("div", "tb-queue hidden" + (where === "side" ? " side" : ""));
    const queue = Array.from({ length: TEAM_MAX }, () => { const q = el("div", "tb-qi hidden"), c = el("canvas", "ico"); q.appendChild(c); queueBox.appendChild(q); sz(q, CONTROL_GEOM.queueIcon, CONTROL_GEOM.queueIcon); return { q, c, key: "" }; });
    return { counters, deaths, clock, grav, budget, slots, robotsBox, robots, queueBox, queue, docked: where === "bar" };
  }
  const main = makeView("bar"), side = makeView("side");

  // --- menu
  const menu = button("tb-menu", "Menu");
  const menuIco = el("canvas", "ico"), menuLbl = el("span", "tb-label"); menuLbl.textContent = "MENU";
  menu.appendChild(menuIco); menu.appendChild(menuLbl);
  tap(menu, () => api.onMenu());
  // --- mini-carte : la toucher ou y glisser le doigt déplace la caméra à cet endroit (app.js). Elle ne choisit plus d'imprimante
  // (15/12/2026) : on choisit une imprimante en la touchant dans le monde.
  const mini = el("canvas", "tb-mini");
  const rectOf = () => { const r = mini.getBoundingClientRect ? mini.getBoundingClientRect() : { left: 0, top: 0, width: 0, height: 0 }; return { left: r.left || 0, top: r.top || 0, w: r.width || 92, h: r.height || 52 }; };
  let miniFinger = null;                                         // doigt qui glisse sur la mini-carte (un seul à la fois)
  const miniAt = (phase, e) => { const r = rectOf(); api.onMini(phase, e.clientX - r.left, e.clientY - r.top, r.w, r.h); };
  mini.addEventListener("pointerdown", (e) => {
    if (e.preventDefault) e.preventDefault();
    if (miniFinger !== null) return;
    miniFinger = e.pointerId;
    if (mini.setPointerCapture) try { mini.setPointerCapture(e.pointerId); } catch { /* doigt déjà relâché */ }
    miniAt("begin", e);
  });
  mini.addEventListener("pointermove", (e) => { if (miniFinger !== null && e.pointerId === miniFinger) miniAt("move", e); });
  for (const t of ["pointerup", "pointercancel"]) mini.addEventListener(t, (e) => { if (miniFinger !== null && e.pointerId === miniFinger) { miniFinger = null; api.onMini("end", 0, 0, 0, 0); } });
  // --- loupe et cible
  const tools = el("div", "tb-tools");
  const zoom = button("tb-tool", "Zoom"), recenter = button("tb-tool", "Recentrer sur le robot");
  const zoomIco = el("canvas", "ico"), recIco = el("canvas", "ico"); zoom.appendChild(zoomIco); recenter.appendChild(recIco);
  tools.appendChild(zoom); tools.appendChild(recenter);
  tap(zoom, () => api.onZoom()); tap(recenter, () => api.onRecenter());
  const reprint = el("div", "tb-reprint hidden");

  for (const n of [menu, main.counters, main.robotsBox, main.queueBox, mini, tools, reprint]) bar.appendChild(n);
  parent.appendChild(bar);
  side.counters.classList.toggle("hidden", true);
  if (sideParent) { sideParent.appendChild(side.counters); sideParent.appendChild(side.robotsBox); sideParent.appendChild(side.queueBox); }

  // --- TAILLES (BAR_SIZES) posées en style direct : la seule source, vérifiable par les tests
  sz(bar, undefined, S.h); bar.style.gap = S.gap + "px";
  sz(menu, S.menuW, S.menuH); sz(menuIco, S.menuIcon, S.menuIcon);
  main.counters.style.width = S.countersW + "px"; main.counters.style.minWidth = S.countersW + "px";
  main.robotsBox.style.gap = S.robotGap + "px";
  for (const r of main.robots) { sz(r.b, S.robot, S.robot); sz(r.c, S.robotIcon, S.robotIcon); }
  for (const r of side.robots) { sz(r.b, CONTROL_GEOM.robot, CONTROL_GEOM.robot); sz(r.c, ICON_PX, ICON_PX); }
  let miniW = S.miniMin;                                         // largeur courante (suit le rapport du niveau, voir update)
  sz(mini, miniW, S.miniH); mini.style.flex = "0 0 auto";
  tools.style.gap = S.toolGap + "px";
  for (const [b, ico] of [[zoom, zoomIco], [recenter, recIco]]) { sz(b, S.tool, S.tool); sz(ico, S.toolIcon, S.toolIcon); }

  const text = (node, t) => { if (node.textContent !== t) node.textContent = t; };
  const paint = (c, px, dpr, fn) => { const size = Math.max(8, Math.round(px * dpr)); c.width = size; c.height = size; const g = c.getContext && c.getContext("2d"); if (g) { if (g.clearRect) g.clearRect(0, 0, size, size); fn(g, size); } };
  const place = (node, r) => { node.style.position = "absolute"; node.style.left = r.x + "px"; node.style.top = r.y + "px"; node.style.width = r.w + "px"; node.style.height = r.h + "px"; };
  let iconsKey = "", where = { counters: "bar", robots: "bar", queue: "bar" }, lastLay = null;

  /** Met à jour UNE vue : compteurs, chronomètre, gravité (seulement si inversée), corps laissés, boutons de corps. */
  function updateView(v, state, level, dpr, showRobots, showQueue) {
    text(v.deaths, "MORTS " + state.deaths);
    text(v.clock, formatClock(state.phase === "WON" && state.winTick >= 0 ? state.winTick : state.tick));
    const inverted = (state.robot ? dirOf(state, state.robot) : state.gravityDir) < 0;   // SENS PAR CORPS : celui du robot contrôlé
    v.grav.classList.toggle("hidden", !inverted);                           // la gravité ne prend de place que quand elle sert
    if (inverted) text(v.grav, "↑ GRAV.");
    v.budget.classList.toggle("hidden", !state.budget);                    // STATIONS : réserve = BATTERIE de cellules (même dessin que les piles)
    if (state.budget) {
      const cap = level.budget ? level.budget.total : state.budget.total, k = state.budget.total + "/" + cap + ":" + dpr;
      if (v.budget.dataset.key !== k) {
        v.budget.dataset.key = k;
        const w = batteryWidth(state.budget.total, cap, BATTERY_H);
        sz(v.budget, w, BATTERY_H);
        v.budget.width = Math.max(1, Math.round(w * dpr)); v.budget.height = Math.max(1, Math.round(BATTERY_H * dpr));
        const g = v.budget.getContext && v.budget.getContext("2d");
        if (g) { if (g.setTransform) g.setTransform(dpr, 0, 0, dpr, 0, 0); if (g.clearRect) g.clearRect(0, 0, w, BATTERY_H); drawBattery(g, state.budget.total, cap, BATTERY_H); }
        v.budget.setAttribute("aria-label", "Réserve : " + state.budget.total + " impression" + (state.budget.total > 1 ? "s" : ""));
      }
    }
    const nSlots = Math.min(4, level.maxCarcasses === undefined ? MAX_CARCASSES : level.maxCarcasses);
    const live = state.carcasses.filter((c) => c.phase !== "DISSOLVING");
    v.slots.forEach((s, i) => {
      s.s.classList.toggle("hidden", i >= nSlots);
      const cc = live[i], k = cc ? cc.chassis + ":" + cc.id + ":" + dpr : "";
      s.s.classList.toggle("full", !!cc);
      if (k !== s.key) { s.key = k; if (cc) paint(s.c, SLOT_PX, dpr, (g, size) => api.paintIcon(g, cc.chassis, size, true)); else paint(s.c, 1, 1, () => {}); }
    });
    // ROBOTS MULTIPLES : les boutons montrent les robots VIVANTS (ordre stable), celui qu'on contrôle est mis en évidence (« sel »),
    // avec son POIDS en carrés ; un toucher demande de passer à ce robot (app.js). Le reste de la fonction est l'équipe habituelle.
    if (state.others) { updateSquad(v, state, level, dpr, showRobots); return; }
    for (const r of v.robots) { r.w.classList.toggle("hidden", true); r.b.classList.toggle("vide", false); }   // « vide » : posé par les niveaux à stations, à retirer ici
    const names = level.roster || [], team = level.team || null, ordered = !!(team && team.mode === "ORDERED");
    // Boutons de corps : masqués en ordre imposé (la file les remplace) ; en ordre libre, un compteur par corps, grisé à 0.
    v.robotsBox.classList.toggle("hidden", ordered || !showRobots || names.length < 2);
    v.robots.forEach((r, i) => {
      r.b.classList.toggle("hidden", i >= names.length);
      r.b.classList.toggle("sel", names[i] === state.nextChassis);
      const left = team && !ordered && state.team && state.team.left ? state.team.left[i] : null;
      r.n.classList.toggle("hidden", left === null || left === undefined);
      if (left !== null && left !== undefined) text(r.n, "×" + left);
      r.b.classList.toggle("off", left === 0);
      const k = (names[i] || "") + ":" + dpr;
      if (i < names.length && k !== r.key) { r.key = k; paint(r.c, ICON_PX, dpr, (g, size) => api.paintIcon(g, names[i], size, false)); }
    });
    // File (ordre imposé) : déjà sortis = K.O. ; en jeu = « cur » ; le suivant = « next » ; tout est K.O. quand l'équipe est épuisée.
    v.queueBox.classList.toggle("hidden", !ordered || !showQueue);
    const bodies = ordered ? team.bodies : [], printed = ordered && state.team ? state.team.next : 0;
    v.queue.forEach((q, i) => {
      q.q.classList.toggle("hidden", i >= bodies.length);
      if (i >= bodies.length) return;
      const lost = state.phase === "LOST", used = lost || i < printed - (state.robot ? 1 : 0), cur = !lost && !!state.robot && i === printed - 1, nxt = !lost && i === printed;
      q.q.classList.toggle("used", used); q.q.classList.toggle("cur", cur); q.q.classList.toggle("next", nxt);
      const k = bodies[i] + ":" + used + ":" + dpr;
      if (k !== q.key) { q.key = k; paint(q.c, CONTROL_GEOM.queueIcon, dpr, (g, size) => api.paintIcon(g, bodies[i], size, used)); }
    });
  }

  /**
   * Boutons des robots vivants (niveaux à `squad` ou à stations) : icône, mise en évidence du robot contrôlé, poids. File masquée.
   * STATIONS : cases FIXES (stationSlots) ; une case vide est invisible (« vide ») mais garde sa place, rien ne saute.
   */
  function updateSquad(v, state, level, dpr, showRobots) {
    const slots = level.stations ? stationSlots(state, level) : null;
    const list = slots || squadRoster(state).slice(0, SQUAD_BUTTONS);
    v.robotsBox.classList.toggle("hidden", !showRobots || !list.some((s) => s));
    v.queueBox.classList.toggle("hidden", true);
    v.robots.forEach((r, i) => {
      const s = list[i];
      r.b.classList.toggle("hidden", slots ? i >= slots.length : !s);
      r.b.classList.toggle("vide", !!slots && i < slots.length && !s);
      r.w.classList.toggle("hidden", !s);
      r.n.classList.toggle("hidden", true);
      if (!s) return;
      r.b.classList.toggle("sel", s.controlled);
      r.b.classList.toggle("off", false);
      r.b.setAttribute("aria-label", "Robot " + (i + 1) + (s.controlled ? " (contrôlé)" : ""));
      const k = s.chassis + ":" + dpr;
      if (k !== r.key) { r.key = k; paint(r.c, ICON_PX, dpr, (g, size) => api.paintIcon(g, s.chassis, size, false)); }
      const wk = s.weight + ":" + dpr;
      if (wk !== r.wkey) { r.wkey = wk; paintWeight(r.w, s.weight, dpr); }
    });
  }
  /** Le poids en carrés (forme lisible sans la couleur), sur une petite plaque sombre : largeur selon le poids, hauteur fixe. */
  function paintWeight(c, n, dpr) {
    const d = S.weightDot, gp = S.weightGap, w = n * d + (n - 1) * gp + 4, h = d + 4;
    sz(c, w, h);
    c.width = Math.max(1, Math.round(w * dpr)); c.height = Math.max(1, Math.round(h * dpr));
    const g = c.getContext && c.getContext("2d");
    if (!g) return;
    if (g.setTransform) g.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (g.clearRect) g.clearRect(0, 0, w, h);
    g.fillStyle = "rgba(4,6,14,0.8)"; g.fillRect(0, 0, w, h);
    g.fillStyle = "#dff7ff";
    for (let i = 0; i < n; i++) g.fillRect(2 + i * (d + gp), 2, d, d);
  }

  return {
    el: bar,
    buttons: { menu, robots: main.robots.map((r) => r.b), zoom, recenter, mini },
    parts: { counters: main.counters, deaths: main.deaths, clock: main.clock, grav: main.grav, budget: main.budget, slots: main.slots.map((s) => s.s), robotsBox: main.robotsBox, counts: main.robots.map((r) => r.n), queueBox: main.queueBox, queue: main.queue.map((q) => q.q), reprint, menuLabel: menuLbl },
    /** La vue « colonne de gauche » (compteurs et boutons de corps), posée dans sideParent. */
    side: { counters: side.counters, deaths: side.deaths, clock: side.clock, grav: side.grav, slots: side.slots.map((s) => s.s), robotsBox: side.robotsBox, robots: side.robots.map((r) => r.b), counts: side.robots.map((r) => r.n), queueBox: side.queueBox, queue: side.queue.map((q) => q.q) },
    setVisible(v) { bar.classList.toggle("hidden", !v); if (!v) { side.counters.classList.toggle("hidden", true); side.robotsBox.classList.toggle("hidden", true); side.queueBox.classList.toggle("hidden", true); } else this.dock(lastLay); },
    /** Texte du bouton de menu (« MENU » en jeu, « ÉDITEUR » quand on teste son propre niveau). */
    setMenuLabel(t) { text(menuLbl, t); },
    /**
     * Range les compteurs et les boutons de corps : dans la colonne de gauche si la mise en page leur y a fait une place
     * (countersInColumn / robotsInColumn), sinon dans la barre.
     * @param {null|{countersInColumn:boolean, robotsInColumn:boolean, groups:null|Object, buttons:null|Object}} lay
     */
    dock(lay) {
      lastLay = lay || null;
      const inCol = (k) => !!(lay && lay.groups && sideParent && lay[k]);
      where = { counters: inCol("countersInColumn") ? "side" : "bar", robots: inCol("robotsInColumn") ? "side" : "bar", queue: inCol("queueInColumn") ? "side" : "bar" };
      main.counters.classList.toggle("hidden", where.counters !== "bar");
      side.counters.classList.toggle("hidden", where.counters !== "side");
      if (where.counters === "side") place(side.counters, lay.groups.counters);
      if (where.robots === "side") lay.buttons.robots.forEach((r, i) => { if (side.robots[i]) place(side.robots[i].b, r); });
      else side.robotsBox.classList.toggle("hidden", true);
      if (where.queue === "side") lay.buttons.queue.forEach((r, i) => { if (side.queue[i]) place(side.queue[i].q, r); });
      else side.queueBox.classList.toggle("hidden", true);
    },
    /** Où sont rangés les compteurs, les boutons de corps et la file (« bar » ou « side »). */
    getDock() { return { ...where }; },
    /** Une image : met à jour les compteurs, les robots, la mini-carte. `dpr` : densité de l'écran. */
    update(state, level, dpr = 1) {
      const key = dpr + "";
      if (key !== iconsKey) {                                                   // icônes fixes (menu, loupe, cible) : redessinées si la densité change
        iconsKey = key;
        paint(menuIco, BAR_SIZES.menuIcon, dpr, (g, s) => drawIcon(g, "burger", s)); paint(zoomIco, BAR_SIZES.toolIcon, dpr, (g, s) => drawIcon(g, "zoom", s)); paint(recIco, BAR_SIZES.toolIcon, dpr, (g, s) => drawIcon(g, "recenter", s));
        for (const v of [main, side]) { for (const r of v.robots) { r.key = ""; r.wkey = ""; } for (const s of v.slots) s.key = ""; }
      }
      updateView(main, state, level, dpr, where.robots === "bar", where.queue === "bar");
      if (where.counters === "side" || where.robots === "side" || where.queue === "side") updateView(side, state, level, dpr, where.robots === "side", where.queue === "side");
      const rep = state.phase === "REPRINTING";                                  // progression de la réimpression, le long du bas de la barre
      reprint.classList.toggle("hidden", !rep);
      if (rep) reprint.style.width = Math.max(0, Math.min(100, (1 - (state.reprintEndTick - state.tick) / REPRINT_TICKS) * 100)) + "%";
      const w = miniWidth(level, S.miniH, S.miniTouch, S.miniMax);
      if (w !== miniW) { miniW = w; sz(mini, w, S.miniH); }
      const r = rectOf(), bw = Math.round(r.w * dpr), bh = Math.round(r.h * dpr);
      if (mini.width !== bw) mini.width = bw;
      if (mini.height !== bh) mini.height = bh;
      const g = mini.getContext && mini.getContext("2d");
      if (g) { if (g.setTransform) g.setTransform(dpr, 0, 0, dpr, 0, 0); if (g.clearRect) g.clearRect(0, 0, r.w, r.h); api.drawMiniMap(g, r.w, r.h, state, level); }
    },
  };
}
