// Caméra : suit le robot avec un zoom. PUREMENT VISUELLE (la simulation ne la connaît pas).
//
// Le monde fait 1280x720 px (ou plus large). Avec un zoom Z, l'écran en montre une fenêtre de
// (1280/Z) x (720/Z) px. La caméra :
//  - vise le robot, un peu AU-DESSUS du centre (on voit mieux où retomber) et en AVANT dans le sens de sa
//    marche (on voit ce qui arrive) ;
//  - se déplace en douceur (lissage exponentiel indépendant de la cadence d'affichage) ;
//  - ne sort JAMAIS du niveau ;
//  - change de zoom en douceur.
// Le niveau est dessiné sans caméra (zoom 1) si la fenêtre couvre tout le monde.
//
// VUE FIXE (champ `view` d'un niveau) : la vue devient les LIMITES de la caméra, à la place des bords du monde. Au zoom de la vue
// (le plus grand qui la montre en entier), ces limites imposent un cadrage IMMOBILE ; au-delà (loupe, pincement), la caméra suit le robot
// sans jamais sortir de la vue. Crans de la loupe : vue fixe, x1,5, x2 (640 x 360 : x2, x3, x4). Sans view : rien ne change.
import { surfaceToWorld } from "./coords.js";

export const SCREEN_W = 1280;
export const SCREEN_H = 720;
/** Zooms proposés (touche Z) : ×2 par défaut, ×3 plus près, ×1 vue d'ensemble pour planifier. */
export const ZOOM_LEVELS = [2, 3, 1];
/** Bornes du zoom libre (pincement) : de la vue d'ensemble à un gros plan. */
export const ZOOM_MIN = 1;
export const ZOOM_MAX = 4;
/** Après un geste, la vue libre reste ce nombre de secondes, puis la caméra revient d'elle-même sur le robot. */
export const FREE_RETURN_S = 3;
/**
 * CHANGEMENT DE ROBOT (niveaux à plusieurs robots) : pendant SWITCH_GLIDE_S secondes, la caméra glisse vers le nouveau robot
 * plus DOUCEMENT que le suivi normal (taux SWITCH_RATE au lieu de FOLLOW_RATE) : on voit d'où l'on part et où l'on arrive.
 */
export const SWITCH_GLIDE_S = 0.6, SWITCH_RATE = 3, FOLLOW_RATE = 6;

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

/**
 * @returns {{x:number,y:number,zoom:number,targetZoom:number,lead:number,snap:boolean}}
 */
export function createCamera(zoom = ZOOM_LEVELS[0]) {
  // pad : marge (px du monde) dont on peut sortir du niveau en défilant (l'éditeur a des barres à contourner) ;
  // minZoom/maxZoom : bornes du pincement (l'éditeur a besoin de dézoomer sous ×1).
  return { x: 0, y: 0, zoom, targetZoom: zoom, lead: 0, snap: true, glideT: 0, free: false, gesture: false, idleT: 0, viewH: SCREEN_H, minZoom: ZOOM_MIN, maxZoom: ZOOM_MAX, pad: { l: 0, t: 0, r: 0, b: 0 } };
}

/** Taille de la fenêtre visible (px du monde) pour un zoom. */
export const viewSize = (zoom, viewH = SCREEN_H) => ({ w: SCREEN_W / zoom, h: viewH / zoom });

/** Crans de zoom d'un niveau à VUE FIXE, en multiples du zoom de la vue : vue fixe, x1,5, x2. */
export const VIEW_STEPS = [1, 1.5, 2];
/** Zoom de la vue fixe : le plus grand qui montre la vue en entier. */
export const viewBaseZoom = (cam, view) => Math.min(SCREEN_W / view.w, cam.viewH / view.h);

/**
 * Installe la vue fixe d'un niveau (ou la retire avec `null`) et règle le zoom sur le cran `step` (0 = vue fixe).
 * À appeler au CHANGEMENT de niveau, pas à chaque image (cela remet le zoom).
 * @param {ReturnType<typeof createCamera>} cam  @param {null|{x:number,y:number,w:number,h:number}} view  @param {number} [step]
 */
