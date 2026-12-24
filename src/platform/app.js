// Assemblage de la plateforme : canvas + mise à l'échelle + entrées + boucle + simulation + rendu.
// Reçoit son environnement (window/document) en paramètre pour pouvoir être TESTÉ sous Node
// avec de faux objets (pas de navigateur nécessaire).

import { createGame, stepGame, canSuicide, printerUnlocked } from "../core/game.js";
import { stationView, byWeight } from "../render/stations.js";
import { tetherIntro } from "../render/tether.js";
import { buildLevel } from "../core/loader.js";
import { LOGICAL_W, LOGICAL_H } from "../core/constants.js";
import { createRenderer } from "../render/renderer.js";
import { computeScreenLayout, backingSize } from "./scale.js";
import { startLoop } from "./loop.js";
import { createInput, keyHint } from "./input.js";
import { createTouchControls, controlsReserve } from "./controls.js";
import { createAudio } from "./audio.js";
import { createGestures } from "./gestures.js";
import { createSave, safeLocalStorage } from "./save.js";
import { createZoomPref } from "./zoompref.js";
import { createTopBar, BAR_H } from "./topbar.js";
import { squadRoster, squadButtonCount, stationSlots, stationKeyMask, pickMask } from "./squadui.js";
import { createPauseMenu } from "./pausemenu.js";
import { createStationBubble } from "./bubble.js";
import { createHintLayer } from "./hints.js";
import { drawIcon } from "../render/icons.js";
import { createLostScreen } from "./lostscreen.js";
import { createCustomStore, newCustomId, parseLevelText, isValidated } from "./custom.js";
import { readLevelLink } from "../editor/core/share.js";
import { createTextModal } from "./textModal.js";
import { createEditorSession } from "./editorSession.js";
import { clientToSurface } from "../render/coords.js";
import { newLevelDoc } from "../editor/model.js";
import { rle, replay } from "../core/replay.js";

/**
 * @param {{window:any, document:any}} env
 * @param {Record<string,Object>} levelsJson Niveaux JSON bruts, par nom ("mvp", "lab").
 * @param {{order?:string[], storage?:Object|null, startInMenu?:boolean}} [opts]
 *   order : ordre des niveaux ; storage : stockage de la progression (par défaut localStorage, null = pas de sauvegarde) ;
 *   startInMenu : ouvrir l'écran de sélection des niveaux au démarrage.
 */
