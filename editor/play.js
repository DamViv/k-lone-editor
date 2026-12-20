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
import { createInput } from "../src/platform/input.js";
import { createStepper } from "../src/platform/loop.js";
import { stationKeyMask } from "../src/platform/squadui.js";

/** Après la fin d'une solution rejouée sans victoire, on laisse encore tourner ce nombre de ticks avant de conclure. */
const REPLAY_GRACE_TICKS = 120;

/**
 * @param {{canvas:HTMLCanvasElement, reducedMotion:boolean, onRestart?:()=>void, onWin:(r:{rec:number[], ticks:number, deaths:number, mode:string})=>void, onReplayEnd:(won:boolean)=>void, onExit:()=>void}} opts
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
  input.setKeyRemap((m) => (level ? stationKeyMask(m, level) : m));
  input.onTap("restart", () => { if (level) { restart(); if (opts.onRestart) opts.onRestart(); } });
  input.onTap("menu", () => opts.onExit());

  const stepper = createStepper({ step });

  function restart() {
    events = []; state = createGame(level, events); rec = []; cursor = 0; after = 0; done = false;
    renderer.reset(); renderer.consume(events);
  }

  function step() {
    if (!state || done) return;
    events = [];
    let mask;
    if (mode === "replay") {
      if (cursor < runs.length) mask = runs[cursor++];
      else { mask = 0; if (++after > REPLAY_GRACE_TICKS) { done = true; opts.onReplayEnd(false); return; } }
      input.mask();                                                      // vide les appuis mémorisés (aucune touche ne compte)
    } else {
      mask = input.mask();
      if (state.phase !== "WON") rec.push(mask);                         // ENREGISTREMENT tick par tick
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
    if (state) renderer.draw(state, level, t);
    raf = requestAnimationFrame(frame);
  }

  return {
    get running() { return raf !== null; },
    get mode() { return mode; },
    get doc() { return doc; },
    get level() { return level; },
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
    restart,
    stop() {
      if (raf !== null) cancelAnimationFrame(raf);
      raf = null; state = null; level = null; doc = null;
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
    key(e) { for (const fn of gate.handlers[e.type] || []) fn(e); },
  };
}