export function setCameraView(cam, view, step = 0) {
  if (!view) {
    if (cam.view) { cam.view = null; cam.zoom = cam.targetZoom = ZOOM_LEVELS[0]; cam.minZoom = ZOOM_MIN; cam.maxZoom = ZOOM_MAX; }
    cam.fixed = false;
    return;
  }
  const z = viewBaseZoom(cam, view);
  cam.view = { x: view.x, y: view.y, w: view.w, h: view.h };
  cam.minZoom = z; cam.maxZoom = Math.max(ZOOM_MAX, z * VIEW_STEPS[VIEW_STEPS.length - 1]);
  cam.zoom = cam.targetZoom = z * VIEW_STEPS[clamp(step | 0, 0, VIEW_STEPS.length - 1)];
  cam.free = false; cam.gesture = false; cam.snap = true;
  cam.fixed = cam.targetZoom <= z + 1e-6;
}

/** Cran de zoom actuel dans un niveau à vue fixe (le plus proche de VIEW_STEPS), -1 sans vue. */
export function viewStep(cam) {
  if (!cam.view) return -1;
  const r = cam.targetZoom / viewBaseZoom(cam, cam.view);
  let best = 0;
  VIEW_STEPS.forEach((s, i) => { if (Math.abs(s - r) < Math.abs(VIEW_STEPS[best] - r)) best = i; });
  return best;
}

/**
 * Limites de la caméra (coin haut-gauche permis) pour une fenêtre `v`. Sans vue : les bords du monde, comme toujours.
 * Avec une vue : la vue ; si la fenêtre est plus large qu'elle, centrée ; plus haute, alignée en BAS (la chute hors du monde reste visible).
 */
function limits(cam, v, world) {
  if (!cam.view) {
    const minX = Math.min(0, (world.w - v.w) / 2), minY = Math.min(0, (world.h - v.h) / 2);
    return { minX, minY, maxX: Math.max(minX, world.w - v.w), maxY: Math.max(minY, world.h - v.h) };
  }
  const b = cam.view;
  const minX = v.w >= b.w ? b.x + (b.w - v.w) / 2 : b.x, maxX = v.w >= b.w ? minX : b.x + b.w - v.w;
  const minY = v.h >= b.h ? b.y + b.h - v.h : b.y, maxY = v.h >= b.h ? minY : b.y + b.h - v.h;
  return { minX, minY, maxX, maxY };
}

/**
 * Avance la caméra.
 * @param {ReturnType<typeof createCamera>} cam Modifiée en place.
 * @param {{x:number,y:number,facing:number,moving:boolean,idle?:boolean}} target Ce que l'on suit (centre du robot, en px du monde) ;
 *   `idle` : aucun robot à suivre (attente d'une impression) : la vue libre reste où le joueur l'a mise.
 * @param {number} dt Secondes écoulées (déjà plafonnées).
 * @param {{w:number,h:number}} world Taille du monde en px.
 */
export function updateCamera(cam, target, dt, world) {
  // zoom : lissage
  const kz = cam.snap ? 1 : 1 - Math.exp(-8 * dt);
  cam.zoom += (cam.targetZoom - cam.zoom) * kz;
  if (Math.abs(cam.targetZoom - cam.zoom) < 0.001) cam.zoom = cam.targetZoom;
  const v = viewSize(cam.zoom, cam.viewH);
  // anticipation dans le sens du regard (plus loin quand il court)
  const wantLead = target.facing * (target.moving ? 110 : 40) * (cam.targetZoom > 1 ? 1 : 0);
  cam.lead += (wantLead - cam.lead) * (cam.snap ? 1 : 1 - Math.exp(-3 * dt));
  const wantX = target.x + cam.lead - v.w / 2;
  const wantY = target.y - v.h * 0.58;                         // le robot est un peu SOUS le milieu de l'écran
  // Si la fenêtre est plus GRANDE que le monde (vue d'ensemble), le monde est CENTRÉ au lieu de coller en haut à gauche. (Vue fixe : ses limites.)
  const { minX, minY, maxX, maxY } = limits(cam, v, world);
  if (cam.view) cam.fixed = cam.targetZoom <= viewBaseZoom(cam, cam.view) + 1e-6;
  if (cam.free) {                                              // VUE LIBRE : le joueur explore, la caméra ne suit plus
    if (!cam.gesture && !target.idle) {
      cam.idleT += dt;
      if (cam.idleT >= FREE_RETURN_S) cam.free = false;       // retour automatique : elle glisse de nouveau vers le robot
    }
    if (cam.view) { cam.x = clamp(cam.x, minX, maxX); cam.y = clamp(cam.y, minY, maxY); }
    else { cam.x = clamp(cam.x, 0 - cam.pad.l, maxX + cam.pad.r); cam.y = clamp(cam.y, 0 - cam.pad.t, maxY + cam.pad.b); }
    cam.snap = false;
    return;
  }
  const tx = clamp(wantX, minX, maxX), ty = clamp(wantY, minY, maxY);
  const k = cam.snap ? 1 : 1 - Math.exp(-(cam.glideT > 0 ? SWITCH_RATE : FOLLOW_RATE) * dt);
  if (cam.glideT > 0) cam.glideT = Math.max(0, cam.glideT - dt);
  cam.x += (tx - cam.x) * k;
  cam.y += (ty - cam.y) * k;
  cam.x = clamp(cam.x, minX, maxX); cam.y = clamp(cam.y, minY, maxY);   // reste dans le niveau même pendant un changement de zoom
  cam.snap = false;
}