export function createApp(env, levelsJson, opts = {}) {
  const win = env.window;
  const doc = env.document;
  const names = (opts.order || Object.keys(levelsJson)).slice();           // copie : les niveaux perso s'ajoutent à la suite
  const levels = {};
  for (const n of names) levels[n] = buildLevel(levelsJson[n]);
  const customIds = new Set();                                              // ids des niveaux créés par le joueur
  const customValidated = {};                                               // id -> la solution enregistrée gagne-t-elle au rejeu ?
  const campaignCount = names.length;

  const canvas = doc.getElementById("game");
  const ctx = canvas.getContext("2d");
  // Fabrique de canvas hors écran (halos pré-rendus) : utilise le document reçu, jamais un global.
  const createCanvas = (w, h) => { const c = doc.createElement("canvas"); c.width = w; c.height = h; return c; };
  const renderer = createRenderer(ctx, { createCanvas });
  const input = createInput(win, doc);
  input.setKeyRemap((m) => stationKeyMask(m, level));            // STATIONS : F G H J de gauche à droite, K L ; ' par poids croissant
  const controls = createTouchControls(doc, doc.getElementById("controls"));
  const audio = createAudio(win);
  const storage = opts.storage === undefined ? safeLocalStorage(win) : opts.storage;
  const save = createSave(storage);
  const custom = createCustomStore(storage);
  const zoomPref = createZoomPref(storage);                       // cran de zoom des niveaux à VUE FIXE (clé neon-sacrifice:zoom:v1)
  /** Zoom (loupe, touche Z, fin d'un pincement) : dans un niveau à vue fixe SEULEMENT, le cran choisi est mémorisé. */
  const rememberZoom = () => { if (level && level.view) zoomPref.write(renderer.getViewStep()); };
  const modal = createTextModal(doc);
  // MENU DE PAUSE (DOM, grands boutons) et BARRE DU HAUT (DOM : menu, compteurs, robots, mini-carte, loupe, cible)
  const pause = createPauseMenu(doc, doc.body, {
    resume: () => closeMenu(),
    levels: () => openMenu(),
    editor: () => { closeMenu(); menuAction({ type: "new" }); },
    restart: () => { loadLevel(levelName); closeMenu(); },
    ...(opts.onQuit ? { quit: () => opts.onQuit() } : {}),                           // QUITTER n'existe que dans l'application Android
  });
  let miniDrag = false;                                          // un doigt glisse sur la mini-carte (vue libre en cours)
  const bar = createTopBar(doc, doc.body, {
    paintIcon: (g, chassis, px, dead) => renderer.paintIcon(g, chassis, px, dead),
    drawMiniMap: (g, w, h, st, lv) => renderer.drawMiniMap(g, w, h, st, lv),
    getLevel: () => level, getState: () => state,
    onMenu: () => menuTap(),
    onSelect: (i) => {
      if (menuOpen || mode === "edit") return;
      if (level.stations) { const s = stationSlots(state, level)[i]; if (s && !s.controlled) takeRobot(s.id); return; }   // STATIONS : case fixe = robot vivant
      // ROBOTS MULTIPLES : le bouton i montre un robot vivant ; le toucher prend CE robot en un seul changement (takeRobot).
      if (state && state.others) { const s = squadRoster(state)[i]; if (s && !s.controlled) takeRobot(s.id); return; }
      input.press("select" + i);
    },
    // MINI-CARTE : la toucher ou y glisser le doigt centre la VUE LIBRE sur ce point (zoom inchangé, retour au robot comme après un
    // glissement du plateau) ; aucun effet sur les robots, les imprimantes ni les stations (on les touche dans le monde).
    onMini: (phase, x, y, w, h) => {
      if (phase === "end") { if (miniDrag) { miniDrag = false; renderer.view.end(); } return; }
      if (menuOpen || mode === "edit") return;
      if (phase === "begin") { miniDrag = true; renderer.view.begin(); }
      if (!miniDrag) return;
      const p = renderer.minimapToWorld(level, x, y, w, h);
      renderer.view.centerOn(p.x, p.y);
    },
    onBudget: () => { if (!menuOpen && mode !== "edit") renderer.toast("Réserve : robots que tu peux encore imprimer"); },
    onZoom: () => { if (!menuOpen && mode !== "edit") { renderer.cycleZoom(); rememberZoom(); } },
    onRecenter: () => { if (!menuOpen && mode !== "edit") renderer.view.recenter(); },
  }, { sideParent: controls.root });
  // STATIONS : bulle de choix du corps (plusieurs corps possibles). Ouverte = monde en PAUSE (voir step) ; une case = PRINTER_i + SELECT_j.
  const bubble = createStationBubble(doc, doc.body, {
    paintIcon: (g, chassis, px, dead) => renderer.paintIcon(g, chassis, px, dead),
    onPick: (i, j) => { input.press("printer" + i); input.press("select" + j); },
  });
  // BULLES D'AIDE du niveau (affichage seulement, calque DOM qui ne prend aucun toucher) : dessin des boutons tactiles = icons.js
  const hints = createHintLayer(doc, doc.body, { paintIcon: (g, kind, px) => drawIcon(g, kind, px), onOpen: () => input.reset(), onClose: () => { input.reset(); if (loop) loop.resetClock(); } });
  // Équipe finie épuisée (phase LOST) : superposition sur le plateau, RECOMMENCER ou CHOIX DU NIVEAU (pas de redémarrage automatique).
  const lost = createLostScreen(doc, doc.body, { restart: () => loadLevel(levelName), levels: () => openMenu() });                 // compteurs et boutons de corps : dans la colonne de gauche quand elle a la place
  // Un niveau perso est construit en mode INDULGENT (une plaque non reliée est un avertissement, pas une erreur).
  function registerCustom(json) {
    const lv = buildLevel(json, { allowEmptyPlates: true });
    levels[json.id] = lv;
    if (!names.includes(json.id)) names.push(json.id);
    customIds.add(json.id);
    customValidated[json.id] = isValidated(json);
    return lv;
  }
  function unregisterCustom(id) {
    const i = names.indexOf(id);
    if (i >= 0 && i >= campaignCount) names.splice(i, 1);
    delete levels[id]; delete customValidated[id]; customIds.delete(id);
  }
  for (const j of custom.list()) { try { registerCustom(j); } catch (e) { if (typeof console !== "undefined") console.warn("niveau perso illisible ignoré :", j && j.id, e.message); } }
  const allIds = () => names.map((n) => levels[n].id).concat(custom.ids());

  // --- état de partie ---
  let levelName = names[0];
  let level = levels[levelName];
  let state = null;
  let layoutReady = false;                                        // vrai après la première mise en page (loadLevel peut venir avant)
  let events = [];
  let pickTarget = null;                                          // robot demandé par un bouton (niveaux à plusieurs robots), envoyé au prochain tick possible
  /**
   * ROBOTS MULTIPLES : prendre DIRECTEMENT le robot `id`. Le prochain tick où le moteur l'accepte (pas de transit), step() envoie
   * SWAP + SELECT_k (k = rang du robot dans l'ordre stable de la colonne) dans UN SEUL tick : un seul changement, sans robot
   * intermédiaire (core/game.js, pickRobot), donc la caméra ne glisse qu'une fois, vers ce robot.
   * @param {number} id
   */
  function takeRobot(id) { pickTarget = id; }
  /** Bits à ajouter à CE tick pour la demande en cours (0 : rien, ou on attend la fin d'un transit). Oublie la demande une fois envoyée. */
  function pickBits() {
    if (pickTarget === null) return 0;
    const m = pickMask(state, pickTarget);                                // squadui.js (aussi utilisé par l'essai de l'éditeur PC)
    if (m === null) { pickTarget = null; return 0; }                     // mort entre-temps, ou déjà contrôlé
    if (m === 0) return 0;                                               // on attend
    pickTarget = null;
    return m;
  }
  function loadLevel(name) {
    if (!levels[name]) return;
    levelName = name;
    level = levels[name];
    events = [];
    bubble.close();
    pickTarget = null;
    state = createGame(level, events);
    hints.reset();
    renderer.reset();
    if (level.view) renderer.setViewStep(zoomPref.read());          // vue fixe : on reprend le cran choisi par le joueur (un niveau sans vue ne lit pas la clé)
    renderer.consume(events);
    const hint = doc.getElementById && doc.getElementById("hint");     // aide du clavier : ce qui sert dans CE niveau
    if (hint) hint.textContent = keyHint(level);
    if (level.tether) renderer.toast(tetherIntro(level), 5);                // FIL : une phrase d'aide au début du niveau
    save.setLast(level.id);
    renderer.setWinInfo({ hasNext: names.indexOf(name) + 1 < names.length, record: false, best: save.best(level.id) });
    if (layoutReady) layout();                       // le nombre de corps change d'un niveau à l'autre : la colonne de gauche aussi
  }

  // --- écran de sélection des niveaux (dessiné dans le canvas : même chose à la souris et au doigt) ---
  let menuOpen = false, menuPage = 0, menuHot = null, menuMessage = "";
  let menuView = "grid";                                         // "grid" : écran des niveaux (dessiné dans le jeu) | "hub" : menu de pause (DOM)
  let mode = "play";                                             // "play" (jeu normal) | "edit" (éditeur de niveaux) | "test" (on joue un niveau en cours de création)
  const levelIndex = () => names.indexOf(levelName);
  function menuModel() {
    return {
      page: menuPage, hot: menuHot,
      items: names.map((n) => {
        const lv = levels[n], best = save.best(lv.id);
        const isCustom = customIds.has(n);
        return { name: lv.meta.name, difficulty: lv.meta.difficulty, roster: lv.roster, done: !!best, deaths: best ? best.deaths : 0, current: n === levelName, custom: isCustom, validated: isCustom ? !!customValidated[n] : true };
      }),
      message: menuMessage,
    };
  }
  function syncMenu() {
    renderer.setMenu(menuOpen && menuView === "grid" ? menuModel() : null);
    const hub = menuOpen && menuView === "hub";
    if (hub && level) pause.setSubtitle("Niveau " + (levelIndex() + 1) + " · " + level.meta.name + " · " + state.deaths + (state.deaths > 1 ? " morts" : " mort"));
    pause.setVisible(hub);
  }
  function openMenu() { bubble.close(); menuOpen = true; menuView = "grid"; menuMessage = ""; menuPage = Math.floor(Math.max(0, levelIndex()) / 12); menuHot = Math.max(0, levelIndex()); syncMenu(); }
  /** Menu de PAUSE : reprendre, choisir un niveau, éditeur, recommencer, quitter. */
  function openPause() { bubble.close(); menuOpen = true; menuView = "hub"; menuMessage = ""; syncMenu(); }
  function closeMenu() { menuOpen = false; menuMessage = ""; syncMenu(); }
  function playLevel(i) {                                        // choisir le niveau n°i (0-based) : ferme le menu
    if (i < 0 || i >= names.length) return;
    loadLevel(names[i]); closeMenu();
  }
  /** Passe au niveau suivant ; renvoie false s'il n'y en a pas. */
  function nextLevel() { const i = levelIndex() + 1; if (i >= names.length) return false; playLevel(i); return true; }
  /** Action d'un toucher/clic sur l'écran de sélection. */
  function menuAction(a) {
    if (!a) return;
    if (a.type === "level") playLevel(a.index);
    else if (a.type === "resume") closeMenu();
    else if (a.type === "restart") { loadLevel(levelName); closeMenu(); }
    else if (a.type === "page") { menuPage = Math.max(0, Math.min(Math.ceil(names.length / 12) - 1, menuPage + a.delta)); syncMenu(); }
    else if (a.type === "edit") { const j = custom.get(names[a.index]); if (j) enterEdit(j); }
    else if (a.type === "new") enterEdit(newLevelDoc(newCustomId(allIds()), "Mon niveau"));
    else if (a.type === "import") importFromText();
  }
  /** Importe un niveau collé en texte : il rejoint « mes niveaux » (sans écraser aucun niveau existant). */
  async function importFromText() {
    const text = await modal.ask({ title: "Importer un niveau", message: "Collez ici le texte d'un niveau (appui long → Coller).", value: "", multiline: true, okLabel: "Importer" });
    if (text === null) return;
    const r = parseLevelText(text, allIds());
    if (!r.ok) { menuMessage = r.error; syncMenu(); return; }
    addImported(r);
  }
  /** Range un niveau importé (déjà passé par parseLevelText) dans « mes niveaux » et le montre dans l'écran des niveaux. */
  function addImported(r) {
    custom.put(r.doc); registerCustom(r.doc);
    menuMessage = "« " + r.doc.name + " » importé" + (r.validated ? " (validé)." : " : à tester pour le valider.");
    menuPage = Math.floor((names.length - 1) / 12); menuHot = names.length - 1;
    syncMenu();
  }
  let linkBusy = false;
  /**
   * LIEN D'IMPORT reçu (QR code lu par l'appareil photo, src/editor/core/share.js) : donnée NON FIABLE.
   * Le lien est lu et borné (readLevelLink), le texte passe par l'import normal (parseLevelText : mêmes validations,
   * mêmes bornes, identifiant neuf si déjà pris), puis on DEMANDE confirmation en montrant le nom. Rien n'est importé
   * sans « Importer », rien n'écrase un niveau existant. Hors de l'écran des niveaux (jeu, éditeur, essai) ou si une
   * fenêtre est déjà ouverte, rien n'est fait : un message demande de revenir à l'écran des niveaux et de rescanner.
   * @param {string} url
   * @returns {Promise<"imported"|"cancelled"|"refused"|"busy">}
   */
  async function importFromLink(url) {
    if (linkBusy || modal.isOpen() || mode !== "play") { renderer.toast("Niveau reçu : revenez à l'écran des niveaux puis rescannez le QR code"); return "busy"; }
    linkBusy = true;
    try {
      if (!menuOpen || menuView !== "grid") openMenu();         // en partie ou au menu de pause : le jeu se met en pause, l'écran des niveaux s'ouvre
      const link = await readLevelLink(url);
      const r = link.ok ? parseLevelText(link.text, allIds()) : link;
      if (!r.ok) { menuMessage = "QR code refusé : " + r.error; syncMenu(); return "refused"; }
      const notes = r.notes.length ? "\n\n" + r.notes.join("\n") : "";
      const ok = await modal.ask({ title: "Importer ce niveau ?", message: "« " + r.doc.name + " »" + (r.validated ? " (validé)" : " (non validé)") + "\nIl sera AJOUTÉ à « mes niveaux » : aucun niveau existant n'est remplacé." + notes, field: false, okLabel: "Importer", cancelLabel: "Annuler" });
      if (ok === null) { menuMessage = "Import annulé."; syncMenu(); return "cancelled"; }
      const again = parseLevelText(link.text, allIds());         // relu avec les identifiants d'APRÈS la question (rien n'écrase)
      if (!again.ok) { menuMessage = "QR code refusé : " + again.error; syncMenu(); return "refused"; }
      addImported(again);
      return "imported";
    } finally { linkBusy = false; }
  }
  // --- éditeur de niveaux : modes "edit" (on construit) et "test" (on joue son niveau pour le VALIDER) ---
  let session = null, testRec = [], lastEdited = null;
  function enterEdit(docJson) {
    closeMenu(); mode = "edit";
    controls.setVisible(false); layout();
    session.openDoc(docJson);
  }
  function exitEdit() {                                          // retour à l'écran des niveaux (le niveau sauvegardé y figure)
    mode = "play";
    controls.setVisible(touchVisible); layout();
    renderer.reset();
    openMenu();
    const i = lastEdited ? names.indexOf(lastEdited) : -1;
    if (i >= 0) { menuHot = i; menuPage = Math.floor(i / 12); syncMenu(); }
  }
  function startTest(docJson, lv) {
    session.suspend();
    mode = "test"; level = lv;
    restartTest();
    renderer.setWinInfo({ hasNext: false, record: false, best: null });
    controls.setVisible(touchVisible); layout();
  }
  function restartTest() {                                       // nouvelle tentative : l'enregistrement repart de zéro
    events = []; state = createGame(level, events); testRec = []; hints.reset();
    renderer.reset(); renderer.consume(events);
  }
  function exitTest() {                                          // retour à l'éditeur, sans valider
    mode = "edit";
    controls.setVisible(false); layout();
    session.resume();
  }
  /** Le niveau est gagné : la partie jouée devient sa SOLUTION, mais seulement si son rejeu gagne aussi (preuve). */
  function finishTest() {
    const runs = rle(testRec), rep = replay(level, runs);
    if (rep.phase !== "WON") { restartTest(); return; }
    exitTest();
    session.applyTestResult(runs, rep.deaths, rep.ticks);
  }
  const query = (win.location && win.location.search) || "";
  const wanted = /[?&]level=([\w-]+)/.exec(query);                // le nom d'un niveau peut contenir des tirets (ex. "lab-01")
  loadLevel(wanted && levels[wanted[1]] ? wanted[1] : levelName);
  if (import.meta.env && import.meta.env.DEV) {               // __klone-essai (sous Node, import.meta.env est absent) : TEST SANS APK (étape 5), serveur de dev seulement, absent de dist/
    const essai = /[?&]essai=(perso-[a-z0-9-]+)/.exec(query);
    if (essai) loadEssai(essai[1]);
  }
  /**
   * ?essai=<id> (développement) : lit levels/perso/<id>.json par le relais du serveur de dev, le passe par l'import normal
   * (mêmes refus, mêmes messages) et le joue AUSSITÔT, sans rien écrire dans « mes niveaux ». Un bouton « Ajouter à mes
   * niveaux » l'y range ensuite, par la même voie que l'import d'un texte.
   * @param {string} id
   */
  async function loadEssai(id) {
    let text = "";
    try {
      const r = await fetch("/__editor-relay/level/" + encodeURIComponent(id), { cache: "no-store" });
      text = await r.text();
      if (!r.ok) throw new Error((JSON.parse(text) || {}).error || "lecture impossible");
    } catch (e) { openMenu(); menuMessage = "Essai « " + id + " » : " + e.message; syncMenu(); return; }
    const r = parseLevelText(text, allIds().filter((x) => x !== id));
    if (!r.ok) { openMenu(); menuMessage = "Essai « " + id + " » : " + r.error; syncMenu(); return; }
    registerCustom(r.doc);                                       // en mémoire seulement : rien dans neon-sacrifice:custom:v1
    playLevel(names.indexOf(r.doc.id));
    const b = win.document.createElement("button");
    b.type = "button"; b.textContent = "Ajouter à mes niveaux";
    b.style.cssText = "position:fixed;left:50%;top:8px;transform:translateX(-50%);z-index:50;min-height:48px;padding:8px 16px;font:600 16px system-ui;background:#141826;color:#e6e9f5;border:2px solid #39e0ff;border-radius:8px";
    b.addEventListener("click", () => {
      const again = parseLevelText(text, custom.ids());          // même voie que l'import d'un texte (id neuf si déjà pris)
      if (!again.ok) { b.textContent = again.error; return; }
      custom.put(again.doc); registerCustom(again.doc);
      b.textContent = "✔ Ajouté à mes niveaux" + (again.validated ? " (validé)" : " (non validé)"); b.disabled = true;
    });
    win.document.body.append(b);
  }

  // --- boutons tactiles ---
  // Zones tactiles TOLÉRANTES : le bouton le plus proche du doigt gagne (même légèrement à côté), et on peut glisser
  // d'un bouton à l'autre sans lever le doigt.
  input.bindZones(controls.groups.left, [{ el: controls.buttons.left, action: "left" }, { el: controls.buttons.right, action: "right" }]);
  input.bindZones(controls.groups.jump, [{ el: controls.buttons.jump, action: "jump" }]);
  input.bindZones(controls.groups.die, [{ el: controls.buttons.die, action: "die" }]);
  input.bindZones(controls.groups.rec, [{ el: controls.buttons.rec, action: "rec" }]);          // BOUCLES : REC (front montant côté moteur)
  /** Bouton MENU, Échap, bouton Retour : en jeu = menu de pause (ou fermer ce qui est ouvert) ; dans l'éditeur = Échap de l'éditeur ; en test = retour à l'éditeur. */
  function menuTap() {
    if (mode === "edit") { session.onKey({ code: "Escape" }); return; }          // Échap dans l'éditeur : ferme le panneau / annule la sélection
    if (bubble.isOpen()) { bubble.close(); return; }                            // Retour / Échap : ferme d'abord la bulle de choix
    if (mode === "test") { exitTest(); return; }
    if (menuOpen) closeMenu(); else openPause();
  }
  input.onTap("menu", menuTap);
  input.onTap("levels", () => {                                                  // N : l'écran des niveaux
    if (mode !== "play") return;
    if (menuOpen && menuView === "grid") closeMenu(); else openMenu();
  });
  input.onTap("zoom", () => { renderer.cycleZoom(); rememberZoom(); });
  input.onTap("recenter", () => renderer.view.recenter());
  input.onTap("restart", () => { if (mode === "test") restartTest(); else if (mode === "play") { loadLevel(levelName); closeMenu(); } });
  for (let k = 1; k <= 9; k++) input.onTap("level" + k, () => { if (mode === "play") playLevel(k - 1); });       // touches 1 à 9
  input.onTap("toggleMute", () => audio.toggleMute());

  // Clavier dans l'écran de sélection (flèches + Entrée) et sur l'écran de victoire (Entrée = niveau suivant).
  win.addEventListener("keydown", (e) => {
    if (hints.isOpen() && mode !== "edit" && !menuOpen && (e.code === "Enter" || e.code === "NumpadEnter")) { hints.close(); return; }   // BULLE D'AIDE : Entrée = OK
    if (mode === "edit") { if (e.code !== "Escape" && !modal.isOpen()) session.onKey(e); return; }       // (Échap est traité par le bouton "menu")
    if (menuOpen) {
      const n = names.length;
      const cur = typeof menuHot === "number" ? menuHot : levelIndex();
      const move = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -4, ArrowDown: 4 }[e.code];
      if (move !== undefined) { menuHot = Math.max(0, Math.min(n - 1, cur + move)); menuPage = Math.floor(menuHot / 12); syncMenu(); }
      else if (e.code === "Enter" || e.code === "NumpadEnter" || e.code === "Space") menuAction(typeof menuHot === "number" ? { type: "level", index: menuHot } : { type: menuHot });
    } else if (state && state.phase === "WON") {
      if (e.code === "Enter" || e.code === "NumpadEnter" || e.code === "Space") { if (!nextLevel()) openMenu(); }
    }
  });

  // Gros boutons visibles sur écran tactile (ou ?touch=1) ; la touche T les affiche/masque.
  const coarse = !!(win.matchMedia && win.matchMedia("(pointer: coarse)").matches);
  // ACCESSIBILITÉ : « mouvement réduit » du système => le chapeau des stations ne défile pas (la bulle de choix reste la liste complète)
  const motionQuery = win.matchMedia ? win.matchMedia("(prefers-reduced-motion: reduce)") : null;
  renderer.setReducedMotion(!!(motionQuery && motionQuery.matches));
  if (motionQuery && motionQuery.addEventListener) motionQuery.addEventListener("change", (e) => renderer.setReducedMotion(e.matches));
  const touchCapable = coarse || /[?&]touch=1/.test(query) || (win.navigator && win.navigator.maxTouchPoints > 0);
  let touchVisible = touchCapable;
  controls.setVisible(touchVisible);
  input.onTap("togglePath", () => renderer.toggleDebugPaths());
  input.onTap("toggleTouch", () => { touchVisible = !touchVisible; controls.setVisible(touchVisible && mode !== "edit"); layout(); });

  // Dans une page intégrée (iframe), le clavier n'arrive qu'à la fenêtre qui a le focus : on la prend au toucher/clic.
  doc.addEventListener("pointerdown", () => { if (win.focus) win.focus(); });
  // Le son ne peut démarrer qu'après un geste de l'utilisateur : on le débloque au 1er toucher / à la 1re touche.
  doc.addEventListener("pointerdown", () => audio.unlock());
  win.addEventListener("keydown", () => audio.unlock());

  // --- mise à l'échelle / safe areas ---
  // Une sonde invisible dont le padding vaut les safe areas : on lit sa valeur calculée.
  const probe = doc.createElement("div");
  probe.className = "safe-probe";
  doc.body.appendChild(probe);
  function readInsets() {
    const cs = win.getComputedStyle(probe);
    const n = (v) => parseFloat(v) || 0;
    return { top: n(cs.paddingTop), right: n(cs.paddingRight), bottom: n(cs.paddingBottom), left: n(cs.paddingLeft) };
  }
  let layoutInfo = null;
  let screenLayout = null;                                     // plateau + commandes : le dernier résultat de computeScreenLayout
  // Gestes sur la zone de jeu : glisser = explorer, pincer / molette = zoomer, double-toucher = recentrer.
  // point CLIENT → px logiques (1280 × 720) du plateau : la conversion partagée (src/render/coords.js)
  const toScreen = (cx, cy) => clientToSurface(layoutInfo ? { left: layoutInfo.left, top: layoutInfo.top, width: layoutInfo.cssW, height: layoutInfo.cssH } : { left: 0, top: 0, width: LOGICAL_W, height: LOGICAL_H }, { w: LOGICAL_W, h: LOGICAL_H }, cx, cy);
  session = createEditorSession({
    renderer, canvas, win, toScreen, custom, modal, existingIds: allIds,
    viewport: () => ({ w: win.innerWidth, insets: readInsets() }),
    onTest: startTest,
    onSaved: (j) => { registerCustom(j); lastEdited = j.id; },
    onDeleted: (id) => { unregisterCustom(id); if (levelName === id) loadLevel(names[0]); },
    onExit: exitEdit,
  });
  // Souris : le curseur devient une main au-dessus de ce qu'on peut toucher (robots du bandeau, imprimantes), sinon une main ouverte (glisser)
  canvas.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse" || e.buttons) return;
    if (mode === "edit") { canvas.style.cursor = "crosshair"; return; }
    const s = toScreen(e.clientX, e.clientY);
    if (menuOpen) {                                              // survol d'une carte : elle s'allume (comme avec les flèches)
      const h = renderer.hitMenu(s.x, s.y);
      const hot = h ? (h.type === "level" || h.type === "edit" ? h.index : ["resume", "restart", "new", "import"].includes(h.type) ? h.type : null) : null;
      if (hot !== menuHot && h) { menuHot = hot; syncMenu(); }
      canvas.style.cursor = h ? "pointer" : "default";
      return;
    }
    const hot = renderer.hitPrinter(level, state, s.x, s.y) >= 0 || !!renderer.hitWin(state, s.x, s.y);
    canvas.style.cursor = hot ? "pointer" : state.phase === "WON" ? "default" : "grab";
  });
  // Un geste qui COMMENCE dans un contexte (jeu, menu, éditeur, victoire) ne doit jamais AGIR dans un autre : par exemple le doigt posé sur
  // « QUITTER » dans l'éditeur est relevé alors que le menu des niveaux est déjà ouvert : sans cette garde, ce relâchement serait pris
  // pour un toucher sur la carte du menu qui se trouve là, et lancerait un niveau par erreur.
  const contextKey = () => mode + ":" + menuOpen + ":" + (state && state.phase === "WON");
  let downContext = null;
  canvas.addEventListener("pointerdown", () => { downContext = contextKey(); }, true);
  const sameContext = () => downContext === contextKey();
  createGestures(canvas, {
    toScreen,
    now: () => (win.performance && win.performance.now ? win.performance.now() : Date.now()),
    onBegin: () => { if (!menuOpen && mode !== "edit" && sameContext()) renderer.view.begin(); },
    onPan: (dx, dy) => { if (!menuOpen && mode !== "edit" && sameContext()) renderer.view.pan(dx, dy); },
    onPinch: (f, ax, ay) => { if (!menuOpen && mode !== "edit" && sameContext()) renderer.view.pinch(f, ax, ay); },
    onEnd: () => { if (!menuOpen && mode !== "edit" && sameContext()) { renderer.view.end(); rememberZoom(); } },
    onDoubleTap: () => { if (!menuOpen && mode !== "edit" && sameContext()) renderer.view.recenter(); },
    // Un toucher bref sur une icône du bandeau du haut CHOISIT ce corps (consommé : ce n'est pas un double-toucher).
    onTap: (x, y) => {
      if (mode === "edit") return true;                                                    // l'éditeur a ses propres gestes (src/platform/editorSession.js)
      if (!sameContext()) return true;                                                     // le geste a commencé ailleurs (autre mode) : on l'ignore
      if (menuOpen) { menuAction(renderer.hitMenu(x, y)); return true; }                  // l'écran de sélection absorbe tous les touchers
      const w = renderer.hitWin(state, x, y);
      if (w) {                                                                             // écran de victoire
        if (w === "next") { if (!nextLevel()) openMenu(); } else if (w === "replay") loadLevel(levelName); else openMenu();
        return true;
      }
      if (state.phase === "WON") return true;
      // un bouton "IMPRIMER À" ou une imprimante dans le monde : on choisit OÙ imprimer le prochain robot
      const p = renderer.hitPrinter(level, state, x, y);
      if (p >= 0 && p <= 4) { choosePrinter(p); return true; }
      return false;
    },
  });
  /** Choisit l'imprimante où sera réimprimé le prochain robot (toucher dans le monde ou sur la mini-carte ; stations : dans le monde seulement). */
  function choosePrinter(p) {
    if (level.stations) { touchStation(p); return; }             // STATIONS : l'ancien choix d'imprimante est désactivé
    if (!printerUnlocked(state, p)) {                           // verrouillée : on le dit (sinon on croit que le toucher est perdu)
      renderer.toast("Imprimante " + (p + 1) + " verrouillée : atteignez d'abord son point de contrôle");
      audio.play([{ type: "uiDenied" }]);
    } else if (p === state.printer) {
      renderer.toast("Imprimante " + (p + 1) + " : déjà choisie");
    } else {
      input.press("printer" + p);                               // le moteur émet printerSelected -> message + son
    }
  }
  /**
   * Toucher une STATION (provisoire, avant l'interface : docs/MAQUETTE-STATIONS.md). Elle imprime si un seul corps est possible ;
   * sinon on explique pourquoi rien ne se passe (verrouillée, robot vivant, impression en cours, plus de stock, choix du corps).
   */
  /** @param {number} p station */
  function touchStation(p) {
    const v = stationView(state, level, p), name = "Station " + (p + 1);
    const deny = (msg) => { renderer.toast(msg); audio.play([{ type: "uiDenied" }]); };
    if (v.locked) return deny(name + " verrouillée : atteins son point de contrôle");
    if (v.alive) return renderer.toast(name + " : son robot est en vie");
    if (v.printing) return renderer.toast(name + " : impression en cours");
    const ok = v.bodies.filter((b) => b.stock > 0);
    if (!ok.length) return deny(name + " : plus aucune impression possible");
    if (ok.length === 1) { input.press("printer" + p); return; }   // le moteur lance l'impression du seul corps possible
    openBubble(p, byWeight(v.bodies));
  }
  /**
   * Ouvre la bulle de choix (px CSS) près de la station dans le monde, dans l'écran utile (sous la barre du haut, hors des encoches).
   */
  function openBubble(p, bodies) {
    if (!layoutInfo) return;
    const kx = layoutInfo.cssW / LOGICAL_W, ky = layoutInfo.cssH / LOGICAL_H, ins = readInsets();
    const a = renderer.stationAnchor(level, p, state);
    if (!a) return;
    const anchor = { x: layoutInfo.left + a.x * kx, top: layoutInfo.top + a.top * ky, bottom: layoutInfo.top + a.bottom * ky };
    const area = { left: ins.left, right: win.innerWidth - ins.right, top: ins.top + (mode === "edit" ? 0 : BAR_H), bottom: win.innerHeight - ins.bottom };
    bubble.open(p, bodies, anchor, area, win.devicePixelRatio || 1);
  }
  function layout() {
    bubble.close();                                                              // rotation / redimensionnement : la station a bougé à l'écran
    // La BARRE DU HAUT (pleine largeur) et les COMMANDES (dans les marges) sont HORS du plateau : le jeu se cale dans ce qui reste.
    // L'éditeur n'a pas de commandes : sa propre barre (boutons DOM, editorBar.js) remplace celle du jeu, le plateau se cale dessous.
    // UN SEUL calcul (computeScreenLayout) donne le rectangle du plateau ET celui de chaque bouton : ils ne peuvent pas se contredire.
    const barOn = mode !== "edit", showCtl = touchVisible && barOn, ins = readInsets();
    const ordered = !!(level && level.team && level.team.mode === "ORDERED");   // équipe en ordre imposé : la file remplace les boutons de corps
    screenLayout = computeScreenLayout(win.innerWidth, win.innerHeight, ins, { barH: barOn ? BAR_H : session ? session.barHeight() : 0, controls: showCtl, robots: level && (level.squad || level.stations) ? squadButtonCount(level) : ordered ? 0 : ((level && level.roster) || []).length, queue: ordered ? level.team.bodies.length : 0 });
    lost.place(screenLayout.board);
    if (showCtl) {
      controls.place(screenLayout);
      controls.paintIcons(screenLayout.btn, win.devicePixelRatio || 1);
    }
    bar.setVisible(barOn);
    bar.dock(showCtl ? screenLayout : null);                                     // repli : sans la place, compteurs et corps restent dans la barre
    bar.setMenuLabel(mode === "test" ? "ÉDITEUR" : "MENU");
    layoutInfo = screenLayout.board;
    const bs = backingSize(layoutInfo, win.devicePixelRatio || 1);
    canvas.width = bs.width;
    canvas.height = bs.height;
    canvas.style.width = layoutInfo.cssW + "px";
    renderer.setPxPerDp(LOGICAL_W / layoutInfo.cssW);                           // BOUCLES : minuteur d'enregistrement à taille fixe en dp
    canvas.style.height = layoutInfo.cssH + "px";
    canvas.style.left = layoutInfo.left + "px";
    canvas.style.top = layoutInfo.top + "px";
  }
  win.addEventListener("resize", layout);
  win.addEventListener("orientationchange", layout);
  layout();
  layoutReady = true;

  if (opts.startInMenu && !(wanted && levels[wanted[1]])) openMenu();

  // --- boucle ---
  function step() {
    events = [];
    // menu, éditeur, bulle de choix ou BULLE D'AIDE ouverte : le jeu est en PAUSE (on vide quand même les appuis mémorisés)
    if (menuOpen || mode === "edit" || bubble.isOpen() || hints.isOpen()) { input.mask(); return; }
    const mask = input.mask() | pickBits();
    if (mode === "test" && state.phase !== "WON") testRec.push(mask);          // on ENREGISTRE la partie : si elle gagne, ce sera la solution du niveau
    stepGame(state, level, mask, events);
    if (mode === "test") { if (events.some((e) => e.type === "levelWon")) finishTest(); else { renderer.consume(events); audio.play(events); } return; }
    if (events.some((e) => e.type === "levelWon")) {             // victoire : on note le score, le renderer le sait pour l'afficher
      const record = save.markDone(level.id, state.deaths, state.tick);
      renderer.setWinInfo({ hasNext: levelIndex() + 1 < names.length, record, best: save.best(level.id) });
    }
    renderer.consume(events);
    audio.play(events);
    // Retour haptique à la mort (téléphone) : une courte vibration.
    if (win.navigator && win.navigator.vibrate && events.some((e) => e.type === "robotDied")) win.navigator.vibrate(30);
  }
  function render(now) {
    // Le renderer dessine en coordonnées logiques 1280x720 : on met l'échelle à la surface réelle.
    ctx.setTransform(canvas.width / LOGICAL_W, 0, 0, canvas.height / LOGICAL_H, 0, 0);
    if (mode === "edit") { session.render(now); return; }
    renderer.draw(state, level, now);
    drawHints();
    controls.setDieVisible(!menuOpen && canSuicide(state));                       // le bouton de mort n'apparaît que lorsqu'il sert
    controls.setRecVisible(!!level.loops && !menuOpen && canSuicide(state));      // BOUCLES : REC seulement dans un niveau à loops, robot vivant
    controls.setDieRing(!!level.tether && !menuOpen && !!state.robot && !!(state.robot.hung || state.robot.swing));   // FIL : robot contrôlé suspendu ou qui se balance (V2b) : seul ⏻ agit
    controls.setRecProgress(level.loops && state.rec ? state.rec.t / level.loops.maxTicks : null);
    bar.update(state, level, win.devicePixelRatio || 1);
    lost.setVisible(state.phase === "LOST" && !menuOpen && mode !== "edit");
  }
  /** BULLES D'AIDE : grand panneau au centre du plateau, jeu en pause jusqu'à OK. */
  function drawHints() {
    if (menuOpen || mode === "edit" || !layoutInfo || !level.hints) { hints.hide(); return; }
    const L = layoutInfo;
    hints.update(level, state, { canOpen: state.phase === "PLAYING", touch: touchVisible, dpr: win.devicePixelRatio || 1, area: { left: L.left, top: L.top, right: L.left + L.cssW, bottom: L.top + L.cssH } });
  }
  let loop = null;
  doc.addEventListener("visibilitychange", () => { if (loop && !doc.hidden) loop.resetClock(); });

  return {
    /** Démarre la boucle. */
    start() {
      loop = startLoop({ step, render, raf: (cb) => win.requestAnimationFrame(cb), cancel: (id) => win.cancelAnimationFrame && win.cancelAnimationFrame(id) });
      return loop;
    },
    loadLevel,
    /** Écran de sélection : ouvrir/fermer, état (pour les tests et le débogage). */
    openMenu, closeMenu, isMenuOpen: () => menuOpen, nextLevel, playLevel, save,
    /** Éditeur de niveaux (pour les tests et le débogage) : mode courant ("play" | "edit" | "test"), session, niveaux perso. */
    getMode: () => mode, session, custom, modal, enterEdit, importFromLink, getNames: () => names.slice(), isCustom: (id) => customIds.has(id),
    audio, pause, bar, bubble, hints,
    /** Menu de pause ouvert ? (le bouton Retour d'Android le referme au lieu de proposer de quitter) */
    isPauseOpen: () => menuOpen && menuView === "hub",
    /** Message passager (affiché sous le bandeau). */
    toast: (t) => renderer.toast(t),
    getState: () => state,
    getLevel: () => level,
    getLayout: () => layoutInfo,
    /** Vue libre (explorer / zoomer) et caméra, exposées pour le débogage et les tests. */
    view: renderer.view,
    getCamera: () => renderer.getCamera(),
    getReserve: () => (touchVisible && mode !== "edit" ? controlsReserve(win.innerWidth, win.innerHeight) : { btn: 0, left: 0, right: 0 }),
    /** La mise en page complète (plateau, barre, groupes et boutons tactiles) : exposée pour les tests. */
    getScreenLayout: () => screenLayout,
    lost,
    input,
    controls,
  };
}
