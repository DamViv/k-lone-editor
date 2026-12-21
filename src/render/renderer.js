// Rendu Canvas 2D de la partie. LECTURE SEULE de l'état de la simulation (jamais de modification).
// Tout est dessiné par code (aucune image) :
//   - décor et terrain : dessinés UNE fois par niveau dans des canvas hors écran (scenery.js), recopiés ;
//   - robots : squelettes animés (pose.js + robots.js), cycle de marche piloté par la position ;
//   - effets : halos additifs pré-rendus (jamais de shadowBlur), particules, tremblement, flashs.
// Les effets sont purement visuels : dérivés de l'état et des événements, ils n'influencent JAMAIS la simulation.
//
// Lisibilité (daltonisme, petits écrans) : chaque entité a une SILHOUETTE propre en plus de sa couleur :
//   robots à squelette (COUREUR élancé, BLINDÉ massif au bouclier, PLANEUR à parabole) ; cadavres = robots
//   ÉTEINTS, tête baissée ; pointes = triangles métalliques ; laser = boîtier + faisceau (bleu fin
//   pointillé = sûr, rouge épais dentelé = mortel) ; Janitor = drone rond ; Warden = drone anguleux à œil ;
//   porte = volet à lamelles et bandes de danger ; plaque = pastille à flèche ; sortie = portail en arche.

import { DOOR_CLOSE_TICKS, doorHousing } from "../core/traps.js";
import { portalPhase, padRole, IDLE_LIFT, rayWindows } from "./gateAnim.js";
import { tempoTicks, tempoFlip } from "../core/tempo.js";
import { createReveal, rectOfKey, alphaContext } from "./reveal.js";
import { COLORS, PRINTER_LOOK } from "./palette.js";
import { createHalo } from "./halo.js";
import { buildBackground, buildTerrain } from "./scenery.js";
import { livePose, deadPose } from "./pose.js";
import { drawBot } from "./robots.js";
import { ropeView, beads, hookGeometry, spoolGeometry, spoolTurns, ROPE, heldRopeViews } from "./tether.js";
import { stationView, stationGeometry, drawStationExtras, createSilhouettes, stationState, STATION_LOOK, stationFlipped, stationAxis } from "./stations.js";
import { inGravityFrame } from "./flip.js";
import { dirOf } from "../core/sense.js";
import { stationTether } from "../core/tether.js";
import { anyPrintable } from "../core/stations.js";
import { printerUnlocked } from "../core/game.js";
import { REPRINT_FLIGHT_TICKS, REPRINT_PRINT_TICKS } from "../core/constants.js";
import { menuLayout, hitMenu as hitMenuAt, winLayout, hitWin as hitWinAt } from "./menu.js";
import { emptyTarget, enterEmptyView, leaveEmptyView } from "./camera.js";
import { createCamera, updateCamera, setCameraView, viewStep, nextZoom, overviewZoom, viewSize, SCREEN_W, SCREEN_H, beginGesture, endGesture, glideToTarget, panCamera, pinchCamera, recenterCamera, screenToWorld, centerCameraOn } from "./camera.js";
import { miniFrame, mapToWorld } from "./minimap.js";
import { REPRINT_TICKS, MAX_CARCASSES } from "../core/constants.js";
import { NAV_CELL } from "../core/nav.js";
import { laserBeam, laserEmitter } from "../core/traps.js";
import { CHASSIS } from "../core/chassis.js";
import { loadOf } from "../core/load.js";
import { chevronGeometry, sleepZ, zStroke, zAnim, weightPlate, crushSquash, loopMark, loopEnds } from "./marker.js";
import { recTimerLayout } from "./rectimer.js";
import { CRUSH_TICKS } from "../core/constants.js";

const S = 1 / 16; // unités de simulation -> pixels
const ROPE_COL = "#ffcf6e";                               // FIL : ambre, distinct des câbles des plaques (et des perles en plus)
const DEAD_ROPE_COL = "#8a93a3";                          // FIL d'une CARCASSE RETENUE : gris, en tirets, sans perles
const MARK_COLOR = "#eafcff", SLEEP_COLOR = "#8fd6ea"; // chevron du robot contrôlé, « z » des robots en veille (niveaux à plusieurs robots)

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {{createCanvas?: (w:number,h:number)=>any}} [opts]
 */
