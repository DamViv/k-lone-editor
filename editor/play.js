// ÉDITEUR PC : ESSAI d'un niveau dans le VRAI moteur (src/core) avec le VRAI dessin (src/render) et le CLAVIER DU JEU
// (src/platform/input.js : mêmes touches que dans le jeu). Deux modes :
//  - "play" : on joue ; chaque tick est ENREGISTRÉ (masque de touches) ; une partie gagnée est proposée comme solution ;
//  - "replay" : la solution déclarée est rejouée telle quelle (aucune touche lue).
// Boucle à pas fixe de 60 ticks par seconde (createStepper, comme le jeu). R = recommencer, Échap = retour à l'édition
// (touches tapées du jeu : "restart" et "menu").

import { createGame, stepGame } from "../src/core/game.js";
import { unrle } from "../src/core/replay.js";
import { LOGICAL_W, LOGICAL_H } from "../src/core/constants.js";
import { createRenderer } from "../src/render/renderer.js";
import { createHintLayer } from "../src/platform/hints.js";
import { drawIcon } from "../src/render/icons.js";
import { createInput } from "../src/platform/input.js";
import { createStepper } from "../src/platform/loop.js";
import { stationKeyMask, stationSlots, squadRoster, pickMask } from "../src/platform/squadui.js";
import { stationView, byWeight } from "../src/render/stations.js";
import { printerBit, selectBit } from "../src/core/input.js";
import { CHASSIS } from "../src/core/chassis.js";

/** Après la fin d'une solution rejouée sans victoire, on laisse encore tourner ce nombre de ticks avant de conclure. */
const REPLAY_GRACE_TICKS = 120;

/**
 * SOURIS pendant l'essai (étape 4d) : clic sur une station = imprimer (un seul corps possible), sinon CHOIX du corps (monde en
 * pause tant que le choix est ouvert, comme la bulle du jeu) ; boutons des robots vivants (et touches 1 à 4) = sélection directe.
 * Les bits ainsi envoyés passent par le MÊME masque que le clavier : ils sont enregistrés et rejoués avec la solution.
 * @param {{canvas:HTMLCanvasElement, reducedMotion:boolean, onRestart?:()=>void, robots?:HTMLElement, chooser?:HTMLElement, say?:(text:string)=>void, onWin:(r:{rec:number[], ticks:number, deaths:number, mode:string})=>void, onReplayEnd:(won:boolean)=>void, onExit:()=>void}} opts
 */