/**
 * Le joueur a changé de robot : la caméra quitte la VUE LIBRE (sauf si un doigt fait glisser le plateau) et glisse doucement
 * vers le nouveau robot. Vue fixe et loupe inchangées : le glissement reste dans les limites habituelles.
 * @param {Object} cam
 */
export function glideToTarget(cam) {
  if (!cam.gesture) { cam.free = false; cam.idleT = 0; }
  cam.glideT = SWITCH_GLIDE_S;
}

/** Zoom suivant dans ZOOM_LEVELS (niveau à vue fixe : dans VIEW_STEPS, puis retour à la vue fixe). */
export function nextZoom(cam) {
  if (cam.view) {
    const z = viewBaseZoom(cam, cam.view);
    cam.targetZoom = z * VIEW_STEPS[(viewStep(cam) + 1) % VIEW_STEPS.length];
    if (cam.targetZoom <= z + 1e-6) { cam.free = false; cam.gesture = false; }        // retour à la vue fixe : plus de vue libre
    return cam.targetZoom;
  }
  const i = ZOOM_LEVELS.indexOf(cam.targetZoom <= 1 ? 1 : cam.targetZoom);               // toute vue d'ensemble (≤ ×1) compte comme « ×1 »
  const z = ZOOM_LEVELS[(i + 1) % ZOOM_LEVELS.length];
  cam.targetZoom = z === 1 ? overviewZoom(cam) : z;
  return cam.targetZoom;
}

/** Zoom de la VUE D'ENSEMBLE : tout le niveau dans la hauteur disponible (un peu moins de ×1 quand le bandeau prend le haut de l'écran). */
export function overviewZoom(cam) { return Math.min(1, cam.viewH / SCREEN_H); }

// ---------------------------------------------------------------------------------------------
// Vue libre : on glisse pour déplacer la vue, on pince pour zoomer. Les coordonnées d'écran sont en
// pixels LOGIQUES de l'écran (0..1280 x 0..720), pas en pixels du téléphone.
// ---------------------------------------------------------------------------------------------

/** Un geste commence : la caméra arrête de suivre le robot. */
export function beginGesture(cam) { cam.free = true; cam.gesture = true; cam.idleT = 0; }

/** Le geste est fini : la vue libre dure encore FREE_RETURN_S secondes, puis la caméra revient. */
export function endGesture(cam) { cam.gesture = false; cam.idleT = 0; }

/** Revient tout de suite sur le robot (double-toucher). */
export function recenterCamera(cam) { cam.free = false; cam.gesture = false; cam.idleT = 0; }

function clampCam(cam, world) {
  const v = viewSize(cam.zoom, cam.viewH);
  if (cam.view) { const L = limits(cam, v, world); cam.x = clamp(cam.x, L.minX, L.maxX); cam.y = clamp(cam.y, L.minY, L.maxY); return; }
  const minX = Math.min(0, (world.w - v.w) / 2), minY = Math.min(0, (world.h - v.h) / 2);
  cam.x = clamp(cam.x, minX - cam.pad.l, Math.max(minX, world.w - v.w) + cam.pad.r);
  cam.y = clamp(cam.y, minY - cam.pad.t, Math.max(minY, world.h - v.h) + cam.pad.b);
}

/**
 * Déplace la vue : le monde "suit le doigt" (glisser vers la droite fait voir ce qui est à gauche).
 * @param {number} dxScreen Déplacement du doigt (px logiques d'écran).
 * @param {number} dyScreen
 */