export function createRenderer(ctx, opts = {}) {
  // ÉCRANS DU JEU (victoire « NIVEAU TERMINÉ » et ses boutons, menu des niveaux) : dessinés par défaut ; l'ESSAI de l'éditeur PC
  // (editor/play.js) les coupe (gameScreens: false), il a son propre panneau. Les indications de jeu restent.
  const gameScreens = opts.gameScreens !== false;
  const createCanvas = opts.createCanvas || ((w, h) => {
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    return c;
  });
  let reducedMotion = false;                             // prefers-reduced-motion (setReducedMotion)
  const hatH = opts.hatH;                                // STATIONS : hauteur du chapeau (maquette seulement ; le jeu prend ST.hat.h)
  const silhouettes = createSilhouettes(createCanvas);   // STATIONS : robots dessinés en vrai dans le chapeau des stations (images en cache)
  const halos = {
    blue: createHalo(createCanvas, COLORS.robot),
    orange: createHalo(createCanvas, COLORS.danger),
    violet: createHalo(createCanvas, COLORS.janitor),
    red: createHalo(createCanvas, COLORS.warden),
    gray: createHalo(createCanvas, "#8a93a0"),
  };
  // Vignette pré-rendue : bords sombres, centre transparent.
  const vignette = createCanvas(256, 144);
  {
    const g = vignette.getContext("2d");
    const grad = g.createRadialGradient(128, 72, 50, 128, 72, 160);
    grad.addColorStop(0, "rgba(0,0,0,0)");
    grad.addColorStop(1, "rgba(0,0,0,0.5)");
    g.fillStyle = grad; g.fillRect(0, 0, 256, 144);
  }
  // Couches du décor : dessinées UNE fois par niveau, en haute résolution (net même zoomé). On ne garde que celles
  // du niveau courant : deux canvas 2560x1440 pèsent ~30 Mo, on ne les empile pas pour tous les niveaux visités.
  let layerLevel = null, layerSet = null;
  const cam = createCamera(); let camViewSrc = null, viewStepPref = 0;   // vue fixe du niveau affiché ; cran de zoom voulu dans les niveaux à vue fixe              // caméra : zoom + suivi du robot (purement visuelle)
  let lastTarget = null;
  let lastWorld = { w: SCREEN_W, h: SCREEN_H };
  const PARALLAX = 0.6;                    // le fond lointain bouge à 60 % de la vitesse du premier plan
  // Icônes de l'interface (choix du corps, cases de cadavres) : pré-rendues UNE fois (sprites 2x), puis recopiées.
  const icons = new Map();
  // Icône 54x54 logiques dessinée en 3x (162 px) : nette même agrandie dans le bandeau. L'aspirateur, très plat, y est grossi.
  const ICON_BOOST = { VACUUM: 1.3 };
  function icon(chassis, dead, id) {
    const key = chassis + (dead ? ":d" + (id % 14) : ":l");
    let c = icons.get(key);
    if (!c) {
      c = createCanvas(162, 162);
      const g = c.getContext("2d");
      g.scale(3, 3);
      const k = ICON_BOOST[chassis] || 1;
      g.translate(27, 50); g.scale(k, k); g.translate(-27, -50);
      const pose = dead ? deadPose(id, chassis) : livePose(chassis, { x: 0, vx: 0, vy: 0, onGround: true, facing: 1 }, { now: 1000, gravityDir: 1, speed: 48, squash: 0 });
      drawBot(g, 27, 50, chassis, pose, { now: 1000, id: dead ? id : 1 });
      icons.set(key, c);
    }
    return c;
  }

  // --- état purement visuel ---
  let lastDeath = null;
  let particles = [];
  let lastNow = 0;
  let debugPaths = false;                 // touche P : affiche les chemins des Nettoyeurs
  let shake = 0, flash = 0, alertFlash = 0, squash = 0, rosterPulse = 0, padPulse = 0;
  const reveal = createReveal();           // éléments CACHÉS déjà découverts (visuel seulement)
  let showHidden = false;                  // éditeur : on voit tout, les éléments cachés en translucide
  const gateFronts = [];                    // pastilles de portail dont la moitié avant est à dessiner APRÈS le robot
  const flashed = new Set();                // flashs de portail déjà accompagnés d'étincelles (un seul jet par flash)
  const unlockFx = new Map();               // id du bouton -> instant où il a été déverrouillé (le cadenas s'ouvre puis s'efface)
  const detFlash = new Map();               // id du détecteur -> instant où son faisceau a été coupé (flash court) : purement visuel
  const doorAnim = new Map();                // index du piège -> ouverture lissée (0 fermée, 1 ouverte) : purement visuel
  let frameDt = 0;
  let curLevel = null;                       // niveau en cours de dessin (pour les fonctions qui ont besoin des pastilles des appareils)
  let hudVisible = true;                   // false : on ne dessine QUE le monde (éditeur de niveaux)
  const overlays = { world: null, screen: null };   // surcouches de l'éditeur : dans le monde (zoomées) / à l'écran
  let bgKey = null, bgCanvas = null;       // le fond ne dépend que de la graine : il survit aux modifications du terrain
  let menuModel = null;                    // écran de sélection des niveaux (null = fermé) : voir setMenu()
  let winInfo = { hasNext: false, record: false, best: null };
  let toastText = "", toastT = 0;          // message bref ("Impression à l'imprimante 2", "verrouillée"...)
  let seed = 12345;                       // PRNG visuel local (le rendu n'utilise pas Math.random)
  const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  // poussières lumineuses flottantes (ambiance)
  const motes = [];
  for (let i = 0; i < 38; i++) motes.push({ x: rnd() * 1280, y: rnd() * 720, vx: (rnd() - 0.5) * 6, vy: -4 - rnd() * 8, s: 1 + rnd() * 1.6, ph: rnd() * 6.28, c: rnd() < 0.7 ? "#7fe0ff" : "#ffb070" });

  function glow(name, x, y, r, alpha) {
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = alpha;
    ctx.drawImage(halos[name], x - r, y - r, r * 2, r * 2);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
  }
  function burst(x, y, color, n, speed, life) {
    for (let i = 0; i < n; i++) {
      const a = rnd() * Math.PI * 2, v = (0.3 + rnd()) * speed;
      particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - speed * 0.3, life, max: life, color, size: 2 + rnd() * 2 });
    }
  }
  const addShake = (a) => { shake = Math.min(14, Math.max(shake, a)); };
  const center = (e) => ({ x: (e.x + e.w / 2) * S, y: (e.y + e.h / 2) * S });
  /** Rectangle arrondi sans ctx.roundRect. */
  function rr(x, y, w, h, r) {
    const k = Math.min(r, w / 2, h / 2);
    ctx.beginPath(); ctx.moveTo(x + k, y);
    ctx.arcTo(x + w, y, x + w, y + h, k); ctx.arcTo(x + w, y + h, x, y + h, k);
    ctx.arcTo(x, y + h, x, y, k); ctx.arcTo(x, y, x + w, y, k); ctx.closePath();
  }
  function stripes(x, y, w, h, c1, c2, step = 10) {            // bandes de danger obliques
    ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
    ctx.fillStyle = c1; ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = c2; ctx.lineWidth = step * 0.5; ctx.beginPath();
    for (let k = -h; k < w + h; k += step) { ctx.moveTo(x + k, y + h); ctx.lineTo(x + k + h, y); }
    ctx.stroke(); ctx.restore();
  }

  /** Transforme les événements de la simulation en effets visuels. */
  function consume(events) {
    for (const e of events) {
      if (e.type === "robotSwitched") glideToTarget(cam);                  // ROBOTS MULTIPLES : la caméra glisse vers le robot pris en main
      if (e.type === "robotHung") { toastText = "BLOQUÉ : ⏻ pour libérer"; toastT = 3.5; }   // FIL : robot FIGÉ (une fois, au repos ; rien pendant le balancement V2b)
      if (e.type === "robotDied") {
        lastDeath = { x: (e.x + e.w / 2) * S, y: Math.min((e.y + e.h / 2) * S, 700) };
        const col = e.cause === "TRAP" ? COLORS.danger : e.cause === "WARDEN" ? COLORS.warden : COLORS.robot;
        if (e.cause === "DOOR_CRUSH") { burst(lastDeath.x, lastDeath.y, "#c9d2e0", 40, 150, 0.9); burst(lastDeath.x, lastDeath.y, "#8a93a0", 26, 80, 1.1); }     // réduit en POUSSIÈRE
        burst(lastDeath.x, lastDeath.y, col, 22, 170, 0.55);
        burst(lastDeath.x, lastDeath.y, COLORS.robot, 8, 110, 0.45);
        addShake(e.cause === "SELF" ? 5 : 10);
        flash = e.cause === "SELF" ? 0.25 : 0.5;
      } else if (e.type === "carcassDestroyed") {
        const col = e.reason === "PURGE" || e.reason === "CLEANER" ? COLORS.janitor : e.reason === "GATE" ? "#8fe8ff" : "#8a93a0";
        burst((e.x + e.w / 2) * S, (e.y + e.h / 2) * S, col, 14, 90, 0.7);
        if (e.reason === "DOOR_CRUSH") { burst((e.x + e.w / 2) * S, (e.y + e.h / 2) * S, "#c9d2e0", 30, 130, 0.9); addShake(3); }
      } else if (e.type === "jump") {
        burst(e.x * S + 12, e.y * S + 40, "#8a93a0", 4, 40, 0.3);
      } else if (e.type === "landed") {
        const sp = e.speed * S;
        if (sp > 3) {
          const c = center(e);
          burst(c.x, (e.y + e.h) * S, "#8a93a0", Math.min(8, Math.round(sp)), 60 + sp * 6, 0.35);
          squash = Math.min(1, sp / 12);
          if (sp > 7) addShake(Math.min(5, sp * 0.4));
        }
      } else if (e.type === "plateChanged") {
        if (e.pressed) { addShake(1.5); detFlash.set(e.id, lastNow); }
      } else if (e.type === "doorChanged") {
        const c = center(e);
        burst(c.x, (e.y + e.h) * S - 4, "#8a93a0", e.open ? 6 : 3, 70, 0.5);
      } else if (e.type === "plateLock") {                                              // un bouton se déverrouille (étincelles vertes, le cadenas s'ouvre) ou se reverrouille
        if (!e.locked) { unlockFx.set(e.id, lastNow); burst((e.x + e.w / 2) * S, e.y * S - 10, "#4dff7a", 12, 80, 0.6); }
        else burst((e.x + e.w / 2) * S, e.y * S - 10, "#ffb020", 6, 50, 0.4);
      } else if (e.type === "doorSlammed") {                                           // le panneau touche le sol : choc et poussière au pied
        const c = center(e);
        burst(c.x, (e.y + e.h) * S - 2, "#aab4c4", 12, 90, 0.5); addShake(4);
      } else if (e.type === "gateEnter") {
        burst(e.x * S + e.w * S / 2, (e.y + e.h) * S - 6, e.kind === "INVERTER" ? "#ff3fa8" : "#8fe8ff", 18, 110, 0.7); addShake(2);
      } else if (e.type === "gateExit") {
        burst(e.x * S + e.w * S / 2, (e.y + e.h / 2) * S, e.kind === "INVERTER" ? "#ff3fa8" : "#8fe8ff", 22, 130, 0.8); addShake(3);
      } else if (e.type === "gateWarp") {
        burst(e.x * S + e.w * S / 2, (e.y + e.h / 2) * S, "#8fe8ff", 10, 90, 0.5); burst(e.tx * S + e.w * S / 2, (e.ty + e.h / 2) * S, "#8fe8ff", 14, 100, 0.6);
      } else if (e.type === "gateBlocked") {
        burst(e.x * S + e.w * S / 2, (e.y + e.h / 2) * S, "#ff2a2a", 8, 70, 0.4);
      } else if (e.type === "checkpointReached") {
        const c = center(e);
        burst(c.x, (e.y + e.h) * S - 30, COLORS.robot, 18, 120, 0.8);
      } else if (e.type === "trapChanged") {
        if (e.trapType === "LASER" && e.state === "ACTIVE") addShake(3);
        if (e.trapType === "CRUMBLE" && e.state === "DONE") addShake(5);
      } else if (e.type === "chassisSelected") {
        rosterPulse = 1;
      } else if (e.type === "printerSelected") {
        padPulse = 1; toastText = "Prochaine impression : imprimante " + (e.index + 1); toastT = 1.6;
        burst(e.x * S + 12, e.y * S + 38, COLORS.robot, 14, 80, 0.6);
      } else if (e.type === "gravityFlipped") {
        addShake(7); flash = Math.max(flash, 0.3);
      } else if (e.type === "cleanerAlert") {
        alertFlash = 0.35; addShake(2);
      } else if (e.type === "robotSpawned") {
        burst((e.x + 192) * S, (e.y + 320) * S, COLORS.robot, 10, 90, 0.5);
      } else if (e.type === "levelWon") {
        burst(1220, 560, COLORS.danger, 40, 220, 1.2);
        addShake(6);
      }
    }
  }

  function updateFx(dt) {
    for (const p of particles) { p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 260 * dt; p.life -= dt; }
    particles = particles.filter((p) => p.life > 0);
    for (const m of motes) { m.x += m.vx * dt; m.y += m.vy * dt; if (m.y < -4) { m.y = 724; m.x = rnd() * 1280; } if (m.x < -4) m.x = 1284; if (m.x > 1284) m.x = -4; }
    shake *= Math.pow(0.001, dt);
    if (shake < 0.15) shake = 0;
    flash = Math.max(0, flash - dt * 3);
    alertFlash = Math.max(0, alertFlash - dt * 2);
    squash = Math.max(0, squash - dt * 7);
    rosterPulse = Math.max(0, rosterPulse - dt * 2.5);
    padPulse = Math.max(0, padPulse - dt * 2);
    toastT = Math.max(0, toastT - dt);
  }

  // ---------------- éléments ----------------
  function drawMotes(now) {
    ctx.globalCompositeOperation = "lighter";
    for (const m of motes) { ctx.globalAlpha = 0.18 + 0.22 * Math.sin(now / 900 + m.ph); ctx.fillStyle = m.c; ctx.fillRect(m.x, m.y, m.s, m.s); }
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
  }

  function drawPurgeZones(level, now) {
    for (const z of level.purgeZones || []) {
      const r = z.rect, x = r.x * S, y = r.y * S, w = r.w * S, h = r.h * S;
      ctx.fillStyle = "rgba(184,77,255,0.10)"; ctx.fillRect(x, y, w, h);
      ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
      ctx.strokeStyle = COLORS.janitor; ctx.globalAlpha = 0.5; ctx.lineWidth = 2; ctx.beginPath();
      const off = (now / 60) % 14;
      for (let k = -h; k < w; k += 14) { ctx.moveTo(x + k + off, y + h); ctx.lineTo(x + k + off + h, y); }
      ctx.stroke(); ctx.restore();
      ctx.strokeStyle = COLORS.janitor; ctx.lineWidth = 2; ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);
      glow("violet", x + w / 2, y + h / 2, Math.max(w, h) * 0.5, 0.12);
    }
  }

  /** Pastille d'impression (imprimante 3D) au point d'apparition courant et aux checkpoints. */
  /**
   * Les IMPRIMANTES (départ + checkpoints) : un plateau et un portique, un numéro. Celle qui est choisie brille et émet
   * des anneaux ; les autres débloquées sont en veille (on peut les toucher) ; les verrouillées ne sont qu'un tracé pâle.
   */
  /** État d'une station (stations.js : stationState) : "ready" | "busy" | "empty" | "locked" | "printing" ; son aspect : STATION_LOOK. */
  function stationMode(state, level, i) { return stationState(stationView(state, level, i)); }
  function drawSpawnPads(level, state, now) {
    const printers = level.printers || [{ id: "start", spawn: level.spawn }];
    let n = printers.length;
    const padCore = (x, y, i, mode, inv) => {                         // mode : "on" (choisie) | "idle" (débloquée) | "locked" ; inv : fixée au plafond
      const T = (str, tx, ty) => { ctx.save(); ctx.translate(tx, inv ? ty - 10 : ty); if (inv) ctx.scale(1, -1); ctx.fillText(str, 0, 0); ctx.restore(); };   // retourné : la ligne de base est de l'autre côté du texte (-10)         // un texte reste lisible même dans un décor retourné
      const cx = x * S + 12, cy = y * S + 40;
      const st = level.stations ? STATION_LOOK[mode] : null;          // STATIONS : un aspect par ÉTAT (forme + couleur)
      const look = st || PRINTER_LOOK[mode], col = look.color;
      // plateau : une dalle claire bien visible sur le sol, avec son liseré
      ctx.fillStyle = "#1c2838"; ctx.fillRect(cx - 28, cy - 1, 56, 7);
      ctx.fillStyle = col; ctx.globalAlpha = mode === "locked" || mode === "empty" || mode === "busy" ? 0.55 : 0.8; ctx.fillRect(cx - 28, cy - 1, 56, 2); ctx.globalAlpha = 1;
      // intérieur du portique : un fond sombre translucide pour détacher la structure du décor (station PRÊTE : porte ÉCLAIRÉE)
      ctx.fillStyle = st ? st.fill : "rgba(6,12,22,0.5)"; ctx.fillRect(cx - 25, cy - 56, 50, 56);
      if (st && st.glow) glow("blue", cx, cy - 26, st.glow[0], st.glow[1]);
      ctx.strokeStyle = col; ctx.lineWidth = look.width;
      ctx.beginPath(); ctx.ellipse(cx, cy, 22, 5, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(cx - 25, cy); ctx.lineTo(cx - 25, cy - 56); ctx.lineTo(cx + 25, cy - 56); ctx.lineTo(cx + 25, cy); ctx.stroke();   // portique
      if (!level.stations) { ctx.fillStyle = col; ctx.fillRect(cx - 8, cy - 61, 16, 7); }                                                         // tête d'impression (STATIONS : le chapeau est à sa place)
      if (mode === "locked" && !level.stations) {                     // (STATIONS : cadenas ou robots estompés à la place)                                        // hors service : voyant rouge qui clignote lentement
        ctx.fillStyle = look.led; ctx.globalAlpha = 0.45 + 0.55 * (Math.sin(now / 400) > 0 ? 1 : 0.2);
        ctx.beginPath(); ctx.arc(cx, cy - 58, 2.6, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1;
      }
      if (mode === "on" || mode === "printing") {
        const t = (now / 900) % 1;
        ctx.globalAlpha = 1 - t; ctx.beginPath(); ctx.ellipse(cx, cy - t * 26, 22 - t * 6, 5, 0, 0, Math.PI * 2); ctx.stroke(); ctx.globalAlpha = 1;
        glow("blue", cx, cy - 2, 34 + padPulse * 22, 0.22 + padPulse * 0.4);
      } else if (mode === "idle" && !st) {
        glow("blue", cx, cy - 20, 30, 0.12);                         // lueur douce : visible de loin
      }
      if (n > 1 && mode === "idle") {                                 // invitation : anneau qui pulse + "IMPRIMER ICI" (on peut la toucher)
        ctx.strokeStyle = col; ctx.lineWidth = 1.8; ctx.setLineDash([4, 5]);
        ctx.globalAlpha = 0.4 + 0.4 * Math.sin(now / 280 + i);
        ctx.beginPath(); ctx.ellipse(cx, cy, 32, 8, 0, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
        ctx.fillStyle = look.label; ctx.font = "bold 12px monospace"; ctx.textAlign = "center";
        T("IMPRIMER ICI", cx, cy - 93); ctx.textAlign = "left";
      } else if (n > 1 && mode === "locked") {
        ctx.fillStyle = look.label; ctx.font = "bold 11px monospace"; ctx.textAlign = "center";
        T("VERROUILLÉE", cx, cy - 93); ctx.textAlign = "left";
      }
      if (n > 1) {                                                    // pastille numérotée
        ctx.fillStyle = mode === "on" ? "rgba(0,207,255,0.95)" : "rgba(8,14,24,0.9)"; ctx.strokeStyle = col; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(cx, cy - 76, 11, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = mode === "on" ? look.label : col; ctx.font = "bold 14px monospace"; ctx.textAlign = "center";
        T(String(i + 1), cx, cy - 71); ctx.textAlign = "left";
      }
    };
    const pad = (x, y, i, mode, inv) => {
      if (inv) { ctx.save(); ctx.translate(0, 2 * (y * S + 20)); ctx.scale(1, -1); }          // miroir autour du centre de l'emplacement : l'imprimante est suspendue au plafond
      padCore(x, y, i, mode, inv);
      if (inv) ctx.restore();
    };
    if (level.stations) n = 0;                                          // STATIONS : pas d'invitation « IMPRIMER ICI » ni « VERROUILLÉE »
    printers.forEach((pr, i) => pad(pr.spawn.x, pr.spawn.y, i, level.stations ? stationMode(state, level, i) : !printerUnlocked(state, i) ? "locked" : i === state.printer ? "on" : "idle", pr.gravity === -1));   // STATIONS (provisoire, avant l'interface) : celle qui imprime est mise en avant
    if (level.stations) level.stations.forEach((s, i) => {
      const cx = s.spawn.x * S + 12, cy = s.spawn.y * S + 40, mode = stationMode(state, level, i);
      const ready = state.phase === "WAITING" && mode === "ready";
      // station au plafond : le portique qui respire, en miroir autour du centre de la case (drawStationExtras se retourne seul)
      const flippedReady = ready && stationFlipped(level, i);
      if (flippedReady) { ctx.save(); ctx.translate(0, 2 * stationAxis(level, i)); ctx.scale(1, -1); }
      // plus de numéro au-dessus des stations (retour de test du 14/12/2026) : le chapeau et la position suffisent
      if (ready) {                                                     // ATTENTE : les stations prêtes appellent le toucher (portique qui pulse)
        const k = 0.5 + 0.5 * Math.sin(now / 400 + i);                 // respiration lente (≈ 2,5 s) : une invitation, pas une alarme
        glow("blue", cx, cy - 28, 40 + 12 * k, 0.1 + 0.25 * k);
        ctx.lineWidth = 2 + 3 * k; ctx.globalAlpha = 0.35 + 0.55 * k;
        ctx.beginPath(); ctx.moveTo(cx - 25, cy); ctx.lineTo(cx - 25, cy - 56); ctx.lineTo(cx + 25, cy - 56); ctx.lineTo(cx + 25, cy); ctx.stroke();
        ctx.lineWidth = 2; ctx.globalAlpha = 1;
      }
      const look = STATION_LOOK[mode];
      if (flippedReady) ctx.restore();
      drawStationExtras(ctx, state, level, i, now, silhouettes, { frame: { color: look.color, width: look.width }, reduced: reducedMotion, hatH });   // chapeau : même trait que le cadre
    });
    (level.checkpoints || []).forEach((c, i) => {
      const reached = state.checkpoints[i].reached;
      const r = c.rect, x = (r.x + r.w / 2) * S;
      ctx.strokeStyle = reached ? COLORS.robot : "#2c3643"; ctx.globalAlpha = 0.45; ctx.lineWidth = 2; ctx.setLineDash([4, 10]);
      ctx.beginPath(); ctx.moveTo(x, r.y * S); ctx.lineTo(x, (r.y + r.h) * S); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
      // petit losange au sommet : un drapeau de checkpoint
      ctx.fillStyle = reached ? COLORS.robot : "#3a4552";
      ctx.beginPath(); ctx.moveTo(x, r.y * S + 110); ctx.lineTo(x + 6, r.y * S + 118); ctx.lineTo(x, r.y * S + 126); ctx.lineTo(x - 6, r.y * S + 118); ctx.closePath(); ctx.fill();
    });
  }

  /** Fils entre chaque plaque et ce qu'elle commande. */
  function drawWires(level, state) {
    (level.plates || []).forEach((pl, i) => {
      if (pl.hidden && visAlpha("p" + i, true) <= 0) return;                                    // un fil ne doit pas trahir un bouton caché
      const pressed = state.plates[i].pressed;
      const px0 = (pl.rect.x + pl.rect.w / 2) * S, py0 = pl.rect.y * S;
      ctx.strokeStyle = pressed ? COLORS.robot : "#6b4630"; ctx.lineWidth = 2; ctx.setLineDash([3, 6]);
      ctx.globalAlpha = pressed ? 0.9 : 0.6;
      for (const id of pl.trapIds) {
        const ti = level.traps.findIndex((x) => x.id === id), t = level.traps[ti];
        if (!t || (t.hidden && visAlpha("t" + ti, true) <= 0)) continue;
        const tx = (t.rect.x + t.rect.w / 2) * S, ty = (t.rect.y + t.rect.h) * S - 14;
        ctx.beginPath(); ctx.moveTo(px0, py0); ctx.lineTo(px0, py0 - 22); ctx.lineTo(tx, py0 - 22); ctx.lineTo(tx, ty); ctx.stroke();
      }
      ctx.setLineDash([]); ctx.globalAlpha = 1;
    });
  }

  /**
   * TRAPPE : une porte horizontale. Un panneau métallique coulisse depuis un caisson latéral (même relief 3/4 que la porte verticale) ;
   * ouverte, il ne reste que le caisson, les rails et la lueur verte du trou. `open` : 0 fermée, 1 ouverte ; `side` : côté du caisson.
   */
  function drawDoorH(r, open, now, linear, side) {
    const x = r.x * S, y = r.y * S, w = r.w * S, h = r.h * S;
    const e = linear ? open : open * open * (3 - 2 * open);
    const hh = doorHousing(r.w) / 16 * S, moving = open > 0.02 && open < 0.98;
    const lamp = open >= 0.98 ? "#4dff7a" : moving ? "#ffb020" : "#ff3a2a";
    const bodyX = x + hh, bodyW = Math.max(0, w - hh), len = bodyW * (1 - e);
    ctx.save();
    if (side === "RIGHT") { ctx.translate(x + w / 2, 0); ctx.scale(-1, 1); ctx.translate(-(x + w / 2), 0); }          // caisson à droite : on dessine en miroir
    ctx.fillStyle = "#171e2b"; ctx.fillRect(bodyX, y - 4, bodyW, 3); ctx.fillRect(bodyX, y + h + 1, bodyW, 3);       // rails de guidage
    ctx.fillStyle = "#3a475b"; ctx.fillRect(bodyX, y - 4, bodyW, 1);
    ctx.fillStyle = lamp; ctx.globalAlpha = 0.9;
    for (let xx = bodyX + 18; xx < x + w - 6; xx += 38) { ctx.fillRect(xx, y - 3, 5, 2); ctx.fillRect(xx, y + h + 2, 5, 2); }
    ctx.globalAlpha = 1;
    if (open > 0.05) { const gl = ctx.createLinearGradient(0, y, 0, y + h + 44); gl.addColorStop(0, "rgba(77,255,122," + (0.2 * e) + ")"); gl.addColorStop(1, "rgba(77,255,122,0)"); ctx.fillStyle = gl; ctx.fillRect(bodyX, y, bodyW, h + 44); }   // le trou
    if (len > 1) {
      const x0 = bodyX, x1 = bodyX + len, th = 4;
      ctx.fillStyle = "#2c3646"; ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x0 + 5, y - th); ctx.lineTo(x1 + 5, y - th); ctx.lineTo(x1, y); ctx.closePath(); ctx.fill();                  // face supérieure
      ctx.fillStyle = "#141a26"; ctx.beginPath(); ctx.moveTo(x1, y); ctx.lineTo(x1 + 5, y - th); ctx.lineTo(x1 + 5, y + h - th); ctx.lineTo(x1, y + h); ctx.closePath(); ctx.fill();          // tranche du bout libre
      const gr = ctx.createLinearGradient(0, y, 0, y + h); gr.addColorStop(0, "#4a576a"); gr.addColorStop(0.5, "#323c4c"); gr.addColorStop(1, "#262e3b");
      ctx.fillStyle = gr; ctx.fillRect(x0, y, len, h);
      ctx.strokeStyle = "#7d8ea6"; ctx.lineWidth = 1; ctx.strokeRect(x0 + 0.5, y + 0.5, len - 1, h - 1);
      for (let xx = x0 + 26; xx < x1 - 4; xx += 26) { ctx.fillStyle = "#1a212c"; ctx.fillRect(xx, y, 2, h); ctx.fillStyle = "#566680"; ctx.fillRect(xx + 2, y, 1, h); }                  // joints des plaques
      ctx.fillStyle = "#8696ad"; for (let xx = x0 + 10; xx < x1 - 6; xx += 26) { ctx.fillRect(xx, y + 2, 1.5, 1.5); ctx.fillRect(xx, y + h - 3.5, 1.5, 1.5); }                         // rivets
      ctx.globalAlpha = 0.6 + 0.25 * Math.sin(now / 240); ctx.fillStyle = moving ? "#ffb020" : "#ff5a1f"; ctx.fillRect(x0 + 4, y + h / 2 - 1, Math.max(0, len - 16), 2); ctx.globalAlpha = 1;   // liseré
      stripes(Math.max(x0, x1 - 9), y, Math.min(9, len), h, "#2a1a0e", COLORS.danger, 6);                                                                                           // lèvre de danger
    }
    ctx.fillStyle = "#1b2230"; ctx.fillRect(x - 3, y - 7, hh + 3, h + 14); ctx.strokeStyle = "#7d8ea6"; ctx.lineWidth = 1; ctx.strokeRect(x - 2.5, y - 6.5, hh + 2, h + 13);             // caisson
    ctx.fillStyle = "#98a8be"; ctx.fillRect(x + 4, y + 2, Math.max(2, hh - 12), 2); ctx.fillRect(x + 4, y + h - 4, Math.max(2, hh - 12), 2);
    stripes(x + hh - 5, y - 7, 5, h + 14, "#2a1a0e", COLORS.danger, 6);
    const lx = x + hh / 2;                                                                                                                                                      // feu d'état sur le caisson : rouge / vert
    ctx.fillStyle = "#0a0f18"; ctx.fillRect(lx - 9, y - 18, 18, 9); ctx.strokeStyle = "#3a4656"; ctx.strokeRect(lx - 8.5, y - 17.5, 17, 8);
    ctx.fillStyle = open < 0.98 ? "#ff3a2a" : "#2a1212"; ctx.beginPath(); ctx.arc(lx - 4, y - 13.5, 2.6, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = open > 0.5 ? "#4dff7a" : "#10261a"; ctx.beginPath(); ctx.arc(lx + 4, y - 13.5, 2.6, 0, Math.PI * 2); ctx.fill();
    if (open < 0.05) glow("orange", x + w / 2, y + h / 2, Math.min(w * 0.4, 140), 0.10);
    ctx.restore();
  }

  const rgbGlow = (gx, gy, gr, rgb, a) => { const g = ctx.createRadialGradient(gx, gy, 1, gx, gy, gr); g.addColorStop(0, "rgba(" + rgb + "," + a + ")"); g.addColorStop(1, "rgba(" + rgb + ",0)"); ctx.globalCompositeOperation = "lighter"; ctx.fillStyle = g; ctx.fillRect(gx - gr, gy - gr, gr * 2, gr * 2); ctx.globalCompositeOperation = "source-over"; };
  /** DÉTECTEUR : une barrière lumineuse entre deux bornes ; le faisceau s'illumine et reste allumé un instant quand on le coupe. */
  function drawDetector(pl, pressed, now) {
    const r = pl.rect, x = r.x * S, y = r.y * S, w = r.w * S, h = r.h * S, vertical = h >= w, cx = x + w / 2, cy = y + h / 2;
    const age = (now - (detFlash.has(pl.id) ? detFlash.get(pl.id) : -1e9)) / 1000, hot = pressed || age < 0.4;
    const col = hot ? "#fff3b0" : "#7affd6", rgb = hot ? "255,243,176" : "122,255,214";
    const post = (px0, py0, pw, ph) => { ctx.fillStyle = "#171e2b"; ctx.fillRect(px0, py0, pw, ph); ctx.strokeStyle = "#5b6a80"; ctx.lineWidth = 1; ctx.strokeRect(px0 + 0.5, py0 + 0.5, pw - 1, ph - 1); ctx.fillStyle = col; ctx.fillRect(px0 + pw / 2 - 1.5, py0 + ph / 2 - 1.5, 3, 3); };
    if (vertical) { post(cx - 7, y - 9, 14, 9); post(cx - 7, y + h, 14, 9); } else { post(x - 9, cy - 7, 9, 14); post(x + w, cy - 7, 9, 14); }
    const x1 = vertical ? cx : x, y1 = vertical ? y : cy, x2 = vertical ? cx : x + w, y2 = vertical ? y + h : cy;
    ctx.globalCompositeOperation = "lighter"; ctx.strokeStyle = "rgba(" + rgb + "," + (hot ? 0.38 : 0.12) + ")"; ctx.lineWidth = hot ? 12 : 8; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); ctx.globalCompositeOperation = "source-over";
    ctx.strokeStyle = col; ctx.lineWidth = hot ? 3 : 1.6; ctx.globalAlpha = hot ? 1 : 0.8;
    if (!hot) { ctx.setLineDash([7, 5]); ctx.lineDashOffset = -(now / 25) % 12; }                                                          // au repos le faisceau « scintille »
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); ctx.setLineDash([]); ctx.lineDashOffset = 0; ctx.globalAlpha = 1;
    const t = (now / 900) % 1; ctx.fillStyle = col; ctx.beginPath(); ctx.arc(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, 2.2, 0, Math.PI * 2); ctx.fill();   // un point lumineux qui balaie le faisceau
    rgbGlow(cx, cy, Math.max(30, Math.max(w, h) * 0.6), rgb, hot ? 0.35 : 0.1);
  }

  /** Interrupteur : un gros bouton-dôme jaune (vert quand on vient de l'enfoncer), distinct des plaques orange/bleues. */
  function drawSwitch(pl, pressed, now) {
    const cx = (pl.rect.x + pl.rect.w / 2) * S, base = (pl.rect.y + pl.rect.h) * S, rw = Math.max(10, pl.rect.w * S * 0.42);
    const col = pressed ? "#7aff6a" : "#ffd400";
    ctx.fillStyle = "#1b2231"; ctx.fillRect(cx - rw - 5, base - 4, rw * 2 + 10, 5);
    ctx.fillStyle = "#2a3347"; ctx.fillRect(cx - rw - 5, base - 4, rw * 2 + 10, 1.5);
    const dh = pressed ? 3 : 9;                                                  // le dôme s'écrase quand on l'enfonce
    ctx.beginPath(); ctx.moveTo(cx - rw, base - 4); ctx.quadraticCurveTo(cx, base - 4 - dh * 2, cx + rw, base - 4); ctx.closePath();
    ctx.fillStyle = pressed ? "#0f3a14" : "#4a3a06"; ctx.fill(); ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.stroke();
    ctx.strokeStyle = col; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(cx - 2, base - 4 - dh + 1); ctx.lineTo(cx + 1, base - 4 - dh * 0.5); ctx.lineTo(cx - 1, base - 4 - dh * 0.5); ctx.lineTo(cx + 2, base - 4 - 1); ctx.stroke();   // un petit éclair
    if (!pressed) { const ay = base - 20 - Math.sin(now / 300) * 2; ctx.strokeStyle = col; ctx.globalAlpha = 0.8; ctx.beginPath(); ctx.moveTo(cx - 5, ay - 6); ctx.lineTo(cx, ay); ctx.lineTo(cx + 5, ay - 6); ctx.stroke(); ctx.globalAlpha = 1; }
    glow(pressed ? "blue" : "orange", cx, base - 8, 26, pressed ? 0.3 : 0.14);
  }

  /** Boutons VERROUILLÉS (ils exigent qu'un autre bouton ait été activé) : plaque assombrie, petit cadenas, fil pointillé vers leur prérequis. */
  function drawLocks(level, state, now) {
    (level.plates || []).forEach((pl, i) => {
      if (!pl.requires) return;
      if (pl.hidden && visAlpha("p" + i, true) <= 0) return;
      const ps = state.plates[i], r = pl.rect, cx = (r.x + r.w / 2) * S, cy = (r.y + r.h / 2) * S;
      ctx.save(); ctx.setLineDash([3, 6]); ctx.strokeStyle = ps.open ? "rgba(143,232,255,0.2)" : "rgba(143,232,255,0.5)"; ctx.lineWidth = 1.5;
      for (const j of pl.requires.idx) {                                          // le fil mène au prérequis (sauf s'il est lui-même caché)
        const q = level.plates[j];
        if (q.hidden && visAlpha("p" + j, true) <= 0) continue;
        ctx.beginPath(); ctx.moveTo(cx, cy - 10); ctx.lineTo((q.rect.x + q.rect.w / 2) * S, (q.rect.y + q.rect.h / 2) * S - 10); ctx.stroke();
      }
      ctx.restore();
      const age = now - (unlockFx.has(pl.id) ? unlockFx.get(pl.id) : -1e9);
      if (ps.open && age > 900) return;                                           // déverrouillé depuis un moment : plus de cadenas
      const k = ps.open ? Math.min(1, age / 900) : 0, lx = cx, ly = cy - 24 - k * 8, col = ps.open ? "#4dff7a" : "#ffb020";
      ctx.save(); ctx.globalAlpha = ps.open ? 1 - k : 1;
      if (!ps.open) { ctx.fillStyle = "rgba(4,8,16,0.55)"; ctx.fillRect(r.x * S - 4, r.y * S - 3, r.w * S + 8, r.h * S + 5); }
      ctx.strokeStyle = col; ctx.fillStyle = "#0a0f18"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(lx, ly - 3 - (ps.open ? 4 : 0), 5, Math.PI, 0); ctx.stroke();                              // l'anse (levée quand c'est ouvert)
      ctx.fillRect(lx - 7, ly - 3, 14, 10); ctx.strokeRect(lx - 7, ly - 3, 14, 10);                                       // le corps
      ctx.fillStyle = col; ctx.fillRect(lx - 1, ly + 1, 2, 3);                                                              // le trou de serrure
      ctx.restore();
    });
  }
  function drawPlates(level, state, now) {
    drawPlatesBase(level, state, now);
    drawLocks(level, state, now);
  }
  function drawPlatesBase(level, state, now) {
    (level.plates || []).forEach((pl, i) => {
      const va = visAlpha("p" + i, pl.hidden);
      if (va <= 0) return;
      withAlpha(va, () => { mirrored(pl.facing === "DOWN" && pl.kind !== "DETECTOR", (pl.rect.y + pl.rect.h / 2) * S, () => {
      const pressed = state.plates[i].pressed;
      if (pl.kind === "SWITCH") { drawSwitch(pl, pressed, now); return; }
      if (pl.kind === "DETECTOR") { drawDetector(pl, pressed, now); return; }
      const heavy = pl.minMass > 0;
      const x = pl.rect.x * S, w = pl.rect.w * S, base = (pl.rect.y + pl.rect.h) * S;
      const dn = pressed ? 3 : 0;
      // socle métallique
      ctx.fillStyle = "#1b2231"; ctx.fillRect(x - 5, base - 3, w + 10, 5);
      ctx.fillStyle = "#2a3347"; ctx.fillRect(x - 5, base - 3, w + 10, 1.5);
      // pastille
      const col = pressed ? COLORS.robot : COLORS.danger;
      ctx.fillStyle = pressed ? "#0b3a4d" : "#3a1a0c";
      ctx.fillRect(x + 1, base - 7 + dn, w - 2, 5 - dn * 0.5);
      ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.strokeRect(x + 1, base - 7 + dn, w - 2, 5 - dn * 0.5);
      // voyants
      ctx.fillStyle = col;
      ctx.globalAlpha = pressed ? 1 : 0.5 + 0.5 * Math.sin(now / 220);
      ctx.fillRect(x - 3, base - 6, 2, 2); ctx.fillRect(x + w + 1, base - 6, 2, 2);
      ctx.globalAlpha = 1;
      // flèche(s) : posez un poids
      ctx.strokeStyle = col; ctx.lineWidth = 2;
      const ay = base - 12 - Math.sin(now / 300) * (pressed ? 0 : 2);
      ctx.beginPath(); ctx.moveTo(x + w / 2 - 6, ay - 7); ctx.lineTo(x + w / 2, ay); ctx.lineTo(x + w / 2 + 6, ay - 7); ctx.stroke();
      if (heavy) {                                                       // plaque LOURDE : 2e flèche, socle épais, bandes
        ctx.beginPath(); ctx.moveTo(x + w / 2 - 6, ay - 16); ctx.lineTo(x + w / 2, ay - 9); ctx.lineTo(x + w / 2 + 6, ay - 16); ctx.stroke();
        stripes(x - 8, base - 2, w + 16, 4, "#2a1a0e", "#ff5a1f", 6);
      }
      glow(pressed ? "blue" : "orange", x + w / 2, base - 6, 26, pressed ? 0.4 : 0.2);
    });
    });
    });
  }

  /**
   * Porte blindée à vérins : un panneau métallique coulisse dans un caisson fixé au plafond (toujours visible), guidé par deux rails
   * dont les voyants passent du rouge (fermée) à l'ambre (en mouvement) puis au vert (ouverte). Fine : elle ne dépasse de sa zone
   * de collision que par ses rails. Une face latérale décalée vers le haut donne un léger relief (effet 3/4).
   * @param {{x:number,y:number,w:number,h:number}} r Zone de la porte (sous-unités).
   * @param {number} open 0 = fermée, 1 = ouverte (valeur LISSÉE, pour l'animation).
   */
  function drawDoor(r, open, now, linear = false) {
    const x = r.x * S, y = r.y * S, w = r.w * S, h = r.h * S;
    const e = linear ? open : open * open * (3 - 2 * open);                  // ouverture adoucie ; fermeture linéaire (synchrone avec la zone qui détruit)
    const hh = doorHousing(r.h) / 16 * S;                                    // hauteur du caisson (même formule que le moteur)
    const pw = Math.max(6, w - 4), px0 = x + (w - pw) / 2;                   // le panneau est un peu plus étroit que sa zone
    const bodyTop = y + hh, bodyH = Math.max(0, h - hh);
    const bottom = bodyTop + bodyH * (1 - e);                                // bas du panneau : remonte dans le caisson
    const moving = open > 0.02 && open < 0.98;
    const lamp = open >= 0.98 ? "#4dff7a" : moving ? "#ffb020" : "#ff3a2a";
    // rails de guidage
    ctx.fillStyle = "#171e2b"; ctx.fillRect(x - 5, bodyTop, 4, bodyH); ctx.fillRect(x + w + 1, bodyTop, 4, bodyH);
    ctx.fillStyle = "#3a475b"; ctx.fillRect(x - 5, bodyTop, 1, bodyH); ctx.fillRect(x + w + 4, bodyTop, 1, bodyH);
    ctx.fillStyle = lamp; ctx.globalAlpha = 0.9;
    for (let yy = bodyTop + 18; yy < y + h - 6; yy += 38) { ctx.fillRect(x - 4, yy, 2, 5); ctx.fillRect(x + w + 2, yy, 2, 5); }
    ctx.globalAlpha = 1;
    // passage libre : une lueur verte
    if (open > 0.05) { const gl = ctx.createLinearGradient(x, 0, x + w, 0); gl.addColorStop(0, "rgba(77,255,122,0)"); gl.addColorStop(0.5, "rgba(77,255,122," + (0.13 * e) + ")"); gl.addColorStop(1, "rgba(77,255,122,0)"); ctx.fillStyle = gl; ctx.fillRect(x, bodyTop, w, bodyH); }
    // panneau
    if (bottom > bodyTop + 1) {
      const th = 5;                                                           // épaisseur visible (face latérale)
      ctx.fillStyle = "#141a26"; ctx.beginPath(); ctx.moveTo(px0 + pw, bodyTop); ctx.lineTo(px0 + pw + th, bodyTop - 3); ctx.lineTo(px0 + pw + th, bottom - 3); ctx.lineTo(px0 + pw, bottom); ctx.closePath(); ctx.fill();
      const gr = ctx.createLinearGradient(px0, 0, px0 + pw, 0); gr.addColorStop(0, "#4a576a"); gr.addColorStop(0.5, "#323c4c"); gr.addColorStop(1, "#262e3b");
      ctx.fillStyle = gr; ctx.fillRect(px0, bodyTop, pw, bottom - bodyTop);
      ctx.strokeStyle = "#7d8ea6"; ctx.lineWidth = 1; ctx.strokeRect(px0 + 0.5, bodyTop + 0.5, pw - 1, bottom - bodyTop - 1);
      for (let yy = bodyTop + 26; yy < bottom - 4; yy += 26) { ctx.fillStyle = "#1a212c"; ctx.fillRect(px0, yy, pw, 2); ctx.fillStyle = "#566680"; ctx.fillRect(px0, yy + 2, pw, 1); }   // joints des plaques
      ctx.fillStyle = "#8696ad";                                                                                                           // rivets
      for (let yy = bodyTop + 10; yy < bottom - 6; yy += 26) { ctx.fillRect(px0 + 2, yy, 1.5, 1.5); ctx.fillRect(px0 + pw - 3.5, yy, 1.5, 1.5); }
      const sc = moving ? "#ffb020" : "#ff5a1f";                                                                                         // liseré central lumineux
      ctx.globalAlpha = 0.6 + 0.25 * Math.sin(now / 240); ctx.fillStyle = sc; ctx.fillRect(x + w / 2 - 1, bodyTop + 4, 2, Math.max(0, bottom - bodyTop - 16)); ctx.globalAlpha = 1;
      stripes(px0, Math.max(bodyTop, bottom - 9), pw, Math.min(9, bottom - bodyTop), "#2a1a0e", COLORS.danger, 6);                          // lèvre de danger
      if (open < 0.05) glow("orange", x + w / 2, y + h / 2, Math.min(h * 0.45, 140), 0.10);
    }
    // caisson du mécanisme (toujours visible) + vérins
    ctx.fillStyle = "#1b2230"; ctx.fillRect(x - 7, y, w + 14, hh); ctx.strokeStyle = "#7d8ea6"; ctx.lineWidth = 1; ctx.strokeRect(x - 6.5, y + 0.5, w + 13, hh - 1);
    ctx.fillStyle = "#98a8be"; ctx.fillRect(x + 1, y + 3, 2, hh - 10); ctx.fillRect(x + w - 3, y + 3, 2, hh - 10);
    stripes(x - 7, y + hh - 5, w + 14, 5, "#2a1a0e", COLORS.danger, 6);
    // feu d'état : rouge en haut (fermée), vert en bas (ouverte), à hauteur d'yeux, à côté de la porte
    const ly = Math.max(bodyTop + 14, y + h - 84), lx = x + w + 10;
    ctx.fillStyle = "#0a0f18"; ctx.fillRect(lx - 5, ly - 14, 10, 28); ctx.strokeStyle = "#3a4656"; ctx.lineWidth = 1; ctx.strokeRect(lx - 4.5, ly - 13.5, 9, 27);
    ctx.fillStyle = open < 0.98 ? "#ff3a2a" : "#2a1212"; ctx.beginPath(); ctx.arc(lx, ly - 6, 3, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = open > 0.5 ? "#4dff7a" : "#10261a"; ctx.beginPath(); ctx.arc(lx, ly + 6, 3, 0, Math.PI * 2); ctx.fill();
    glow(open > 0.5 ? "blue" : "orange", lx, ly + (open > 0.5 ? 6 : -6), 18, 0.2);
  }

  /** Porte qui MONTE du sol (params.closeFrom "BOTTOM", niveau à l'envers) : la porte ordinaire dessinée en miroir vertical. */
  function drawDoorUp(r, open, now, linear) {
    const cy = (r.y + r.h / 2) * S;
    ctx.save(); ctx.translate(0, cy); ctx.scale(1, -1); ctx.translate(0, -cy);
    drawDoor(r, open, now, linear);
    ctx.restore();
  }

  function drawLaser(level, state, i, now) {
    const def = level.traps[i];
    const mode = state.traps[i].mode;
    const r = def.rect, em = laserEmitter(def);
    const beam = laserBeam(level, state, i);
    const vertical = em === "TOP" || em === "BOTTOM";
    const full = vertical ? r.h : r.w;
    const len = vertical ? beam.h : beam.w;
    let ex, ey, tx, ty;
    if (vertical) {
      ex = (r.x + r.w / 2) * S; tx = ex;
      ey = (em === "TOP" ? r.y : r.y + r.h) * S;
      ty = (em === "TOP" ? beam.y + beam.h : beam.y) * S;
    } else {
      ey = (r.y + r.h / 2) * S; ty = ey;
      ex = (em === "LEFT" ? r.x : r.x + r.w) * S;
      tx = (em === "LEFT" ? beam.x + beam.w : beam.x) * S;
    }
    const blink = mode === "WARN" && Math.floor(now / 80) % 2 === 0;
    const deadly = mode === "DEADLY" || blink;
    // boîtier de l'émetteur : bloc métallique + lentille
    const hx = vertical ? ex - 10 : ex - (em === "LEFT" ? 0 : 12);
    const hy = vertical ? ey - (em === "TOP" ? 0 : 12) : ey - 10;
    const hw = vertical ? 20 : 12, hh = vertical ? 12 : 20;
    ctx.fillStyle = "#222b3c"; ctx.fillRect(hx, hy, hw, hh);
    ctx.strokeStyle = "#4a5a78"; ctx.lineWidth = 1.5; ctx.strokeRect(hx + 0.75, hy + 0.75, hw - 1.5, hh - 1.5);
    const lc = mode === "OFF" ? "#3a4552" : deadly ? COLORS.warden : COLORS.robot;
    ctx.fillStyle = lc; ctx.beginPath();
    ctx.arc(vertical ? ex : hx + hw / 2, vertical ? hy + hh / 2 : ey, 3.2, 0, Math.PI * 2); ctx.fill();
    if (mode !== "OFF") glow(deadly ? "red" : "blue", vertical ? ex : hx + hw / 2, vertical ? hy + hh / 2 : ey, 14, 0.5);
    if (len <= 0) {                                         // faisceau absorbé à la source (bouclier sur l'émetteur)
      if (mode === "DEADLY") { glow("red", ex, ey, 20, 0.5); ctx.fillStyle = "#fff"; ctx.fillRect(ex - 1 + (Math.floor(now / 60) % 3) - 1, ey - 3, 2, 2); }
      return;
    }
    if (mode === "OFF") {
      ctx.strokeStyle = "#3a4552"; ctx.lineWidth = 1; ctx.setLineDash([2, 10]);
      ctx.beginPath(); ctx.moveTo(ex, ey); ctx.lineTo(tx, ty); ctx.stroke(); ctx.setLineDash([]);
      return;
    }
    const L = Math.abs(vertical ? ty - ey : tx - ex), dir = vertical ? Math.sign(ty - ey) : Math.sign(tx - ex);
    if (deadly) {
      ctx.globalCompositeOperation = "lighter";
      ctx.strokeStyle = COLORS.warden; ctx.globalAlpha = 0.35; ctx.lineWidth = 11; ctx.beginPath(); ctx.moveTo(ex, ey); ctx.lineTo(tx, ty); ctx.stroke();
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
      ctx.strokeStyle = COLORS.warden; ctx.lineWidth = 4.5; ctx.beginPath(); ctx.moveTo(ex, ey); ctx.lineTo(tx, ty); ctx.stroke();
      ctx.strokeStyle = "#ffd0d0"; ctx.lineWidth = 1.8; ctx.beginPath(); ctx.moveTo(ex, ey); ctx.lineTo(tx, ty); ctx.stroke();   // cœur blanc
      ctx.strokeStyle = COLORS.warden; ctx.lineWidth = 2; ctx.beginPath();                                                   // dentelures : silhouette "mortel"
      for (let k = 0; k <= L; k += 14) { const o = (k / 14) % 2 === 0 ? -6 : 6; if (vertical) ctx.lineTo(ex + o, ey + dir * k); else ctx.lineTo(ex + dir * k, ey + o); }
      ctx.stroke();
      glow("red", (ex + tx) / 2, (ey + ty) / 2, Math.min(Math.max(L * 0.5, 40), 120), mode === "DEADLY" ? 0.3 : 0.18);
      if (len < full) { glow("red", tx, ty, 20, 0.7); ctx.fillStyle = "#fff"; ctx.fillRect(tx - 1.5, ty - 1.5, 3, 3); }
    } else {
      ctx.strokeStyle = COLORS.robot; ctx.lineWidth = 2; ctx.setLineDash([6, 8]);
      ctx.lineDashOffset = -(now / 40) % 14;
      ctx.beginPath(); ctx.moveTo(ex, ey); ctx.lineTo(tx, ty); ctx.stroke(); ctx.setLineDash([]); ctx.lineDashOffset = 0;
      glow("blue", (ex + tx) / 2, (ey + ty) / 2, Math.min(Math.max(L * 0.4, 30), 90), 0.09);
    }
  }

  /** Dessine `fn` retourné verticalement autour de l'ordonnée `cy` (éléments fixés au PLAFOND : pointes, boutons, sortie) ; `on` faux : tel quel. */
  function mirrored(on, cy, fn) {
    if (!on) { fn(); return; }
    ctx.save(); ctx.translate(0, 2 * cy); ctx.scale(1, -1);
    try { fn(); } finally { ctx.restore(); }
  }
  /** Opacité d'un élément : 1 s'il est visible ; s'il est CACHÉ : 0 tant qu'on ne l'a pas touché, ~0,38 une fois découvert ; 0,55 dans l'éditeur. */
  const visAlpha = (key, hidden) => (!hidden ? 1 : showHidden ? 0.55 : reveal.has(key) ? 0.38 : 0);
  /**
   * Dessine `fn` avec une opacité globale `a` MÊME si le dessin règle lui-même globalAlpha (beaucoup le font) : le contexte est enveloppé
   * d'un mandataire qui MULTIPLIE chaque réglage de globalAlpha par `a`.
   */
  function withAlpha(a, fn) {
    if (a >= 1) { fn(); return; }
    const real = ctx;
    ctx = alphaContext(real, a);
    real.globalAlpha = a;
    try { fn(); } finally { ctx = real; real.globalAlpha = 1; }
  }
  function updateReveal(level, state) {
    for (const key of reveal.update(level, state)) { const r = rectOfKey(level, key); burst((r.x + r.w / 2) * S, (r.y + r.h / 2) * S, "#cfe8ff", 12, 90, 0.8); }          // une petite gerbe : « tiens, il y avait quelque chose »
  }
  /** Bloc de terrain CACHÉ : n'existe pas dans le décor pré-dessiné ; on le dessine ici, translucide, une fois découvert (ou dans l'éditeur). */
  function drawHiddenTerrain(level, now) {
    level.terrain.forEach((r, i) => {
      if (!r.hidden) return;
      const a = visAlpha("r" + i, true);
      if (a <= 0) return;
      withAlpha(a, () => {
        const x = r.x * S, y = r.y * S, w = r.w * S, h = r.h * S;
        const gr = ctx.createLinearGradient(0, y, 0, y + Math.min(h, 120)); gr.addColorStop(0, "#2a3650"); gr.addColorStop(1, "#141a28");
        ctx.fillStyle = gr; ctx.fillRect(x, y, w, h);
        ctx.strokeStyle = "#7d8ea6"; ctx.lineWidth = 2; ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);
        ctx.fillStyle = "#8fe8ff"; ctx.globalAlpha = 0.6 + 0.3 * Math.sin(now / 400); ctx.fillRect(x + 2, y, w - 4, 2);
      });
    });
  }

  function drawTempoBadge(u, p, w, S, I) {
    const A = tempoTicks(u.params),
      k = (p.tick % A) / A,
      O = k > 0.75,
      R = O ? "#ffb020" : "#7affd6",
      $ = w + I / 2,
      W = S - 10;
    ((ctx.fillStyle = "#0a0f18"),
      ctx.beginPath(),
      ctx.arc($, W, 7, 0, Math.PI * 2),
      ctx.fill(),
      (ctx.strokeStyle = R),
      (ctx.lineWidth = 1.5),
      ctx.beginPath(),
      ctx.arc($, W, 7, 0, Math.PI * 2),
      ctx.stroke(),
      (ctx.fillStyle = R),
      ctx.beginPath(),
      ctx.moveTo($, W),
      ctx.arc($, W, 4.5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (1 - k)),
      ctx.closePath(),
      ctx.fill());
  }
  const TP = "#8fe8ff",
    GV = "#ff3fa8";
  function portalRings(u, p, w, S, I, A, k = "back") {
    const O = S ? -1 : 1,
      R = A ? TP : "#4a5668",
      $ = k === "front";
    if (
      ($ ||
        ((ctx.fillStyle = "#0a0f18"),
        ctx.beginPath(),
        ctx.ellipse(u, p, 24, 6, 0, 0, Math.PI * 2),
        ctx.fill(),
        (ctx.strokeStyle = R),
        (ctx.lineWidth = 2.5),
        ctx.beginPath(),
        ctx.ellipse(u, p, 24, 6, 0, 0, Math.PI * 2),
        ctx.stroke(),
        (ctx.globalAlpha = A ? 0.55 : 0.4),
        (ctx.lineWidth = 1.5),
        ctx.beginPath(),
        ctx.ellipse(u, p, 17, 4, 0, 0, Math.PI * 2),
        ctx.stroke(),
        (ctx.globalAlpha = 1),
        A && glow("blue", u, p, 34, 0.25 * Math.max(w, 0.3))),
      !!A)
    )
      for (let W = 0; W < 3; W++) {
        const P = Math.max(0, Math.min(1, w * 3 - W));
        if (P <= 0) continue;
        const L = p - O * (10 + W * 17) * P,
          D = 22 - W * 2.5;
        ((ctx.strokeStyle = TP),
          (ctx.globalAlpha = 0.35 + 0.65 * P),
          (ctx.lineWidth = 2.5),
          ctx.setLineDash([12, 6]),
          (ctx.lineDashOffset = -(I / 60 + W * 9)),
          ctx.beginPath(),
          ctx.ellipse(u, L, D, D * 0.28, 0, 0, $ ? Math.PI : Math.PI * 2),
          ctx.stroke(),
          ctx.setLineDash([]),
          (ctx.lineDashOffset = 0),
          (ctx.globalAlpha = 1),
          $ || glow("blue", u, L, 22, 0.12 * P));
      }
  }
  function portalFlash(u, p, w, S) {
    if (S < 0.02) return;
    const I = w ? -1 : 1,
      A = p - I * 22;
    (rgbGlow(u, A, 20 + 70 * S, "255,255,255", Math.min(1, S * 1.1)),
      rgbGlow(u, A, 34 + 40 * S, "143,232,255", S * 0.8),
      (ctx.globalCompositeOperation = "lighter"),
      (ctx.fillStyle = "rgba(255,255,255," + S * 0.85 + ")"),
      ctx.fillRect(u - 5 * S - 2, Math.min(p, p - I * 70), 10 * S + 4, 70),
      (ctx.globalCompositeOperation = "source-over"));
  }
  function drawGateFronts() {
    for (const u of gateFronts)
      (withAlpha(u.alpha === void 0 ? 1 : u.alpha, () => portalRings(u.cx, u.base, u.lift, u.down, lastNow, u.active, "front")),
        u.flash > 0.02 &&
          (withAlpha(u.alpha === void 0 ? 1 : u.alpha, () => portalFlash(u.cx, u.base, u.down, u.flash)),
          u.key &&
            u.flash > 0.85 &&
            !flashed.has(u.key) &&
            (flashed.add(u.key),
            burst(u.cx, u.base - (u.down ? -22 : 22), "#ffffff", 18, 130, 0.55),
            burst(u.cx, u.base - (u.down ? -22 : 22), TP, 12, 90, 0.7))));
    gateFronts.length = 0;
  }
  const pinkGlow = (u, p, w, S) => {
    const I = ctx.createRadialGradient(u, p, 1, u, p, w);
    (I.addColorStop(0, "rgba(255,63,168," + S + ")"),
      I.addColorStop(1, "rgba(255,63,168,0)"),
      (ctx.globalCompositeOperation = "lighter"),
      (ctx.fillStyle = I),
      ctx.fillRect(u - w, p - w, w * 2, w * 2),
      (ctx.globalCompositeOperation = "source-over"));
  };
  // GRAVITÉ (G3) : niveaux à plusieurs robots : flèche ↕ FIXE au milieu de la colonne d'un inverseur qui retournerait TOUT le
  // niveau (pas d'animation : lisible en mouvement réduit) ; liseré sombre pour se détacher du rayon.
  function drawInverterSign(def, ts, st) {
    const g = st.robot ? dirOf(st, st.robot) : st.gravityDir;             // SENS PAR CORPS : celui du robot contrôlé
    if (!ts.active || g === def.gate.gravity) return;
    const r = def.rect, cx = (r.x + r.w / 2) * S, a = (def.gate.dir === "UP" ? r.y : r.y + r.h) * S, b = def.gate.surfaceY * S;
    const my = (a + b) / 2, L = Math.min(26, Math.abs(b - a) / 2 - 4);
    if (L < 8) return;
    const path = () => { ctx.beginPath(); ctx.moveTo(cx, my - L); ctx.lineTo(cx, my + L); ctx.moveTo(cx - 7, my - L + 8); ctx.lineTo(cx, my - L); ctx.lineTo(cx + 7, my - L + 8); ctx.moveTo(cx - 7, my + L - 8); ctx.lineTo(cx, my + L); ctx.lineTo(cx + 7, my + L - 8); };
    ctx.save(); ctx.lineCap = "round"; ctx.lineJoin = "round";
    path(); ctx.lineWidth = 6; ctx.strokeStyle = "rgba(4,6,14,0.9)"; ctx.stroke();
    path(); ctx.lineWidth = 2.5; ctx.strokeStyle = "#ffffff"; ctx.stroke();
    if (def.gate.scope === "LOCAL") {                                      // INVERSEUR LOCAL : un CADRE autour de la flèche (« ce corps seulement »)
      ctx.lineWidth = 5; ctx.strokeStyle = "rgba(4,6,14,0.9)"; ctx.strokeRect(cx - 12, my - L - 4, 24, 2 * L + 8);
      ctx.lineWidth = 2; ctx.strokeStyle = "#ffffff"; ctx.strokeRect(cx - 12, my - L - 4, 24, 2 * L + 8);
    }
    ctx.restore();
  }
  function drawInverter(u, p, w, S_) {
    const I = u.rect,
      A = I.x * S,
      k = I.y * S,
      O = I.w * S,
      R = I.h * S,
      $ = A + O / 2,
      W = u.gate.dir === "UP",
      P = W ? k + R : k,
      L = u.gate.surfaceY * S,
      D = p.active,
      x = W ? -1 : 1,
      B = D && (w.robot ? dirOf(w, w.robot) : w.gravityDir) !== u.gate.gravity,
      X = Math.max(O * 0.75, 30),
      G = B ? 0.5 : D ? 0.2 : 0.07,
      j = (J) => "rgba(255,63,168," + J + ")";
    for (const J of rayWindows(Math.abs(L - P))) {
      const ue = P + x * J.from,
        he = P + x * J.to,
        Oe = Math.min(ue, he),
        He = Math.abs(he - ue),
        Pe = ctx.createLinearGradient(0, ue, 0, he);
      (J.kind === "start"
        ? (Pe.addColorStop(0, j(G)), Pe.addColorStop(1, j(0)))
        : J.kind === "end"
          ? (Pe.addColorStop(0, j(0)), Pe.addColorStop(1, j(G)))
          : (Pe.addColorStop(0, j(G)), Pe.addColorStop(0.5, j(G * 0.5)), Pe.addColorStop(1, j(G))),
        (ctx.fillStyle = Pe),
        ctx.fillRect($ - X / 2, Oe, X, He));
      const De = ctx.createLinearGradient(0, ue, 0, he);
      if (
        (J.kind === "start"
          ? (De.addColorStop(0, j(D ? 0.6 : 0.25)), De.addColorStop(1, j(0)))
          : J.kind === "end"
            ? (De.addColorStop(0, j(0)), De.addColorStop(1, j(D ? 0.6 : 0.25)))
            : (De.addColorStop(0, j(D ? 0.6 : 0.25)), De.addColorStop(0.5, j(0.15)), De.addColorStop(1, j(D ? 0.6 : 0.25))),
        (ctx.strokeStyle = De),
        (ctx.lineWidth = 1.5),
        ctx.beginPath(),
        ctx.moveTo($ - X / 2, ue),
        ctx.lineTo($ - X / 2, he),
        ctx.moveTo($ + X / 2, ue),
        ctx.lineTo($ + X / 2, he),
        ctx.stroke(),
        D)
      ) {
        const Et = Math.max(1, Math.floor(He / 22));
        ((ctx.strokeStyle = GV), (ctx.lineWidth = 2.5));
        for (let Rn = 0; Rn < Et; Rn++) {
          const pi = (S_ / 900 + Rn / Et) % 1,
            En = ue + x * pi * He;
          ((ctx.globalAlpha = (B ? 0.9 : 0.35) * Math.sin(pi * Math.PI)),
            ctx.beginPath(),
            ctx.moveTo($ - 9, En - x * 7),
            ctx.lineTo($, En),
            ctx.lineTo($ + 9, En - x * 7),
            ctx.stroke());
        }
        ctx.globalAlpha = 1;
      }
    }
    ((ctx.fillStyle = "#1a1020"),
      ctx.fillRect(A - 3, k, O + 6, R),
      (ctx.strokeStyle = D ? GV : "#5a3a50"),
      (ctx.lineWidth = 2),
      ctx.strokeRect(A - 3, k, O + 6, R),
      (ctx.fillStyle = D ? GV : "#5a3a50"),
      ctx.fillRect(A + 6, k + R / 2 - 1, O - 12, 2),
      ctx.setLineDash([6, 5]),
      (ctx.strokeStyle = GV),
      (ctx.globalAlpha = D ? 0.7 : 0.25),
      (ctx.lineWidth = 2),
      ctx.beginPath(),
      ctx.ellipse($, L, X / 2 + 4, 5, 0, 0, Math.PI * 2),
      ctx.stroke(),
      ctx.setLineDash([]),
      (ctx.globalAlpha = 1),
      D && pinkGlow($, P, 40, B ? 0.4 : 0.14));
  }
  function drawRobotTransit(state, tr, now) {
    const r = state.robot, p = Math.min(1, Math.max(0, (state.tick - tr.start) / (tr.end - tr.start)));
    const x = r.x * S, y = r.y * S, w = r.w * S, h = r.h * S, cx = x + w / 2, cy = y + h / 2, def = CHASSIS[r.chassis] || CHASSIS.RUNNER;
    const pose = livePose(r.chassis, { ...r, vx: 0, vy: 0, onGround: true }, { now, gravityDir: 1, speed: def.speed, squash: 0, pushing: false, gliding: false });
    ctx.save();
    if (tr.kind === "INVERTER") {
      // Le robot est VISIBLE tout le long du trajet et SE RETOURNE seul (de la tête en haut à la tête en bas) ; seul le rayon n'est visible qu'aux deux bouts.
      ctx.translate(cx, cy);
      ctx.rotate(Math.sin(p * Math.PI * 2) * 0.18);                       // un léger balancement pendant le retournement
      ctx.scale(1, (dirOf(state, r) < 0 ? -1 : 1) * Math.cos(p * Math.PI));   // 1 -> 0 (de profil) -> -1 (retourné) ; parti tête en bas : l'inverse
      ctx.translate(-cx, -cy);
      pinkGlow(cx, cy, 70, 0.35);
      drawBot(ctx, cx, y + h, r.chassis, pose, { flip: false, sx: 1, sy: 1, now, id: r.id });
    } else {
      const pr = p < 0.5 ? portalPhase(p / 0.5, true) : portalPhase((p - 0.5) / 0.5, false);        // portail : il reste DEBOUT, il s'efface dans le flash (entrée) ou apparaît dedans (sortie)
      if (pr.robotAlpha <= 0.01) { ctx.restore(); return; }
      const flip = dirOf(state, r) < 0;                                   // SENS PAR CORPS
      ctx.globalAlpha = pr.robotAlpha;
      glow("blue", cx, cy, 50, 0.3 * pr.robotAlpha);
      drawBot(ctx, cx, flip ? y : y + h, r.chassis, pose, { flip, sx: 1, sy: 1, now, id: r.id });
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  }
  function drawTraps(u, p, w) {
    (u.traps || []).forEach((S_, I) => {
      const A = visAlpha("t" + I, S_.hidden);
      A <= 0 ||
        withAlpha(A, () => mirrored(S_.type === "SPIKES" && S_.params.facing === "DOWN", (S_.rect.y + S_.rect.h / 2) * S, () => {
          const k = p.traps[I],
            O = S_.rect,
            R = O.x * S,
            $ = O.y * S,
            W = O.w * S,
            P = O.h * S;
          if (S_.type === "SPIKES") {
            const L = Math.max(1, Math.round(W / 18)),
              D = W / L;
            ((ctx.fillStyle = "#1a2030"), ctx.fillRect(R, $ + P - 4, W, 4));
            for (let x = 0; x < L; x++) {
              const B = k.powered,
                X = B ? 5 : P,
                G = ctx.createLinearGradient(0, $ + P - X, 0, $ + P);
              (G.addColorStop(0, B ? "#4a5260" : "#c9d3e3"),
                G.addColorStop(1, "#4a5568"),
                (ctx.fillStyle = G),
                ctx.beginPath(),
                ctx.moveTo(R + x * D + 1, $ + P - 2),
                ctx.lineTo(R + x * D + D / 2, $ + P - X),
                ctx.lineTo(R + (x + 1) * D - 1, $ + P - 2),
                ctx.closePath(),
                ctx.fill(),
                B || ((ctx.fillStyle = COLORS.danger), ctx.beginPath(), ctx.arc(R + x * D + D / 2, $ + P - X + 2, 1.8, 0, Math.PI * 2), ctx.fill()));
            }
            k.powered || glow("orange", R + W / 2, $ + P / 2, Math.max(W, 40) * 0.6, 0.16);
          } else if (S_.type === "CRUMBLE" && k.state !== "DONE") {
            const L = k.state === "ARMED",
              D = L ? Math.sin(w / 25) * 2 : 0,
              x = ctx.createLinearGradient(0, $, 0, $ + P);
            (x.addColorStop(0, "#232c40"),
              x.addColorStop(1, "#141a28"),
              (ctx.fillStyle = x),
              ctx.fillRect(R + D, $, W, P),
              (ctx.strokeStyle = L ? COLORS.danger : "#4a5568"),
              (ctx.lineWidth = 2),
              ctx.strokeRect(R + D + 1, $ + 1, W - 2, P - 2),
              (ctx.strokeStyle = L ? COLORS.danger : "rgba(255,150,80,0.5)"),
              (ctx.lineWidth = 1.5),
              ctx.beginPath());
            for (let B = 0; B < Math.max(2, Math.round(W / 40)); B++) {
              const X = R + D + 8 + ((B * 41) % Math.max(10, W - 10));
              (ctx.moveTo(X, $), ctx.lineTo(X + 5, $ + P * 0.4), ctx.lineTo(X - 3, $ + P * 0.7), ctx.lineTo(X + 4, $ + P));
            }
            (ctx.stroke(), L && glow("orange", R + W / 2, $ + P / 2, Math.max(W, P) * 0.6, 0.25));
          } else if (S_.type === "LASER") drawLaser(u, p, I, w);
          else if (S_.type === "PORTAL") {
            const L = p.transit && p.transit.kind === "PORTAL" ? p.transit : null;
            let D = IDLE_LIFT,
              x = 0;
            if (L) {
              const j = padRole((p.tick - L.start) / (L.end - L.start), I, L.from, L.to);
              j.role && ({ lift: D, flash: x } = portalPhase(j.t, j.role === "in"));
            }
            const B = S_.params.facing === "DOWN",
              X = R + W / 2,
              G = B ? $ : $ + P;
            (portalRings(X, G, k.active ? D : 0, B, w, k.active, "back"),
              gateFronts.push({
                cx: X,
                base: G,
                lift: k.active ? D : 0,
                down: B,
                active: k.active,
                flash: x,
                alpha: A,
                key: L ? L.start + ":" + I : null,
              }));
          } else if (S_.type === "INVERTER") { drawInverter(S_, k, p, w); if (p.others) drawInverterSign(S_, k, p); }
          else if (S_.type === "DOOR") {
            const L = k.state === "OPEN" ? 1 : 0;
            let D = doorAnim.has(I) ? doorAnim.get(I) : L,
              x = !1;
            (k.state === "CLOSING"
              ? ((D = 1 - Math.min(1, (p.tick - k.closeStart) / DOOR_CLOSE_TICKS)), (x = !0))
              : (D += Math.max(-frameDt * 3.2, Math.min(frameDt * 3.2, L - D))),
              doorAnim.set(I, D),
              S_.params.orient === "H" ? drawDoorH(O, D, w, x, S_.params.side) : S_.params.closeFrom === "BOTTOM" ? drawDoorUp(O, D, w, x) : drawDoor(O, D, w, x));
          }
          S_.params && S_.params.tempo > 0 && drawTempoBadge(S_, p, R, $, W);
        }));
    });
  }
  function drawExit(level, now) {
    const e = level.exit;
    mirrored(e.facing === "DOWN", (e.y + e.h / 2) * S, () => drawExitBase(level, now));          // suspendue au plafond dans un niveau en antigravité
  }
  function drawExitBase(u, p) {
    const w = u.exit,
      S_ = w.x * S,
      I = w.y * S,
      A = w.w * S,
      k = w.h * S,
      O = ctx.createLinearGradient(0, I, 0, I + k);
    (O.addColorStop(0, "#3a1608"),
      O.addColorStop(1, "#150804"),
      (ctx.fillStyle = O),
      ctx.beginPath(),
      ctx.moveTo(S_, I + k),
      ctx.lineTo(S_, I + A / 2),
      ctx.arc(S_ + A / 2, I + A / 2, A / 2, Math.PI, 0),
      ctx.lineTo(S_ + A, I + k),
      ctx.closePath(),
      ctx.fill(),
      ctx.save(),
      ctx.beginPath(),
      ctx.rect(S_, I, A, k),
      ctx.clip(),
      (ctx.strokeStyle = "#ff9a5c"),
      (ctx.lineWidth = 1.6));
    for (let R = 0; R < 5; R++) {
      const $ = (p / 1100 + R * 0.2) % 1;
      ctx.globalAlpha = Math.sin($ * Math.PI) * 0.7;
      const W = I + k - $ * k;
      (ctx.beginPath(), ctx.moveTo(S_ + 4 + (R * (A - 8)) / 4, W), ctx.lineTo(S_ + 4 + (R * (A - 8)) / 4, W - 12), ctx.stroke());
    }
    (ctx.restore(),
      (ctx.globalAlpha = 1),
      (ctx.globalCompositeOperation = "lighter"),
      (ctx.strokeStyle = COLORS.danger),
      (ctx.globalAlpha = 0.3),
      (ctx.lineWidth = 8),
      ctx.beginPath(),
      ctx.moveTo(S_, I + k),
      ctx.lineTo(S_, I + A / 2),
      ctx.arc(S_ + A / 2, I + A / 2, A / 2, Math.PI, 0),
      ctx.lineTo(S_ + A, I + k),
      ctx.stroke(),
      (ctx.globalAlpha = 1),
      (ctx.globalCompositeOperation = "source-over"),
      (ctx.strokeStyle = COLORS.danger),
      (ctx.lineWidth = 3),
      ctx.beginPath(),
      ctx.moveTo(S_, I + k),
      ctx.lineTo(S_, I + A / 2),
      ctx.arc(S_ + A / 2, I + A / 2, A / 2, Math.PI, 0),
      ctx.lineTo(S_ + A, I + k),
      ctx.stroke(),
      glow("orange", S_ + A / 2, I + k / 2, 70 + Math.sin(p / 300) * 6, 0.4));
  }
  function drawCarcasses(u, p) {
    for (const w of u.carcasses) {
      const S_ = w.x * S,
        I = w.y * S,
        A = w.w * S,
        k = w.h * S,
        O = CHASSIS[w.chassis] || CHASSIS.RUNNER;
      let R = 1,
        $ = 0;
      if (w.phase === "DISSOLVING") {
        const W = Math.max(0, w.phaseEndTick - u.tick);
        ((R = Math.max(0.12, Math.min(1, W / 30))), ($ = Math.sin(p / 30) * 1.5));
      }
      if (O.laserJamRadius && w.phase !== "DISSOLVING") {
        const W = S_ + A / 2,
          P = I + k / 2,
          L = O.laserJamRadius * S;
        ((ctx.globalAlpha = 0.28),
          (ctx.strokeStyle = COLORS.robot),
          (ctx.lineWidth = 2),
          ctx.setLineDash([3, 12]),
          ctx.beginPath(),
          ctx.arc(W, P, L, 0, Math.PI * 2),
          ctx.stroke(),
          ctx.setLineDash([]),
          (ctx.globalAlpha = 1),
          glow("blue", W, P, 30, 0.16 + Math.sin(p / 200) * 0.05));
      }
      ((ctx.globalAlpha = R),
        drawBot(ctx, S_ + A / 2 + $, I + k, w.chassis, deadPose(w.id, w.chassis), { now: p, id: w.id, tilt: u.others ? wobble(w, p) : 0 }),
        w.phase === "SOLID" &&
          (Math.floor(p / 140) + w.id * 7) % 23 === 0 &&
          ((ctx.fillStyle = "#ffb070"), ctx.fillRect(S_ + A * 0.5 + ((w.id * 5) % 7) - 3, I + k * 0.35, 2, 2)),
        (ctx.globalAlpha = 1),
        w.phase === "CLEANING" &&
          ((ctx.strokeStyle = COLORS.janitor),
          (ctx.lineWidth = 2),
          ctx.setLineDash([4, 4]),
          ctx.strokeRect(S_ - 3, I - 3, A + 6, k + 6),
          ctx.setLineDash([]),
          glow("violet", S_ + A / 2, I + k / 2, 34, 0.25 + Math.sin(p / 120) * 0.08)));
    }
  }
  function drawCleaners(u, p, w) {
    (u.cleaners || []).forEach((S_, I) => {
      const A = p.cleaners[I],
        k = A.x * S,
        O = A.y * S,
        R = S_.w * S,
        $ = S_.h * S,
        W = Math.sin(w / 340 + I * 1.7) * 2.2,
        P = k + R / 2,
        L = O + $ / 2 + W,
        D = A.state === "DORMANT";
      if (((ctx.globalAlpha = D ? 0.5 : 1), S_.behavior === "JANITOR")) {
        if (!D) {
          const G = ctx.createLinearGradient(0, L, 0, L + 60);
          (G.addColorStop(0, "rgba(184,77,255,0.22)"),
            G.addColorStop(1, "rgba(184,77,255,0)"),
            (ctx.fillStyle = G),
            ctx.beginPath(),
            ctx.moveTo(P - 5, L + $ / 2 - 4),
            ctx.lineTo(P + 5, L + $ / 2 - 4),
            ctx.lineTo(P + 26, L + 60),
            ctx.lineTo(P - 26, L + 60),
            ctx.closePath(),
            ctx.fill());
        }
        ((ctx.fillStyle = "#170b24"),
          ctx.beginPath(),
          ctx.ellipse(P, L + 5, R / 2, $ / 4 + 1, 0, 0, Math.PI * 2),
          ctx.fill(),
          (ctx.strokeStyle = COLORS.janitor),
          (ctx.lineWidth = 2.4),
          ctx.stroke());
        const x = ctx.createRadialGradient(P - 4, L - 9, 2, P, L - 3, R / 2);
        (x.addColorStop(0, "#9b55e0"),
          x.addColorStop(0.55, "#4a1f78"),
          x.addColorStop(1, "#1d0c30"),
          (ctx.fillStyle = x),
          ctx.beginPath(),
          ctx.arc(P, L - 1, R / 2 - 2, Math.PI, 0),
          ctx.closePath(),
          ctx.fill(),
          (ctx.strokeStyle = "#d9a8ff"),
          (ctx.lineWidth = 2),
          ctx.stroke(),
          (ctx.strokeStyle = "rgba(255,255,255,0.35)"),
          (ctx.lineWidth = 1.5),
          ctx.beginPath(),
          ctx.arc(P, L - 1, R / 2 - 6, Math.PI * 1.15, Math.PI * 1.55),
          ctx.stroke());
        const B = A.targetId > 0 ? 1 : 0;
        ((ctx.fillStyle = "#0b0412"),
          ctx.beginPath(),
          ctx.arc(P + A.facing * 3, L - 6, 4.6, 0, Math.PI * 2),
          ctx.fill(),
          (ctx.fillStyle = "#f2dcff"),
          ctx.beginPath(),
          ctx.arc(P + A.facing * 3, L - 6, 2.2 + B * 0.6, 0, Math.PI * 2),
          ctx.fill(),
          (ctx.fillStyle = COLORS.janitor));
        for (let G = -2; G <= 2; G++) ((ctx.globalAlpha = 0.5 + 0.5 * Math.sin(w / 200 + G)), ctx.fillRect(P + G * 6 - 1, L + 7, 2.4, 2));
        ctx.globalAlpha = D ? 0.5 : 1;
        const X = A.state === "CLEANING" ? w / 70 : w / 400;
        ((ctx.strokeStyle = COLORS.janitor), (ctx.lineWidth = 2), ctx.beginPath());
        for (let G = 0; G < 3; G++) {
          const j = X + G * 2.094;
          (ctx.moveTo(P + Math.cos(j) * (R / 2 - 2), L + $ / 2 - 3 + Math.sin(j) * 2.5),
            ctx.lineTo(P + Math.cos(j) * (R / 2 + 6), L + $ / 2 - 3 + Math.sin(j) * 4));
        }
        (ctx.stroke(), D || glow("violet", P, L, R * 1.1, 0.28));
      } else {
        if (!D) {
          const G = 8 + Math.sin(w / 45) * 3,
            j = ctx.createLinearGradient(0, L + $ / 2, 0, L + $ / 2 + G + 6);
          (j.addColorStop(0, "rgba(255,200,120,0.9)"),
            j.addColorStop(1, "rgba(255,42,42,0)"),
            (ctx.fillStyle = j),
            ctx.beginPath(),
            ctx.moveTo(P - 6, L + $ / 2 - 2),
            ctx.lineTo(P + 6, L + $ / 2 - 2),
            ctx.lineTo(P, L + $ / 2 + G + 6),
            ctx.closePath(),
            ctx.fill());
        }
        ((ctx.fillStyle = "#2a0707"),
          (ctx.strokeStyle = COLORS.warden),
          (ctx.lineWidth = 3),
          (ctx.lineJoin = "miter"),
          ctx.beginPath(),
          ctx.moveTo(P, L - $ / 2),
          ctx.lineTo(P + R / 2, L - $ / 6),
          ctx.lineTo(P + R * 0.3, L + $ / 2),
          ctx.lineTo(P - R * 0.3, L + $ / 2),
          ctx.lineTo(P - R / 2, L - $ / 6),
          ctx.closePath(),
          ctx.fill(),
          ctx.stroke(),
          (ctx.lineJoin = "round"),
          ctx.beginPath(),
          ctx.moveTo(P - R / 2, L - $ / 6),
          ctx.lineTo(P - R / 2 - 8, L - $ / 3),
          ctx.moveTo(P + R / 2, L - $ / 6),
          ctx.lineTo(P + R / 2 + 8, L - $ / 3),
          ctx.stroke());
        const x = A.targetId === -1 && !D;
        let B = 0,
          X = 0;
        if (!D && A.targetId !== null) {
          let G, j;
          if (A.targetId === -1 && p.robot) ((G = (p.robot.x + p.robot.w / 2) * S), (j = (p.robot.y + p.robot.h / 2) * S));
          else {
            const J = p.carcasses.find((ue) => ue.id === A.targetId);
            J && ((G = (J.x + J.w / 2) * S), (j = (J.y + J.h / 2) * S));
          }
          if (G !== void 0) {
            const J = Math.hypot(G - P, j - L) || 1;
            ((B = ((G - P) / J) * 2.6), (X = ((j - L) / J) * 2.6));
          }
        }
        ((ctx.fillStyle = D ? "#3a3000" : x ? COLORS.warden : COLORS.eyeCalm),
          ctx.beginPath(),
          ctx.arc(P, L - 2, R / 5.5, 0, Math.PI * 2),
          ctx.fill(),
          (ctx.fillStyle = D ? "#000" : x ? "#2a0000" : "#2a2200"),
          ctx.beginPath(),
          ctx.arc(P + B, L - 2 + X, R / 11, 0, Math.PI * 2),
          ctx.fill(),
          D || glow("red", P, L, R * 1.3, x ? 0.5 : 0.26));
      }
      ctx.globalAlpha = 1;
    });
  }
  function isPushing(u, p) {
    if (p.vx === 0 || !p.onGround) return !1;
    for (const w of u.carcasses) {
      if (w.y + w.h <= p.y || w.y >= p.y + p.h) continue;
      const S = p.facing > 0 ? w.x - (p.x + p.w) : p.x - (w.x + w.w);
      if (S >= 0 && S <= 32) return !0;
    }
    return !1;
  }
  // ROBOTS MULTIPLES : robots en veille LÉGÈREMENT estompés, yeux FERMÉS ; repères (chevron, « z ») : drawSquadMarkers.
  // GLISSEMENT : un passager qui glisse (drapeau slip de l'état) VACILLE. Le glissement peut ne durer que 2 ou 3 ticks : le rendu
  // garde l'instant du dernier glissement vu (mémoire VISUELLE seulement, hors de l'état) et fait vaciller pendant WOBBLE_MS.
  const WOBBLE_MS = 300, wobbleSeen = new Map();
  const wobble = (w, p) => {
    if (w.slip) wobbleSeen.set(w.id, p);
    const t = wobbleSeen.get(w.id);
    if (t === undefined) return 0;
    if (p - t > WOBBLE_MS || p < t) { wobbleSeen.delete(w.id); return 0; }
    return 0.16 * (1 - (p - t) / WOBBLE_MS) * Math.sin(p / 28);
  };
  // ÉCRASEMENT : pendant l'annonce (champ crush), le corps se TASSE jusqu'à 75 % de sa hauteur (et s'élargit un peu).
  // Flamme du PLANEUR : réduite comme sa portée quand il porte quelqu'un ((P − C) / P).
  const jetK = (u, w) => { if (w.chassis !== "ATTRACTOR") return 1; const P = (CHASSIS.ATTRACTOR).pushWeight; return Math.max(0, P - loadOf(u, w)) / P; };
  // POIDS : 1 à 4 carrés de 3 px sur la poitrine (forme lisible sans la couleur), sur une plaque sombre ; ROUGES et
  // clignotants pendant la compression. Niveaux à plusieurs robots seulement, masqués en vue d'ensemble (zoom < 1).
  function drawWeights(u, p) {
    if (cam.zoom < 1) return;
    for (const w of u.robot ? u.others.concat([u.robot]) : u.others) {
      const wp = weightPlate(w);
      ctx.fillStyle = "rgba(4,6,14,0.75)"; ctx.fillRect(wp.plate.x, wp.plate.y, wp.plate.w, wp.plate.h);
      ctx.fillStyle = w.crush ? (Math.floor(p / 110) % 2 ? "#ff3b5c" : "#7a1020") : "#dff7ff";
      for (const d of wp.dots) ctx.fillRect(d.x, d.y, d.w, d.h);
    }
  }
  // FIL : bobines des stations, puis fils de tous les robots vivants (aucun piquet de portée : retirés le 16/12/2026).
  function drawTethers(u, level) {
    const live = [...(u.others || []), u.robot].filter(Boolean);
    // bobines : une par station À FIL (fil par station : une station sans fil n'en a pas) ; les tours restants montrent la
    // longueur encore disponible de SON fil (forme, pas couleur)
    level.stations.forEach((s, i) => {
      const Lmax = stationTether(level, i);
      if (Lmax === null) return;
      const id = u.stations[i].robot, b = id === null ? null : live.find((r) => r.id === id), v = b ? ropeView(u, level, b) : null;
      const g = spoolGeometry(level, i), turns = v ? spoolTurns(v.L, Lmax) : ROPE.spoolTurns;
      ctx.fillStyle = "rgba(4,6,14,0.85)"; ctx.beginPath(); ctx.arc(g.x, g.y, g.r + 1.5, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = ROPE_COL; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(g.x, g.y, g.r, 0, Math.PI * 2); ctx.stroke();
      ctx.lineWidth = 1;
      for (let k = 0; k < turns; k++) { ctx.beginPath(); ctx.arc(g.x, g.y, 1.5 + k * 1.05, 0, Math.PI * 2); ctx.stroke(); }
      ctx.fillStyle = ROPE_COL; ctx.fillRect(g.x - 1, g.y - 1, 2, 2);
    });
    // fils des CARCASSES RETENUES : gris, en tirets, plus fins, sans perles, point au bout ; estompés avec la carcasse (sous les fils vivants)
    for (const h of heldRopeViews(u, level)) {
      ctx.globalAlpha = h.alpha; ctx.strokeStyle = DEAD_ROPE_COL; ctx.lineWidth = ROPE.deadWidth; ctx.lineCap = "round"; ctx.setLineDash(ROPE.deadDash);
      ctx.beginPath(); ctx.moveTo(h.pts[0].x, h.pts[0].y);
      for (let i = 1; i < h.pts.length; i++) ctx.lineTo(h.pts[i].x, h.pts[i].y);
      ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = DEAD_ROPE_COL; ctx.beginPath(); ctx.arc(h.end.x, h.end.y, ROPE.deadDot, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 1; ctx.lineCap = "butt";
    }
    // fils
    for (const b of live) {
      const v = ropeView(u, level, b);
      if (!v) continue;                                                     // le fil part TOUJOURS de la bobine, même robot sur sa station
      const pts = v.pts;
      ctx.strokeStyle = ROPE_COL; ctx.lineWidth = v.look === "HUNG" ? 2 : 1.5; ctx.lineCap = "round";
      const line = v.curve || pts;                                          // qui pend : courbe échantillonnée (sans saut aux coins)
      ctx.beginPath(); ctx.moveTo(line[0].x, line[0].y);
      for (let i = 1; i < line.length; i++) ctx.lineTo(line[i].x, line[i].y);
      ctx.stroke();
      if (v.sag === 0) { ctx.fillStyle = ROPE_COL; for (const p of beads(pts)) { ctx.beginPath(); ctx.arc(p.x, p.y, 1.3, 0, Math.PI * 2); ctx.fill(); } }
      ctx.lineCap = "butt";
    }
  }
  // FIL : CROCHET des robots suspendus ET de ceux qui se balancent (V2b) (tige au-dessus de la tête et un J), par-dessus le robot.
  function drawHooks(u, level = curLevel) {
    for (const b of [...(u.others || []), u.robot]) {
      if (!b || !(b.hung || b.swing)) continue;
      const v = ropeView(u, level, b); if (!v) continue;
      const h = hookGeometry(b, v.pts[v.pts.length - 2]);
      ctx.strokeStyle = "rgba(4,6,14,0.9)"; ctx.lineWidth = 4; hookPath(h); ctx.stroke();
      ctx.strokeStyle = MARK_COLOR; ctx.lineWidth = 2; hookPath(h); ctx.stroke();
    }
  }
  function hookPath(h) {
    ctx.beginPath(); ctx.moveTo(h.x, h.top); ctx.lineTo(h.x, h.bottom - h.r);
    ctx.arc(h.x + h.r, h.bottom - h.r, h.r, Math.PI, Math.PI * 0.15, true);
  }
  // BOUCLES : deux BORNES fixes au sol aux bouts du trajet de chaque robot rejoué (poteau + tête ronde, sans animation).
  function drawLoopEnds(u) {
    for (const w of u.others) for (const e of loopEnds(w)) {
      ctx.fillStyle = "rgba(4,6,14,0.85)"; ctx.fillRect(e.x - 2, e.y - 9, 4, 9);
      ctx.fillStyle = MARK_COLOR; ctx.fillRect(e.x - 1, e.y - 8, 2, 8);
      ctx.beginPath(); ctx.arc(e.x, e.y - 9, 2.2, 0, Math.PI * 2); ctx.fill();
    }
  }
  function drawIdleRobots(u, p) {
    for (const w of u.others) {
      const x = w.x * S, y = w.y * S, cw = w.w * S, ch = w.h * S, q = crushSquash(w);
      const pose = livePose(w.chassis, { ...w, vx: 0 }, { now: p, gravityDir: 1, speed: (CHASSIS[w.chassis] || CHASSIS.RUNNER).speed, squash: 0 });
      const awake = !!w.loop;                                                // BOUCLES : un robot rejoué est ACTIF (néon allumé, yeux ouverts)
      ctx.globalAlpha = awake ? 1 : 0.8;                                     // en veille : légèrement estompé (le néon éteint fait le reste)
      drawBot(ctx, x + cw / 2, y + ch, w.chassis, pose, { now: p, id: w.id, sleep: !awake, tilt: awake ? 0 : wobble(w, p), sx: 1 + 0.12 * q, sy: 1 - 0.25 * q, jetK: jetK(u, w) });
      ctx.globalAlpha = 1;
    }
  }
  // REPÈRES DES NIVEAUX À PLUSIEURS ROBOTS (géométrie : marker.js), formes lisibles sans la couleur ; seuls les « Zzz » sont animés :
  // le robot contrôlé a les yeux OUVERTS (dessin normal) et un CHEVRON du côté libre (▼ tête libre ; ◀ ou ▶ sur le flanc dans une pile) ;
  // un robot en veille a le néon ÉTEINT et les yeux FERMÉS (drawIdleRobots) et, seulement si sa tête est libre, « Zzz » au-dessus.
  // Les carrés de poids sont dessinés APRÈS : aucun repère ne peut les cacher. En vue d'ensemble (zoom < 1), ils grossissent de 1 / zoom.
  function drawSquadMarkers(u, level, now, flipped = false) {
    const k = cam.zoom < 1 ? 1 / cam.zoom : 1;
    ctx.save();
    ctx.lineJoin = "round"; ctx.lineCap = "round";
    for (const w of u.others) {
      if (w.loop) {                                                          // BOUCLES : flèche en boucle FIXE (pas de « Zzz », pas d'animation)
        const m = loopMark(w, k);
        const shape = () => { ctx.beginPath(); ctx.arc(m.cx, m.cy, m.r, m.a0, m.a1); ctx.moveTo(m.head[0][0], m.head[0][1]); ctx.lineTo(m.head[1][0], m.head[1][1]); ctx.moveTo(m.head[0][0], m.head[0][1]); ctx.lineTo(m.head[2][0], m.head[2][1]); };
        shape(); ctx.lineWidth = 3 * k; ctx.strokeStyle = "rgba(4,6,14,0.85)"; ctx.stroke();
        shape(); ctx.lineWidth = 1.4 * k; ctx.strokeStyle = MARK_COLOR; ctx.stroke();
        continue;
      }
      const zs = sleepZ(u, w, k, level);
      if (!zs) continue;
      zs.forEach((z, i) => {                                                 // « Zzz » ANIMÉS : chaque z monte et s'efface, en décalé
        const a = zAnim(now, i, w.id), dy = -a.rise * k;
        if (a.alpha <= 0.01) return;
        const q = zStroke(z, flipped);                                       // niveau à l'envers : le « z » reste lisible à l'écran
        const path = () => { ctx.beginPath(); ctx.moveTo(q[0][0], q[0][1] + dy); ctx.lineTo(q[1][0], q[1][1] + dy); ctx.lineTo(q[2][0], q[2][1] + dy); ctx.lineTo(q[3][0], q[3][1] + dy); };
        ctx.globalAlpha = a.alpha;
        path(); ctx.lineWidth = 2.4 * k; ctx.strokeStyle = "rgba(4,6,14,0.8)"; ctx.stroke();
        path(); ctx.lineWidth = 1.1 * k; ctx.strokeStyle = SLEEP_COLOR; ctx.stroke();
        ctx.globalAlpha = 1;
      });
    }
    if (u.robot && !u.transit) {
      const m = chevronGeometry(u, u.robot, k, level);
      ctx.beginPath(); ctx.moveTo(m.tri[0][0], m.tri[0][1]); ctx.lineTo(m.tri[1][0], m.tri[1][1]); ctx.lineTo(m.tri[2][0], m.tri[2][1]); ctx.closePath();
      ctx.lineWidth = 3 * k; ctx.strokeStyle = "rgba(4,6,14,0.9)"; ctx.stroke();
      ctx.fillStyle = MARK_COLOR; ctx.fill();
    }
    ctx.restore();
  }
  // BOUCLES : MINUTEUR D'ENREGISTREMENT (rectimer.js), en coordonnées d'écran (taille fixe en dp) : pastille sombre bordée,
  // disque plein + « REC » + temps restant ; rien pendant le rejeu ni hors enregistrement.
  let recPxPerDp = 2;
  function drawRecTimer(u, level) {
    const m = recTimerLayout(u, level, cam, recPxPerDp);
    if (!m) return;
    ctx.save();
    rr(m.x, m.y, m.w, m.h, m.h / 2);
    ctx.fillStyle = "rgba(4,6,14,0.88)"; ctx.fill();
    ctx.lineWidth = Math.max(1, m.h / 14); ctx.strokeStyle = "#ff5a6a"; ctx.stroke();
    ctx.beginPath(); ctx.arc(m.disk.cx, m.disk.cy, m.disk.r, 0, Math.PI * 2); ctx.fillStyle = "#ff3b4f"; ctx.fill();
    ctx.fillStyle = "#ffffff"; ctx.font = "bold " + m.font.toFixed(1) + "px monospace"; ctx.textAlign = "left"; ctx.textBaseline = "middle";
    ctx.fillText("REC " + m.label, m.textX, m.textY);
    ctx.restore();
  }
  function drawRobot(u, p) {
    if (u.transit) {
      drawRobotTransit(u, u.transit, p);
      return;
    }
    const w = u.robot,
      S_ = w.x * S,
      I = w.y * S,
      A = w.w * S,
      k = w.h * S,
      G = dirOf(u, w),                                                    // SENS PAR CORPS : celui du robot dessiné
      O = G < 0,
      R = CHASSIS[w.chassis] || CHASSIS.RUNNER,
      $ = !w.onGround && w.vy * G > 0,
      W = livePose(w.chassis, w, {
        now: p,
        gravityDir: G,
        speed: R.speed,
        squash: squash,
        pushing: isPushing(u, w),
        gliding: w.chassis === "ATTRACTOR" && $,
      }),
      P = Math.min(0.12, (Math.abs(w.vy) / 224) * 0.16),
      L = O ? I : I + k;
    (w.onGround &&
      ((ctx.fillStyle = "rgba(0,0,0,0.35)"),
      ctx.beginPath(),
      ctx.ellipse(S_ + A / 2, L + (O ? -1 : 1), A * 0.55, 2.6, 0, 0, Math.PI * 2),
      ctx.fill()),
      glow("blue", S_ + A / 2, I + k / 2, 56, 0.34),
      W.mode === "glide" && glow("blue", S_ + A / 2, L + (O ? -6 : 6), 16, 0.5 * (u.others ? jetK(u, w) : 1)),
      drawBot(ctx, S_ + A / 2, L, w.chassis, W, { flip: O, sx: (1 - P * 0.5 + squash * 0.1) * (1 + 0.12 * crushSquash(w)), sy: (1 + P - squash * 0.1) * (1 - 0.25 * crushSquash(w)), now: p, id: w.id, jetK: u.others ? jetK(u, w) : 1, tilt: u.others ? wobble(w, p) : 0 }));
  }
  function corePos(u, p, w, src) {
    const S = src || lastDeath || { x: p, y: w };
    return { x: S.x + (p - S.x) * u, y: S.y + (w - S.y) * u - 4 * u * (1 - u) * 140 };
  }
  const PRINT_TICKS = REPRINT_PRINT_TICKS,
    PRINT_BANDS = 3;
  /** Réimpression (u = état, ou une impression de station {spawn, reprintEndTick, tick, nextChassis, printer}) ; here : le noyau naît dans le portique. */
  function drawReprint(u, p, here = false) {
    const w = u.spawn.x * S + 12,
      S_ = u.spawn.y * S + 40,
      I = S_ - 20,
      A = u.reprintEndTick - u.tick,
      k = REPRINT_TICKS - A,
      O = Math.min(k / REPRINT_FLIGHT_TICKS, 1);
    for (let G = 6; G >= 0; G--) {
      const j = corePos(Math.max(0, O - G * 0.04), w, I, here ? { x: w, y: I } : null);
      glow("blue", j.x, j.y, 10 + (6 - G) * 1.5, 0.12 + (0.1 * (6 - G)) / 6);
    }
    const R = corePos(O, w, I, here ? { x: w, y: I } : null);
    if ((A > PRINT_TICKS && glow("blue", R.x, R.y, 26, 1), A > PRINT_TICKS)) return;
    const $ = CHASSIS[u.nextChassis] || CHASSIS.RUNNER,
      W = $.w * S,
      P = $.h * S,
      L = (PRINT_TICKS - A) / PRINT_TICKS,
      D = Math.min(P, Math.ceil((P * L) / PRINT_BANDS) * PRINT_BANDS),
      x = S_ - D,
      B = () =>
        drawBot(
          ctx,
          w,
          S_,
          u.nextChassis,
          livePose(u.nextChassis, { x: 0, vx: 0, vy: 0, onGround: !0, facing: 1 }, { now: p, gravityDir: 1, speed: $.speed, squash: 0 }),
          { now: p, id: 1 },
        ),
      X = ((curLevel.printers || [])[u.printer] || {}).gravity === -1;
    if (
      (X && (ctx.save(), ctx.translate(0, 2 * I), ctx.scale(1, -1)),
      (ctx.globalAlpha = 0.16),
      B(),
      (ctx.globalAlpha = 1),
      ctx.save(),
      ctx.beginPath(),
      ctx.rect(w - 40, x, 80, D + 6),
      ctx.clip(),
      B(),
      ctx.restore(),
      D > 0)
    ) {
      ctx.globalCompositeOperation = "lighter";
      const G = Math.min(D, 12),
        j = ctx.createLinearGradient(0, x, 0, x + G);
      (j.addColorStop(0, "rgba(120,230,255,0.55)"),
        j.addColorStop(1, "rgba(0,160,255,0)"),
        (ctx.fillStyle = j),
        ctx.fillRect(w - W / 2 - 4, x, W + 8, G),
        (ctx.globalCompositeOperation = "source-over"),
        (ctx.strokeStyle = "rgba(0,207,255,0.22)"),
        (ctx.lineWidth = 1),
        ctx.beginPath());
      for (let J = x + PRINT_BANDS; J < S_; J += PRINT_BANDS * 3) (ctx.moveTo(w - W / 2, J), ctx.lineTo(w + W / 2, J));
      ctx.stroke();
    }
    ((ctx.strokeStyle = COLORS.robot),
      (ctx.lineWidth = 2),
      ctx.beginPath(),
      ctx.moveTo(w - 25, S_),
      ctx.lineTo(w - 25, x),
      ctx.moveTo(w + 25, S_),
      ctx.lineTo(w + 25, x),
      ctx.stroke(),
      (ctx.lineWidth = 3),
      ctx.beginPath(),
      ctx.moveTo(w - 25, x),
      ctx.lineTo(w + 25, x),
      ctx.stroke(),
      glow("blue", w, x, 22, 0.75),
      (ctx.globalCompositeOperation = "lighter"),
      (ctx.fillStyle = "#e8fbff"));
    for (const G of [-1, 1]) {
      const j = Math.sin(p / 35 + G * 2);
      ctx.fillRect(w + G * 25 - 1.5 + j * 2, x - 3 + j, 3, 3);
    }
    ((ctx.globalCompositeOperation = "source-over"), X && ctx.restore());
  }
  /**
   * STATIONS : chaque impression en cours a son animation dans son portique (noyau puis corps construit par bandes, avec SON corps),
   * même quand un robot vit ailleurs. Le noyau naît dans le portique, sauf pour celle qu'attend la phase REPRINTING (plus aucun
   * robot vivant) : il vole alors depuis le lieu de la dernière mort, comme hors des stations.
   */
  function drawStationPrints(state, level, now) {
    state.stations.forEach((st, i) => {
      if (!st.print) return;
      const sp = level.stations[i].spawn;
      const awaited = state.phase === "REPRINTING" && !state.robot && state.reprintEndTick === st.print.endTick && state.spawn.x === sp.x && state.spawn.y === sp.y;
      drawReprint({ spawn: sp, reprintEndTick: Math.max(st.print.endTick, state.tick), tick: state.tick, nextChassis: st.print.chassis, printer: i }, now, !awaited);
    });
  }
  function drawDebugPaths(u, p) {
    const w = Math.ceil(u.width / NAV_CELL);
    (u.cleaners || []).forEach((S_, I) => {
      const A = p.cleaners[I];
      if (!(!A.path || A.path.length === 0)) {
        ((ctx.strokeStyle = S_.behavior === "WARDEN" ? COLORS.warden : COLORS.janitor),
          (ctx.globalAlpha = 0.8),
          (ctx.lineWidth = 2),
          ctx.setLineDash([5, 5]),
          ctx.beginPath(),
          ctx.moveTo((A.x + S_.w / 2) * S, (A.y + S_.h / 2) * S));
        for (const k of A.path) ctx.lineTo(((k % w) * NAV_CELL + NAV_CELL / 2) * S, (Math.floor(k / w) * NAV_CELL + NAV_CELL / 2) * S);
        (ctx.stroke(), ctx.setLineDash([]), (ctx.globalAlpha = 1));
      }
    });
  }
  // (ancienne mini-carte flottante supprimée : voir drawBandMap, dans le bandeau)
  // (ancienne mini-carte flottante supprimée : voir drawBandMap, dans le bandeau)
  // (ancienne mini-carte flottante supprimée : voir drawBandMap, dans le bandeau)
  function drawParticles() {
    ctx.globalCompositeOperation = "lighter";
    for (const u of particles) ((ctx.globalAlpha = Math.max(0, u.life / u.max)), (ctx.fillStyle = u.color), ctx.fillRect(u.x, u.y, u.size, u.size));
    ((ctx.globalAlpha = 1), (ctx.globalCompositeOperation = "source-over"));
  }
  function hudPanel(u, p, w, S) {
    ((ctx.fillStyle = "rgba(4,8,16,0.62)"),
      rr(u, p, w, S, 8),
      ctx.fill(),
      (ctx.strokeStyle = "rgba(0,207,255,0.35)"),
      (ctx.lineWidth = 1.5),
      rr(u + 0.75, p + 0.75, w - 1.5, S - 1.5, 8),
      ctx.stroke());
  }
  // (retiré : voir platform/topbar.js)
  /** Position, dans la mini-carte du bandeau, du marqueur d'une imprimante. */
  /** Zone réellement dessinée d'une icône de robot (ses marges transparentes sont ignorées) : les boutons peuvent alors l'afficher le plus GRAND possible. */
  const iconBox = new Map();
  function iconBounds(chassis, dead) {
    const key = chassis + (dead ? ":d" : ":l");
    let b = iconBox.get(key);
    if (b) return b;
    const sp = icon(chassis, dead, dead ? 1 : 0);
    b = { x: 0, y: 0, w: sp.width, h: sp.height };
    try {
      const d = sp.getContext("2d").getImageData(0, 0, sp.width, sp.height).data;
      let x0 = sp.width, y0 = sp.height, x1 = -1, y1 = -1;
      for (let y = 0; y < sp.height; y++) for (let x = 0; x < sp.width; x++) if (d[(y * sp.width + x) * 4 + 3] > 24) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      if (x1 >= x0 && y1 >= y0) b = { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
    } catch (_) { /* pas de lecture de pixels (tests) : l'icône entière */ }
    iconBox.set(key, b);
    return b;
  }
  function drawIconFitted(g, chassis, dead, x, y, w, h) {
    const sp = icon(chassis, dead, dead ? 1 : 0), b = iconBounds(chassis, dead), k = Math.min(w / b.w, h / b.h);
    g.drawImage(sp, b.x, b.y, b.w, b.h, x + (w - b.w * k) / 2, y + (h - b.h * k) / 2, b.w * k, b.h * k);
  }
  function mapPrinterPos(level, printer, m) {
    return { x: m.x + (printer.spawn.x * S + 12) * m.kx, y: m.y + (printer.spawn.y * S + 40) * m.ky };
  }
  /**
   * Le BANDEAU du haut : compteurs, choix du robot, mini-carte, bouton des niveaux. Il a sa propre bande,
   * le niveau est dessiné EN DESSOUS : l'interface ne cache jamais une zone jouable.
   */
  // (retiré : voir platform/topbar.js)
  /** Mini-carte du bandeau : où sont le robot, les imprimantes (on les touche pour choisir où réimprimer), les pièges. */
  function drawMiniMapIn(state, level, m) {
    const kx = m.kx, ky = m.ky, b = m.box || m;                   // b : la zone montrée (mini-carte : vue fixe ou monde, rapport conservé)
    ctx.fillStyle = "rgba(4,8,16,0.66)"; rr(b.x, b.y, b.w, b.h, 8); ctx.fill();
    ctx.save(); rr(b.x, b.y, b.w, b.h, 8); ctx.clip();
    const X = (v) => m.x + v * S * kx, Y = (v) => m.y + v * S * ky;
    ctx.fillStyle = "#2c3a50";
    level.terrain.forEach((t, i) => { if (t.hidden && !reveal.has("r" + i)) return; ctx.fillRect(X(t.x), Y(t.y), Math.max(1, t.w * S * kx), Math.max(1, t.h * S * ky)); });
    (level.traps || []).forEach((t, i) => {
      if (t.hidden && !reveal.has("t" + i)) return;
      const ts = state.traps[i], r = t.rect;
      if (t.type === "DOOR") { ctx.fillStyle = ts.state !== "OPEN" ? COLORS.danger : "#5a3a28"; ctx.fillRect(X(r.x), Y(r.y), Math.max(1.5, r.w * S * kx), r.h * S * ky); }
      else if (t.type === "LASER" && ts.mode === "DEADLY") { ctx.fillStyle = COLORS.warden; ctx.fillRect(X(r.x), Y(r.y), Math.max(1, r.w * S * kx), r.h * S * ky); }
      else if (t.type === "SPIKES") { ctx.fillStyle = COLORS.danger; ctx.fillRect(X(r.x), Y(r.y), r.w * S * kx, Math.max(1.5, r.h * S * ky)); }
    });
    ctx.fillStyle = COLORS.danger; ctx.fillRect(X(level.exit.x) - 1, Y(level.exit.y), 3, Math.max(3, level.exit.h * S * ky));
    (level.plates || []).forEach((p, i) => { if (p.hidden && !reveal.has("p" + i)) return; ctx.fillStyle = state.plates[i].pressed ? COLORS.robot : COLORS.danger; ctx.fillRect(X(p.rect.x) - 1, Y(p.rect.y) - 2, 3, 3); });
    for (const c of state.carcasses) { ctx.fillStyle = "#8a93a0"; ctx.fillRect(X(c.x), Y(c.y), 2, 2); }
    (level.cleaners || []).forEach((c, i) => { const cs = state.cleaners[i]; ctx.fillStyle = c.behavior === "WARDEN" ? COLORS.warden : COLORS.janitor; ctx.beginPath(); ctx.arc(X(cs.x + c.w / 2), Y(cs.y + c.h / 2), 2, 0, Math.PI * 2); ctx.fill(); });
    // ROBOTS MULTIPLES : chaque robot en veille = un ANNEAU creux ; le robot contrôlé = un disque PLEIN entouré d'un anneau blanc
    // (deux formes différentes, pas seulement deux couleurs). Dessiné en dernier : le contrôlé passe devant.
    if (state.others) for (const o of state.others) { ctx.strokeStyle = COLORS.robot; ctx.lineWidth = 1.3; ctx.beginPath(); ctx.arc(X(o.x + o.w / 2), Y(o.y + o.h / 2), 2.4, 0, Math.PI * 2); ctx.stroke(); }
    if (state.robot) {
      const rx = X(state.robot.x + state.robot.w / 2), ry = Y(state.robot.y + state.robot.h / 2);
      ctx.fillStyle = COLORS.robot; ctx.beginPath(); ctx.arc(rx, ry, 2.6, 0, Math.PI * 2); ctx.fill();
      if (state.others) { ctx.strokeStyle = MARK_COLOR; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(rx, ry, 4.6, 0, Math.PI * 2); ctx.stroke(); }
    }
    const v = viewSize(cam.zoom, cam.viewH);                                                            // le cadre de ce que le joueur voit
    ctx.strokeStyle = "rgba(255,255,255,0.8)"; ctx.lineWidth = 1.1;
    ctx.strokeRect(m.x + cam.x * kx, m.y + cam.y * ky, Math.min(v.w, level.width * S) * kx, Math.min(v.h, SCREEN_H) * ky);
    ctx.restore();
    ctx.strokeStyle = "rgba(0,207,255,0.35)"; ctx.lineWidth = 1.5; rr(b.x + 0.75, b.y + 0.75, b.w - 1.5, b.h - 1.5, 8); ctx.stroke();
    if (level.stations) level.stations.forEach((_, i) => {                                                 // STATIONS : un carré par station, son état par la FORME
      const pt = mapPrinterPos(level, level.printers[i], m), v = stationView(state, level, i), q = 7, x = pt.x - q / 2, y = pt.y - q / 2;
      const off = !v.alive && !v.printing && (v.locked || v.empty);
      ctx.strokeStyle = off ? "#6b7785" : COLORS.robot; ctx.fillStyle = COLORS.robot; ctx.lineWidth = 1.4;
      if (v.alive) ctx.fillRect(x, y, q, q); else ctx.strokeRect(x, y, q, q);
      if (!v.alive && v.printing) ctx.fillRect(x, y + q / 2, q, q / 2);
      else if (!v.alive && v.locked) { ctx.beginPath(); ctx.moveTo(x + 1.5, y + q / 2); ctx.lineTo(x + q - 1.5, y + q / 2); ctx.stroke(); }
      else if (!v.alive && v.empty) { ctx.beginPath(); ctx.moveTo(x, y + q); ctx.lineTo(x + q, y); ctx.stroke(); }
      // plus de numéro (retour de test du 14/12/2026) : le carré seul, à la place de la station
    });
    else if ((level.printers || []).length > 1) (level.printers || []).forEach((pr, i) => {                    // imprimantes : un marqueur numéroté qu'on peut toucher
      const pt = mapPrinterPos(level, pr, m);
      if (!printerUnlocked(state, i)) { ctx.strokeStyle = "#4a5662"; ctx.lineWidth = 1.2; ctx.strokeRect(pt.x - 3, pt.y - 3, 6, 6); return; }
      ctx.fillStyle = COLORS.robot; ctx.fillRect(pt.x - 3, pt.y - 3, 6, 6);
      if (i === state.printer) { ctx.strokeStyle = COLORS.robot; ctx.lineWidth = 1.4; ctx.strokeRect(pt.x - 6, pt.y - 6, 12, 12); }
      ctx.fillStyle = "#cfefff"; ctx.font = "bold 10px monospace"; ctx.textAlign = "center"; ctx.fillText(String(i + 1), pt.x, pt.y - 8); ctx.textAlign = "left";
    });
  }
  /** Bouton qui ouvre le menu des niveaux (dans le bandeau). */
  // (retiré : voir platform/topbar.js)
  /** Message passager (sous le bandeau, au centre du jeu). */
  function drawToast() {
    if (!(toastT > 0 && toastText)) return;
    const w = 28 + toastText.length * 8.6, y = 12;
    ctx.globalAlpha = Math.min(1, toastT / 0.35);
    ctx.fillStyle = "rgba(4,8,16,0.82)"; rr(640 - w / 2, y, w, 34, 8); ctx.fill();
    ctx.strokeStyle = "rgba(0,207,255,0.5)"; ctx.lineWidth = 1.5; rr(640 - w / 2, y, w, 34, 8); ctx.stroke();
    ctx.fillStyle = "#e8fbff"; ctx.font = "15px monospace"; ctx.textAlign = "center"; ctx.fillText(toastText, 640, y + 22); ctx.textAlign = "left"; ctx.globalAlpha = 1;
  }
  /** ATTENTE (niveaux à stations) : plus aucun robot, le monde est figé ; on demande de choisir une station. */
  function drawWaiting(state, level, now) {
    const msg = "CHOISIS UNE STATION", sub = "monde en pause · toucher une station (clavier : F G H J, puis K L pour le corps)";
    const w = 560, y = 58, a = 0.85 + 0.15 * Math.sin(now / 300);
    ctx.fillStyle = "rgba(4,8,16,0.86)"; rr(640 - w / 2, y, w, 58, 10); ctx.fill();
    ctx.globalAlpha = a; ctx.strokeStyle = "#00CFFF"; ctx.lineWidth = 2; rr(640 - w / 2, y, w, 58, 10); ctx.stroke(); ctx.globalAlpha = 1;
    ctx.textAlign = "center"; ctx.fillStyle = "#e8fbff"; ctx.font = "bold 22px monospace"; ctx.fillText(msg, 640, y + 27);
    ctx.fillStyle = "#9fdcff"; ctx.font = "12px monospace"; ctx.fillText(sub, 640, y + 47); ctx.textAlign = "left";
    void anyPrintable;
  }
  /** Étiquette « VUE LIBRE » (en bas du jeu, quand le joueur a déplacé la caméra). */
  function drawFreeTag() {
    if (!cam.free) return;
    const y = SCREEN_H - 56;
    ctx.fillStyle = "rgba(4,8,16,0.7)"; rr(480, y, 320, 34, 8); ctx.fill();
    ctx.fillStyle = "#9fdcff"; ctx.font = "14px monospace"; ctx.textAlign = "center"; ctx.fillText("VUE LIBRE · double-toucher : revenir au robot", 640, y + 22); ctx.textAlign = "left";
  }
  /** Les deux petits boutons du bandeau : loupe (zoom) et cible (recentrer sur le robot). */
  // (retiré : voir platform/topbar.js)
  // (retiré : voir platform/topbar.js)
  function uiButton(u, p, w = "plain", S = !1) {
    const I = w === "primary" ? COLORS.robot : w === "warn" ? COLORS.danger : "#7f93a0";
    ((ctx.fillStyle = S ? "rgba(0,60,80,0.95)" : "rgba(4,12,20,0.9)"),
      rr(u.x, u.y, u.w, u.h, 10),
      ctx.fill(),
      (ctx.strokeStyle = I),
      (ctx.lineWidth = S || w === "primary" ? 2.5 : 1.8),
      rr(u.x, u.y, u.w, u.h, 10),
      ctx.stroke(),
      (ctx.fillStyle = S || w === "primary" ? "#e8fbff" : "#b8c6d2"),
      (ctx.font = "bold 18px monospace"),
      (ctx.textAlign = "center"),
      ctx.fillText(p, u.x + u.w / 2, u.y + u.h / 2 + 6),
      (ctx.textAlign = "left"));
  }
  const iconBurger = (u, p, w) => {
      ((ctx.strokeStyle = w), (ctx.lineWidth = 2.5), (ctx.lineCap = "round"), ctx.beginPath());
      for (const S of [-6, 0, 6]) (ctx.moveTo(u - 9, p + S), ctx.lineTo(u + 9, p + S));
      (ctx.stroke(), (ctx.lineCap = "butt"));
    },
    iconCheck = (u, p, w) => {
      ((ctx.strokeStyle = w),
        (ctx.lineWidth = 3.5),
        (ctx.lineCap = "round"),
        (ctx.lineJoin = "round"),
        ctx.beginPath(),
        ctx.moveTo(u - 8, p),
        ctx.lineTo(u - 2, p + 7),
        ctx.lineTo(u + 9, p - 8),
        ctx.stroke(),
        (ctx.lineCap = "butt"),
        (ctx.lineJoin = "miter"));
    };
  // (ancienne mini-carte flottante supprimée : voir drawBandMap, dans le bandeau)
  function drawWin(u) {
    const p = winLayout(winInfo.hasNext);
    ((ctx.fillStyle = "rgba(2,4,10,0.62)"),
      ctx.fillRect(-1280, -720, 3840, 2160),
      hudPanel(p.panel.x, p.panel.y, p.panel.w, p.panel.h),
      (ctx.textAlign = "center"),
      (ctx.fillStyle = COLORS.danger),
      (ctx.font = "bold 44px monospace"),
      ctx.fillText("NIVEAU TERMINÉ", 640, p.panel.y + 70),
      (ctx.fillStyle = COLORS.text),
      (ctx.font = "22px monospace"));
    const w = (u.tick / 60).toFixed(1);
    (ctx.fillText(u.deaths + (u.deaths > 1 ? " morts" : " mort") + "   ·   " + w + " s", 640, p.panel.y + 118),
      winInfo.record
        ? ((ctx.fillStyle = "#7aff6a"), (ctx.font = "bold 18px monospace"), ctx.fillText("NOUVEAU RECORD", 640, p.panel.y + 150))
        : winInfo.best &&
          ((ctx.fillStyle = "#7f93a0"),
          (ctx.font = "16px monospace"),
          ctx.fillText(
            "record : " + winInfo.best.deaths + (winInfo.best.deaths > 1 ? " morts" : " mort") + " · " + (winInfo.best.ticks / 60).toFixed(1) + " s",
            640,
            p.panel.y + 150,
          )),
      (ctx.textAlign = "left"),
      p.buttons.next && uiButton(p.buttons.next, "NIVEAU SUIVANT", "primary"),
      uiButton(p.buttons.replay, "REJOUER", "plain"),
      uiButton(p.buttons.menu, "NIVEAUX", "plain"));
  }
  function drawMenu() {
    if (!menuModel) return;
    const u = menuModel,
      p = menuLayout(u.items.length, u.page);
    ((ctx.fillStyle = "rgba(2,4,10,0.92)"),
      ctx.fillRect(-1280, -720, 3840, 2160),
      (ctx.textAlign = "center"),
      glow("blue", 640, 50, 120, 0.25),
      (ctx.fillStyle = COLORS.robot),
      (ctx.font = "bold 36px monospace"),
      ctx.fillText("K-LONE", 640, 66),
      (ctx.fillStyle = "#7f93a0"),
      (ctx.font = "15px monospace"),
      ctx.fillText("Choisissez un niveau  ·  touches 1 à 9, flèches + Entrée, Échap pour reprendre", 640, 96),
      (ctx.textAlign = "left"));
    for (const w of p.cards) {
      const S = u.items[w.index],
        I = u.hot === w.index;
      ((ctx.fillStyle = I ? "rgba(0,60,80,0.95)" : S.current ? "rgba(0,34,48,0.95)" : "rgba(6,12,22,0.92)"),
        rr(w.x, w.y, w.w, w.h, 12),
        ctx.fill(),
        (ctx.strokeStyle = S.current || I ? COLORS.robot : S.done ? "#3f8f5a" : "#34455a"),
        (ctx.lineWidth = S.current || I ? 3 : 1.8),
        rr(w.x, w.y, w.w, w.h, 12),
        ctx.stroke(),
        (ctx.fillStyle = S.current || I ? COLORS.robot : "#9fb3c0"),
        (ctx.font = "bold 44px monospace"),
        ctx.fillText(String(w.index + 1), w.x + 16, w.y + 52),
        (ctx.fillStyle = "#e8fbff"),
        (ctx.font = "bold 16px monospace"),
        ctx.fillText(S.name, w.x + 16, w.y + 80));
      for (let k = 0; k < 5; k++)
        ((ctx.fillStyle = k < S.difficulty ? COLORS.danger : "#26303c"), ctx.fillRect(w.x + 16 + k * 15, w.y + 94, 11, 11));
      const A = S.roster || [];
      if ((A.forEach((k, O) => ctx.drawImage(icon(k, !1, 0), w.x + w.w - 14 - (A.length - O) * 40, w.y + w.h - 46, 38, 38)), S.custom)) {
        ((ctx.font = "bold 11px monospace"),
          (ctx.fillStyle = S.validated ? "#7aff6a" : "#FF9A3C"),
          ctx.fillText(S.validated ? "PERSO · VALIDÉ" : "PERSO · À TESTER", w.x + 16, w.y + 121));
        const k = w.edit;
        ((ctx.fillStyle = "rgba(0,50,66,0.95)"),
          rr(k.x, k.y, k.w, k.h, 8),
          ctx.fill(),
          (ctx.strokeStyle = COLORS.robot),
          (ctx.lineWidth = 2),
          rr(k.x, k.y, k.w, k.h, 8),
          ctx.stroke());
        const O = { x: k.x + 18, y: k.y + 34 },
          R = { x: k.x + 46, y: k.y + 10 },
          $ = Math.hypot(R.x - O.x, R.y - O.y),
          W = (R.x - O.x) / $,
          P = (R.y - O.y) / $,
          L = -P * 4.5,
          D = W * 4.5,
          x = { x: O.x + W * 9, y: O.y + P * 9 };
        ((ctx.fillStyle = "#e8fbff"),
          ctx.beginPath(),
          ctx.moveTo(x.x + L, x.y + D),
          ctx.lineTo(R.x + L, R.y + D),
          ctx.lineTo(R.x - L, R.y - D),
          ctx.lineTo(x.x - L, x.y - D),
          ctx.closePath(),
          ctx.fill(),
          (ctx.fillStyle = "#FFB020"),
          ctx.beginPath(),
          ctx.moveTo(O.x, O.y),
          ctx.lineTo(x.x + L, x.y + D),
          ctx.lineTo(x.x - L, x.y - D),
          ctx.closePath(),
          ctx.fill());
      }
      S.done
        ? (iconCheck(w.x + w.w - 30, w.y + 28, "#7aff6a"),
          (ctx.fillStyle = "#6fae82"),
          (ctx.font = "12px monospace"),
          (ctx.textAlign = "right"),
          ctx.fillText(S.deaths + (S.deaths > 1 ? " morts" : " mort"), w.x + w.w - 52, w.y + 32),
          (ctx.textAlign = "left"))
        : S.current &&
          ((ctx.fillStyle = COLORS.robot),
          (ctx.font = "bold 12px monospace"),
          (ctx.textAlign = "right"),
          ctx.fillText("EN COURS", w.x + w.w - 14, w.y + 32),
          (ctx.textAlign = "left"));
    }
    (u.message &&
      ((ctx.fillStyle = "#e8fbff"),
      (ctx.font = "15px monospace"),
      (ctx.textAlign = "center"),
      ctx.fillText(u.message, 640, 704),
      (ctx.textAlign = "left")),
      uiButton(p.buttons.resume, "REPRENDRE", "primary", u.hot === "resume"),
      uiButton(p.buttons.restart, "RECOMMENCER", "warn", u.hot === "restart"),
      uiButton(p.buttons.newLevel, "NOUVEAU NIVEAU", "plain", u.hot === "new"),
      uiButton(p.buttons.importLevel, "IMPORTER", "plain", u.hot === "import"),
      p.buttons.prev &&
        (uiButton(p.buttons.prev, "<", "plain"),
        uiButton(p.buttons.next, ">", "plain"),
        (ctx.fillStyle = "#7f93a0"),
        (ctx.font = "14px monospace"),
        (ctx.textAlign = "center"),
        ctx.fillText(
          "PAGE " + (p.page + 1) + "/" + p.pages,
          (p.buttons.prev.x + p.buttons.next.x + p.buttons.next.w) / 2,
          p.buttons.prev.y - 8,
        ),
        (ctx.textAlign = "left")));
  }
  function draw(state, level, now) {
    const dt = lastNow ? Math.max(0, Math.min((now - lastNow) / 1000, 0.1)) : 0;
    lastNow = now; frameDt = dt; curLevel = level;
    if (!showHidden && state) updateReveal(level, state);
    updateFx(dt);
    const key = level.seed + ":" + level.width;
    if (bgKey !== key) { bgCanvas = buildBackground(createCanvas, level); bgKey = key; }
    if (layerLevel !== level) { layerSet = { bg: bgCanvas, terrain: buildTerrain(createCanvas, level) }; layerLevel = level; }
    layerSet.bg = bgCanvas;
    const layers = layerSet;
    // Le bandeau prend le HAUT de l'écran : le jeu se joue dans la fenêtre du dessous, et la caméra ne voit que celle-ci.
    const top = 0;
    cam.viewH = SCREEN_H - top;
    if (cam.minZoom > cam.viewH / SCREEN_H && cam.minZoom <= 1) cam.minZoom = overviewZoom(cam);              // la vue d'ensemble doit pouvoir montrer TOUT le niveau
    if (!cam.locked && (level.view || null) !== camViewSrc) { camViewSrc = level.view || null; setCameraView(cam, camViewSrc, viewStepPref); }   // vue fixe : au changement de niveau, en jeu seulement
    let target;
    if (state.robot) {
      leaveEmptyView(cam);
      const r = state.robot;
      target = { x: (r.x + r.w / 2) * S, y: (r.y + r.h / 2) * S, facing: r.facing, moving: r.vx !== 0 };
      lastTarget = target;
    } else if (state.phase === "REPRINTING") { leaveEmptyView(cam); target = { x: state.spawn.x * S + 12, y: state.spawn.y * S + 20, facing: 1, moving: false }; }
    else if (!lastTarget && level.stations) { enterEmptyView(cam); target = emptyTarget(cam, level.stations.map((s) => ({ x: s.spawn.x * S + 12, y: s.spawn.y * S + 20 }))); }   // DÉPART SANS ROBOT : vue d'ensemble sur les stations (camera.js)
    else target = { ...(lastTarget || { x: SCREEN_W / 2, y: cam.viewH / 2, facing: 1, moving: false }), idle: true };   // aucun robot à suivre (attente) : la vue libre ne revient pas d'elle-même
    lastWorld = { w: Math.max(level.width * S, SCREEN_W), h: SCREEN_H };
    updateCamera(cam, target, dt, lastWorld);
    ctx.clearRect(0, 0, 1280, SCREEN_H);
    ctx.save();
    if (shake > 0) ctx.translate((rnd() - 0.5) * 2 * shake, (rnd() - 0.5) * 2 * shake);
    ctx.scale(cam.zoom, cam.zoom);
    ctx.translate(-cam.x, -cam.y);
    ctx.fillStyle = "#04060e"; ctx.fillRect(-60, -60, 1400, 840);
    ctx.drawImage(layers.bg, cam.x * (1 - PARALLAX), cam.y * (1 - PARALLAX), 1280, 720);
    drawMotes(now);
    ctx.drawImage(layers.terrain, 0, 0, 1280, 720);
    drawPurgeZones(level, now);
    drawSpawnPads(level, state, now);
    drawWires(level, state);
    drawPlates(level, state, now);
    drawHiddenTerrain(level, now);
    drawTraps(level, state, now);
    drawExit(level, now);
    // GRAVITÉ INVERSÉE (niveaux à plusieurs robots) : ces calques se dessinent dans le monde retourné (flip.js)
    inGravityFrame(ctx, state, level, (s) => drawCarcasses(s, now));
    drawCleaners(level, state, now);
    if (debugPaths) drawDebugPaths(level, state);
    if (level.tether && level.stations) inGravityFrame(ctx, state, level, (s, l) => drawTethers(s, l));
    if (state.others) inGravityFrame(ctx, state, level, (s) => { drawLoopEnds(s); drawIdleRobots(s, now); });
    if (state.robot) drawRobot(state, now); else if (state.phase === "REPRINTING" && !level.stations) drawReprint(state, now);
    if (level.stations) drawStationPrints(state, level, now);
    if (level.tether) inGravityFrame(ctx, state, level, (s, l) => drawHooks(s, l));
    if (state.others) inGravityFrame(ctx, state, level, (s, l, flipped) => { drawSquadMarkers(s, l, now, flipped); drawWeights(s, now); });
    drawGateFronts();
    drawParticles();
    if (overlays.world) overlays.world(ctx, { x: cam.x, y: cam.y, zoom: cam.zoom });
    ctx.restore();
    ctx.drawImage(vignette, 0, 0, 1280, SCREEN_H);
    if (level.loops && state.rec) drawRecTimer(state, level);
    if (flash > 0) { ctx.globalAlpha = flash * 0.5; ctx.fillStyle = "#cfefff"; ctx.fillRect(0, top, 1280, SCREEN_H - top); ctx.globalAlpha = 1; }
    if (alertFlash > 0) { ctx.globalAlpha = alertFlash * 0.35; ctx.fillStyle = COLORS.warden; ctx.fillRect(0, top, 1280, SCREEN_H - top); ctx.globalAlpha = 1; }
    if (hudVisible) {
      if (state.phase === "WAITING") drawWaiting(state, level, now);
      drawToast();
      drawFreeTag();
      if (state.phase === "WON" && gameScreens) drawWin(state);
    }
    if (gameScreens) drawMenu();
    if (overlays.screen) overlays.screen(ctx);
  }
  return {
    draw: draw,
    consume: consume,
    reset() {
      ((particles = []),
        (lastDeath = null),
        (shake = 0),
        (flash = 0),
        (alertFlash = 0),
        (squash = 0),
        (rosterPulse = 0),
        (padPulse = 0),
        (toastT = 0),
        (cam.snap = !0),
        (lastTarget = null),
        doorAnim.clear(),
        detFlash.clear(),
        flashed.clear(),
        (gateFronts.length = 0),
        unlockFx.clear(),
        reveal.reset());
    },
    setShowHidden(u) {
      showHidden = !!u;
    },
    revealed: () => reveal.list(),
    setViewStep(u) { viewStepPref = u | 0; if (cam.view) setCameraView(cam, cam.view, viewStepPref); }, getViewStep() { return viewStep(cam); }, cycleZoom() { return nextZoom(cam); },
    hitPrinter(level, state, x, y) {
      const ps = level.printers || [];
      if (ps.length < 2 && !level.stations) return -1;
      const wx = cam.x + x / cam.zoom, wy = cam.y + y / cam.zoom;           // les imprimantes elles-mêmes, dans le niveau
      let best = -1, bd = Infinity;
      ps.forEach((pr, i) => {
        if (!level.stations && !printerUnlocked(state, i)) return;          // STATIONS : toutes touchables (l'application explique un refus)
        const px = pr.spawn.x * S + 12, py = pr.spawn.y * S + 40, slack = 12 / cam.zoom;
        const hat = level.stations ? stationGeometry(level, i, stationView(state, level, i), { hatH }).hat : null;   // STATIONS : le chapeau se touche aussi
        // station au plafond (19/12/2026) : socle en haut (sous le plafond), chapeau en bas
        const flip = !!hat && stationFlipped(level, i), reach = Math.max(34 + 22 / cam.zoom, hat ? hat.w / 2 : 0);
        const top = hat ? (flip ? py - 40 - 16 : hat.y) : py - 90, bottom = flip ? hat.y + hat.h : py + 16;
        if (Math.abs(wx - px) <= reach && wy >= top - slack && wy <= bottom + slack) { const d = Math.abs(wx - px); if (d < bd) { best = i; bd = d; } }
      });
      return best;
    },
    /** STATIONS : la station i à l'écran (coordonnées logiques) : centre horizontal, haut (panneau) et bas (socle). Pour placer la bulle de choix. */
    stationAnchor(level, i, state) {
      const pr = (level.printers || [])[i];
      if (!pr) return null;
      const px = pr.spawn.x * S + 12, py = pr.spawn.y * S + 40;
      const hat = level.stations && state ? stationGeometry(level, i, stationView(state, level, i), { hatH }).hat : null;
      const flip = !!hat && stationFlipped(level, i);                     // station au plafond : chapeau EN BAS, socle en haut
      const top = hat ? (flip ? py - 40 - 16 : hat.y) : py - 90, bottom = flip ? hat.y + hat.h : py + 16;   // haut du chapeau (ou du socle), bas de la porte (ou du chapeau)
      return { x: (px - cam.x) * cam.zoom, top: (top - cam.y) * cam.zoom, bottom: (bottom - cam.y) * cam.zoom };
    },
    /** Mouvement réduit (prefers-reduced-motion, lu par la plateforme) : le chapeau des stations ne défile pas. */
    setReducedMotion(on) { reducedMotion = !!on; },
    /** BOUCLES : px logiques par dp (1280 / largeur du plateau en dp), pour la taille fixe du minuteur d'enregistrement. */
    setPxPerDp(v) { if (v > 0) recPxPerDp = v; },
    setMenu(u) {
      menuModel = u;
    },
    setWinInfo(u) {
      winInfo = { hasNext: !!u.hasNext, record: !!u.record, best: u.best || null };
    },
    hitMenu(u, p) {
      return menuModel ? hitMenuAt(menuModel.items.length, menuModel.page, u, p, (w) => !!(menuModel.items[w] && menuModel.items[w].custom)) : null;
    },
    /** Hauteur LOGIQUE de l'écran (largeur fixe 1280). L'éditeur reste en 720 ; le jeu s'adapte à la forme de l'écran. */
    /** Le choix du corps est-il dessiné dans le bandeau ? (non : de grands boutons à gauche de l'écran s'en chargent) */
    /** Dessine l'icône d'un corps (sans fond) dans un autre canvas, à la taille `px` : pour les boutons du DOM. */
    paintIcon(g, chassis, px, dead = false) { g.clearRect(0, 0, px, px); drawIconFitted(g, chassis, dead, 0, 0, px, px); },
    /** Dessine l'icône d'un robot (vivant ou K.O.) dans le rectangle donné, au plus grand, proportions respectées. */
    drawIconFit(g, chassis, dead, x, y, w, h) { drawIconFitted(g, chassis, dead, x, y, w, h); },
    /** Dessine la mini-carte de la barre du haut dans un autre canvas (rectangle `w` x `h` px CSS). */
    drawMiniMap(g, w, h, state, level) {
      const prev = ctx;
      ctx = g;
      // UNE seule échelle (rapport du niveau conservé) : minimap.js, la même géométrie que le toucher (minimapToWorld)
      try { const f = miniFrame(level, w, h); drawMiniMapIn(state, level, { x: f.ox, y: f.oy, w: level.width * S * f.k, h: SCREEN_H * f.k, kx: f.k, ky: f.k, box: f.box }); } finally { ctx = prev; }
    },
    /** Point du monde (px) sous le point (x, y) de la mini-carte (px CSS dans le rectangle w x h) : même géométrie que le dessin. */
    minimapToWorld(level, x, y, w, h) { return mapToWorld(miniFrame(level, w, h), x, y); },
    /** Loupe ou cible du bandeau sous le doigt ? "zoom" | "recenter" | null */
    hitWin(u, p, w) {
      return gameScreens && u.phase === "WON" ? hitWinAt(winInfo.hasNext, p, w) : null;
    },
    toast(u, p = 1.8) {
      ((toastText = u), (toastT = p));
    },
    getZoom() {
      return cam.targetZoom;
    },
    setHudVisible(u) {
      hudVisible = !!u;
    },
    setOverlays(u) {
      ((overlays.world = (u && u.world) || null), (overlays.screen = (u && u.screen) || null));
    },
    view: {
      lock(on) { if (on) { cam.locked = true; setCameraView(cam, null); camViewSrc = undefined; cam.free = true; cam.gesture = true; cam.idleT = 0; cam.snap = false; } else { cam.locked = false; cam.gesture = false; cam.free = false; cam.minZoom = overviewZoom(cam); cam.maxZoom = 4; cam.pad = { l: 0, t: 0, r: 0, b: 0 }; cam.snap = true; }
      },
      setLimits(o) {
        if (o.minZoom) cam.minZoom = o.minZoom;
        if (o.maxZoom) cam.maxZoom = o.maxZoom;
        if (o.pad) cam.pad = { l: 0, t: 0, r: 0, b: 0, ...o.pad };
      },
      reset(zoom = 1, x = 0, y = 0) { cam.zoom = cam.targetZoom = zoom; cam.x = x; cam.y = y; },
      toWorld(sx, sy) { return screenToWorld(cam, sx, sy); },          // le jeu commence sous le bandeau
      begin() { beginGesture(cam); },
      pan(dx, dy) { panCamera(cam, dx, dy, lastWorld); },
      centerOn(wx, wy) { centerCameraOn(cam, wx, wy, lastWorld); },   // mini-carte : la vue libre centrée sur ce point, zoom inchangé
      pinch(factor, ax, ay) { pinchCamera(cam, factor, ax, ay, lastWorld); },
      end() { endGesture(cam); },
      recenter() { recenterCamera(cam); },
      isFree() { return cam.free; },
    },
    getCamera() { return { x: cam.x, y: cam.y, zoom: cam.zoom, free: cam.free, fixed: !!cam.fixed, view: cam.view || null, glide: cam.glideT > 0 }; },
    toggleDebugPaths() {
      return ((debugPaths = !debugPaths), debugPaths);
    },
    getShake() {
      return shake;
    },
  };
}
