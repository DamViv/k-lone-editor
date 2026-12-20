// Animation des robots : calcule une POSE à partir de l'ÉTAT de la simulation.
// Aucun état caché, aucune horloge propre : la pose est une fonction de (état du robot, temps d'affichage).
// Les chenilles sont pilotées par la POSITION du robot (distance parcourue) : elles ne patinent jamais,
// quelle que soit la vitesse ou la cadence d'affichage.
//
// Anatomie (style petit robot-compacteur) : chenilles, torse cube, cou télescopique, yeux jumelles,
// bras à pinces. Le PLANEUR est une sonde-œuf en lévitation (pas de chenilles).
// Angles en radians : 0 = le membre pend droit vers le bas ; positif = vers l'AVANT (côté du regard).

/** `stride` : distance (px) d'un cycle complet de balancement des bras ; `width` : largeur de la boîte de collision. */
export const BODY = {
  RUNNER:    { stride: 44, width: 24 },
  SHIELD:    { stride: 52, width: 32 },
  VACUUM:    { stride: 40, width: 28 },
  ATTRACTOR: { stride: 70, width: 24 },
};

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const TAU = Math.PI * 2;

/**
 * Pose d'un robot VIVANT.
 * @param {string} chassis RUNNER | SHIELD | ATTRACTOR
 * @param {{x:number,vx:number,vy:number,onGround:boolean,facing:number}} r Robot (x en 1/16 px).
 * @param {{now:number, gravityDir:number, speed:number, squash:number, pushing:boolean, gliding:boolean}} o
 * @returns {Object} pose
 */
export function livePose(chassis, r, o) {
  const b = BODY[chassis] || BODY.RUNNER;
  const facing = r.facing >= 0 ? 1 : -1;
  const moving = r.onGround && Math.abs(r.vx) > 0;
  const speedK = clamp(Math.abs(r.vx) / (o.speed || 1), 0, 1);
  const trackPx = (r.x / 16) * facing + 0;                // distance parcourue dans le sens du regard (px) ; "+ 0" évite un -0
  const phase = (trackPx / b.stride) * TAU;
  const t = o.now / 1000;
  const seed = chassis === "SHIELD" ? 0.4 : chassis === "ATTRACTOR" ? 0.7 : 0.1;
  const p = {
    mode: "idle", facing, chassis, trackPx,
    shF: 0.15, elF: 0.5, shB: -0.1, elB: 0.45, grip: 0.35,        // bras et pinces
    lean: 0, headTilt: 0, neck: 0.5, neckTilt: 0, bob: 0,
    crouch: o.squash || 0, lookX: 0, lookY: 0,
    blink: ((t * 0.27 + seed) % 1) > 0.965 ? 0.1 : 1,
    hover: Math.sin(t * 3.1 + seed * 9) * 1.1,                      // lévitation du PLANEUR
    antenna: 0, planted: true, glow: 1, boost: 0,
  };
  if (!r.onGround) {
    const rising = r.vy * o.gravityDir < 0;
    p.planted = false;
    if (o.gliding) {
      p.mode = "glide"; p.shF = 1.5; p.elF = 0.05; p.shB = -1.5; p.elB = -0.05; p.grip = 0; p.neck = 0.6; p.neckTilt = 0.1; p.lean = 0.08;
    } else if (rising) {
      p.mode = "jump"; p.shF = 2.4; p.elF = 0.3; p.shB = 2.0; p.elB = 0.3; p.grip = 0; p.neck = 1; p.neckTilt = -0.15; p.boost = 1; p.lookY = -1;
    } else {
      p.mode = "fall"; p.shF = 1.15; p.elF = 0.25; p.shB = 0.75; p.elB = 0.25; p.grip = 0; p.neck = 0.1; p.neckTilt = 0.1; p.boost = 0.35; p.lookY = 1;
    }
    p.lookX = 0.6;
  } else if (moving) {
    p.mode = o.pushing ? "push" : "walk";
    p.bob = Math.abs(Math.sin(phase * 2.2)) * 0.7 * speedK;       // petits cahots de la chenille
    p.lookX = 1;
    if (o.pushing) {
      p.shF = 1.5; p.elF = 0.08; p.shB = 1.4; p.elB = 0.1; p.grip = 0.9;   // bras tendus devant, pinces serrées
      p.lean = 0.2; p.neck = 0.15; p.neckTilt = 0.25; p.headTilt = 0.1;
    } else {
      p.shF = Math.sin(phase) * 0.45 * speedK + 0.25; p.elF = 0.5 + Math.max(0, Math.sin(phase)) * 0.3;
      p.shB = -Math.sin(phase) * 0.45 * speedK - 0.05; p.elB = 0.45;
      p.lean = 0.07 * speedK; p.neck = 0.35; p.neckTilt = 0.18 * speedK;
    }
  } else {
    p.mode = "idle";
    p.neck = 0.45 + 0.45 * Math.sin(t * 0.9 + seed * 5);            // il étire le cou, curieux
    p.neckTilt = Math.sin(t * 0.55 + seed) * 0.12;
    p.headTilt = Math.sin(t * 1.3 + seed * 3) * 0.1;
    p.lookX = Math.sin(t * 0.5 + seed * 7) > 0.2 ? 1 : 0.2;
    p.shF = 0.2 + Math.sin(t * 1.7) * 0.05; p.shB = -0.1 - Math.sin(t * 1.7) * 0.05;
  }
  return p;
}

/**
 * Pose d'un CADAVRE : un robot ÉTEINT, tête et pinces pendantes, paupières closes.
 * Remplit le rectangle de collision (le dessus visible = le dessus solide). Déterministe d'après `id`.
 * @param {number} id
 * @param {string} chassis
 * @returns {Object} pose
 */
export function deadPose(id, chassis) {
  const side = id % 2 === 0 ? 1 : -1;
  const v = ((id * 37) % 7) / 7;                          // petite variation entre cadavres
  return {
    mode: "dead", facing: side, chassis, trackPx: 0,
    shF: 0.3, elF: 0.15, shB: -0.25, elB: 0.1, grip: 0,
    lean: 0.05, headTilt: (chassis === "SHIELD" ? 0.4 : 0.75) + v * 0.2, neck: 0, neckTilt: 0.5 + v * 0.2, bob: 0,
    crouch: 0.3, lookX: 0, lookY: 0, blink: 0, hover: 0, antenna: 0.9, planted: true, glow: 0, boost: 0,
  };
}