export function panCamera(cam, dxScreen, dyScreen, world) {
  cam.free = true; cam.idleT = 0;
  cam.x -= dxScreen / cam.zoom;
  cam.y -= dyScreen / cam.zoom;
  clampCam(cam, world);
}

/**
 * Pince : multiplie le zoom par `factor` en gardant FIXE le point du monde situé sous (ax, ay), comme sous les doigts.
 * @param {number} factor >1 = on s'approche.
 * @param {number} ax Point d'ancrage (px logiques d'écran).
 * @param {number} ay
 */
export function pinchCamera(cam, factor, ax, ay, world) {
  cam.free = true; cam.idleT = 0;
  const z2 = clamp(cam.zoom * factor, cam.minZoom, cam.maxZoom);
  const wx = cam.x + ax / cam.zoom, wy = cam.y + ay / cam.zoom;       // point du monde sous les doigts
  cam.zoom = cam.targetZoom = z2;
  cam.x = wx - ax / z2; cam.y = wy - ay / z2;
  clampCam(cam, world);
}

/**
 * Centre la vue LIBRE sur le point (wx, wy) du monde (px) : toucher ou glisser sur la mini-carte. Comme un glissement du joueur :
 * la caméra ne suit plus le robot, le ZOOM ne change pas, la vue reste dans le niveau (ou dans sa vue fixe).
 * @param {ReturnType<typeof createCamera>} cam
 * @param {number} wx
 * @param {number} wy
 * @param {{w:number,h:number}} world
 */
export function centerCameraOn(cam, wx, wy, world) {
  cam.free = true; cam.idleT = 0;
  const v = viewSize(cam.zoom, cam.viewH);
  cam.x = wx - v.w / 2; cam.y = wy - v.h / 2;
  clampCam(cam, world);
}

// ---------------------------------------------------------------------------------------------
// DÉPART SANS ROBOT (21/12/2026) : niveau à stations sans robot pré-imprimé. Tant qu'aucun robot n'a été imprimé, la caméra
// montre la VUE D'ENSEMBLE (ou la vue fixe du niveau) centrée sur les stations ; le zoom et la vue libre marchent, et la vue
// libre revient d'elle-même sur cette vue d'ensemble (FREE_RETURN_S). Au premier robot, le zoom d'avant revient en douceur
// (lissage habituel) et la caméra glisse vers le robot. Purement visuel : la simulation n'en sait rien.
// ---------------------------------------------------------------------------------------------

/**
 * Cible de la caméra quand le niveau n'a encore AUCUN robot : le milieu des stations (vue fixe : son centre).
 * @param {ReturnType<typeof createCamera>} cam
 * @param {{x:number,y:number}[]} points Centres des stations (px du monde).
 * @returns {{x:number,y:number,facing:number,moving:boolean,overview:boolean}}
 */
export function emptyTarget(cam, points) {
  if (cam.view) return { x: cam.view.x + cam.view.w / 2, y: cam.view.y + cam.view.h * 0.58, facing: 1, moving: false, overview: true };
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
  const x = xs.length ? (Math.min(...xs) + Math.max(...xs)) / 2 : SCREEN_W / 2, y = ys.length ? (Math.min(...ys) + Math.max(...ys)) / 2 : cam.viewH / 2;
  return { x, y, facing: 1, moving: false, overview: true };
}

/** Le niveau n'a aucun robot : vue d'ensemble (hors vue fixe), le zoom d'avant est gardé pour le premier robot. Une fois. */
export function enterEmptyView(cam) {
  if (cam.empty) return;
  cam.empty = { zoom: cam.targetZoom };
  if (!cam.view) cam.targetZoom = overviewZoom(cam);
  cam.free = false; cam.gesture = false; cam.idleT = 0;
}

/** Un robot existe (ou s'imprime) : le zoom d'avant revient en douceur si le joueur n'a pas changé de zoom entre-temps. */
export function leaveEmptyView(cam) {
  if (!cam.empty) return;
  if (!cam.view && Math.abs(cam.targetZoom - overviewZoom(cam)) < 1e-6) cam.targetZoom = cam.empty.zoom;
  cam.empty = null;
}

/** Point du MONDE (px) affiché sous le point (sx, sy) de l'écran (px logiques d'écran). */
export function screenToWorld(cam, sx, sy) { return surfaceToWorld(cam, sx, sy); }        // conversion partagée (coords.js)