export function createPlayer(opts) {
  const canvas = opts.canvas, ctx = canvas.getContext("2d");
  const createCanvas = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };
  // Aucun écran du jeu (victoire, menu) : l'éditeur a son propre panneau de fin d'essai (main.js).
  const renderer = createRenderer(ctx, { createCanvas, gameScreens: false });
  renderer.setReducedMotion(!!opts.reducedMotion);
  // Le clavier du jeu n'écoute qu'une PORTE : l'éditeur ne lui transmet les touches que pendant l'essai (sinon il empêcherait
  // de taper dans les champs : il annule l'action par défaut des touches de jeu).
  const gate = { handlers: { keydown: [], keyup: [], blur: [] }, addEventListener(type, fn) { (this.handlers[type] || (this.handlers[type] = [])).push(fn); } };
  const input = createInput(gate);
  let level = null, doc = null, state = null, events = [], rec = [], mode = "play", runs = [], cursor = 0, after = 0, done = false;
  let raf = null, last = null;
  let extra = 0, pickTarget = null, choosing = -1, robotsKey = "";
  const say = opts.say || (() => {});
  const nameOf = (c) => (CHASSIS[c] || {}).label || c;
  input.setKeyRemap((m) => (level ? stationKeyMask(m, level) : m));
  input.onTap("restart", () => { if (level) { restart(); if (opts.onRestart) opts.onRestart(); } });
  input.onTap("menu", () => opts.onExit());

  const stepper = createStepper({ step });
  // BULLES D'AIDE pendant l'essai (le même calque que le jeu, platform/hints.js) : touches du CLAVIER, dans le cadre du canvas
  // Ouverte : l'essai est en PAUSE (rien n'est enregistré) jusqu'à OK ou Entrée.
  const release = () => gate.handlers.blur.forEach((fn) => fn());        // relâche toutes les touches (comme une perte de focus)
  const hints = createHintLayer(document, document.body, { paintIcon: (g, kind, px) => drawIcon(g, kind, px), onOpen: release, onClose: () => { release(); stepper.reset(); last = null; } });
  function drawHints() {
    if (!state || !level.hints || choosing >= 0) { hints.hide(); return; }
    const r = canvas.getBoundingClientRect();
    hints.update(level, state, { canOpen: state.phase === "PLAYING", touch: false, dpr: window.devicePixelRatio || 1, area: { left: r.left, top: r.top, right: r.left + r.width, bottom: r.top + r.height } });
  }

  function restart() {
    events = []; state = createGame(level, events); rec = []; cursor = 0; after = 0; done = false;
    hints.reset();
    renderer.reset(); renderer.consume(events);
  }

  function step() {
    if (!state || done) return;
    events = [];
    let mask;
    if (choosing >= 0) return;                                          // choix du corps ouvert : monde en PAUSE
    if (hints.isOpen()) { input.mask(); return; }                       // BULLE D'AIDE ouverte : PAUSE (rien n'est enregistré)
    if (mode === "replay") {
      if (cursor < runs.length) mask = runs[cursor++];
      else { mask = 0; if (++after > REPLAY_GRACE_TICKS) { done = true; opts.onReplayEnd(false); return; } }
      input.mask();                                                      // vide les appuis mémorisés (aucune touche ne compte)
    } else {
      mask = input.mask() | extra; extra = 0;
      if (pickTarget !== null) { const m = pickMask(state, pickTarget); if (m === null) pickTarget = null; else if (m) { mask |= m; pickTarget = null; } }
      if (state.phase !== "WON") rec.push(mask);                         // ENREGISTREMENT tick par tick (souris comprise)
    }
    stepGame(state, level, mask, events);
    renderer.consume(events);
    if (events.some((e) => e.type === "levelWon")) {
      done = true;
      if (mode === "replay") opts.onReplayEnd(true);
      else opts.onWin({ rec: rec.slice(), ticks: state.tick, deaths: state.deaths, mode });
    }
  }

  function frame(t) {
    if (last === null) last = t;
    stepper.advance(t - last); last = t;
    ctx.setTransform(canvas.width / LOGICAL_W, 0, 0, canvas.height / LOGICAL_H, 0, 0);
    if (state) { renderer.draw(state, level, t); drawRobots(); }
    drawHints();
    raf = requestAnimationFrame(frame);
  }

  /** Robots vivants du niveau (sélection directe) : cases fixes par station, ou ordre du moteur avec des robots en veille. */
  function liveRobots() {
    if (!state || !level) return [];
    if (level.stations) return stationSlots(state, level).filter(Boolean);
    return state.others ? squadRoster(state) : [];
  }
  function drawRobots() {
    const box = opts.robots;
    if (!box) return;
    const bots = mode === "play" ? liveRobots() : [], key = bots.map((b) => b.id + (b.controlled ? "*" : "") + b.chassis).join(",");
    if (key === robotsKey) return;
    robotsKey = key; box.replaceChildren(); box.hidden = bots.length < 2;
    bots.forEach((b, k) => {
      const bt = document.createElement("button"); bt.type = "button";
      bt.setAttribute("aria-pressed", String(b.controlled));
      bt.textContent = (b.controlled ? "✔ " : "") + (k < 4 ? `${k + 1}. ` : "") + nameOf(b.chassis);
      bt.addEventListener("click", () => takeRobot(b.id));
      box.append(bt);
    });
  }
  function takeRobot(id) { pickTarget = id; }
  /** Clic dans le monde (px CSS du canvas) : une station du niveau ? */
  function click(ox, oy) {
    if (!state || mode !== "play" || !level.stations || choosing >= 0) return;
    const p = renderer.hitPrinter(level, state, (ox / canvas.clientWidth) * LOGICAL_W, (oy / canvas.clientHeight) * LOGICAL_H);
    if (p < 0) return;
    const v = stationView(state, level, p), name = "Station " + level.stations[p].id;
    if (v.locked) return say(name + " verrouillée : atteins son point de contrôle.");
    if (v.alive) return say(name + " : son robot est en vie.");
    if (v.printing) return say(name + " : impression en cours.");
    const ok = byWeight(v.bodies).filter((b) => b.stock > 0);
    if (!ok.length) return say(name + " : plus aucune impression possible.");
    if (ok.length === 1) { extra |= printerBit(p); return; }        // un seul corps : le moteur l'imprime
    openChooser(p, ok, name);
  }
  function openChooser(p, bodies, name) {
    const box = opts.chooser;
    if (!box) return;
    choosing = p; box.replaceChildren();
    const t = document.createElement("p"); t.textContent = name + " : quel corps imprimer ? (Échap : annuler)"; box.append(t);
    bodies.forEach((b, k) => {
      const bt = document.createElement("button"); bt.type = "button";
      bt.textContent = `${k + 1}. ${nameOf(b.chassis)}`;
      bt.addEventListener("click", () => pick(b.index));
      box.append(bt);
    });
    box.hidden = false;
    const first = box.querySelector("button"); if (first) first.focus();
  }
  function closeChooser() { choosing = -1; if (opts.chooser) { opts.chooser.hidden = true; opts.chooser.replaceChildren(); } stepper.reset(); last = null; }
  function pick(j) { const p = choosing; closeChooser(); extra |= printerBit(p) | selectBit(j); }
  // CAMÉRA DE L'ESSAI (21/12/2026), comme dans le jeu : Z = cran de zoom, C = recentrer (mêmes touches, input.js KEY_TAPS),
  // molette = zoom autour du pointeur, glisser à la souris = vue libre (elle revient seule, camera.js FREE_RETURN_S).
  // Un clic SANS glisser imprime à la station visée. Un canvas de test sans événements est toléré.
  input.onTap("zoom", () => { if (raf !== null) renderer.cycleZoom(); });
  input.onTap("recenter", () => { if (raf !== null) renderer.view.recenter(); });
  const toLogical = (ox, oy) => ({ x: (ox / canvas.clientWidth) * LOGICAL_W, y: (oy / canvas.clientHeight) * LOGICAL_H });
  let drag = null;                                                     // { x, y, moved } en px CSS
  if (typeof canvas.addEventListener === "function") {
    canvas.addEventListener("pointerdown", (e) => { if (raf !== null && e.button === 0) { drag = { x: e.offsetX, y: e.offsetY, moved: false }; if (canvas.setPointerCapture) canvas.setPointerCapture(e.pointerId); } });
    canvas.addEventListener("pointermove", (e) => {
      if (!drag) return;
      const dx = e.offsetX - drag.x, dy = e.offsetY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < 5) return;                // petit tremblement : reste un clic
      if (!drag.moved) { drag.moved = true; renderer.view.begin(); }
      const k = LOGICAL_W / canvas.clientWidth;
      renderer.view.pan(dx * k, dy * k);
      drag.x = e.offsetX; drag.y = e.offsetY;
    });
    canvas.addEventListener("pointerup", (e) => { if (!drag) return; const d = drag; drag = null; if (d.moved) renderer.view.end(); else if (raf !== null) click(e.offsetX, e.offsetY); });
    canvas.addEventListener("pointercancel", () => { if (drag && drag.moved) renderer.view.end(); drag = null; });
    canvas.addEventListener("wheel", (e) => {
      if (raf === null) return;
      e.preventDefault();
      const p = toLogical(e.offsetX, e.offsetY);
      renderer.view.begin(); renderer.view.pinch(e.deltaY < 0 ? 1.15 : 1 / 1.15, p.x, p.y); renderer.view.end();
    }, { passive: false });
  }

  return {
    get running() { return raf !== null; },
    get mode() { return mode; },
    get doc() { return doc; },
    get level() { return level; },
    get state() { return state; },
    get hints() { return hints; },
    /**
     * Lance un essai (le niveau a déjà passé le chargeur).
     * @param {Object} levelDoc texte du niveau (gardé pour savoir ce qui a été essayé)
     * @param {Object} built niveau construit (buildLevel)
     * @param {"play"|"replay"} m
     */
    start(levelDoc, built, m) {
      doc = levelDoc; level = built; mode = m;
      runs = m === "replay" ? unrle(levelDoc.declaredSolution) : [];
      restart();
      gate.handlers.blur.forEach((fn) => fn());                         // aucune touche « coincée » d'avant l'essai
      last = null; stepper.reset();
      if (raf === null) raf = requestAnimationFrame(frame);
    },
    restart() { closeChooser(); extra = 0; pickTarget = null; restart(); },
    stop() {
      closeChooser(); extra = 0; pickTarget = null; robotsKey = ""; if (opts.robots) { opts.robots.hidden = true; opts.robots.replaceChildren(); }
      if (raf !== null) cancelAnimationFrame(raf);
      raf = null; state = null; level = null; doc = null; hints.reset();
      gate.handlers.blur.forEach((fn) => fn());
    },
    /** Taille du canvas : 16:9 dans la place donnée (px CSS). */
    fitInto(w, h) {
      const k = Math.min(w / LOGICAL_W, h / LOGICAL_H), cw = Math.floor(LOGICAL_W * k), ch = Math.floor(LOGICAL_H * k), dpr = window.devicePixelRatio || 1;
      canvas.style.width = cw + "px"; canvas.style.height = ch + "px";
      canvas.width = Math.round(cw * dpr); canvas.height = Math.round(ch * dpr);
      renderer.setPxPerDp(LOGICAL_W / cw);
    },
    /** Touche du clavier pendant l'essai (transmise au clavier du jeu). */
    key(e) {
      // BULLE D'AIDE : Entrée = OK ; les autres appuis sont ignorés, mais un RELÂCHEMENT passe toujours (sinon la touche resterait
      // enfoncée pour le jeu et le robot repartirait seul après OK) ; Échap quitte toujours l'essai
      if (hints.isOpen() && e.code !== "Escape" && e.type === "keydown") { if (e.code === "Enter" || e.code === "NumpadEnter") hints.close(); return; }
      if (choosing >= 0) {                                               // choix du corps ouvert : 1 à 4 choisit, Échap ferme
        if (e.type === "keydown") { if (e.code === "Escape") closeChooser(); else { const k = /^Digit([1-4])$/.exec(e.code); if (k) { const b = opts.chooser.querySelectorAll("button")[+k[1] - 1]; if (b) b.click(); } } }
        return;
      }
      if (e.type === "keydown" && mode === "play") { const k = /^Digit([1-4])$/.exec(e.code); if (k) { const b = liveRobots()[+k[1] - 1]; if (b) takeRobot(b.id); return; } }
      for (const fn of gate.handlers[e.type] || []) fn(e);
    },
    /** Le choix du corps est-il ouvert ? (Échap le ferme au lieu de quitter l'essai) */
    get choosing() { return choosing >= 0; },
  };
}
