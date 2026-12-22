// PLATEFORME NATIVE (Android, via Capacitor) : sauvegarde dans Preferences, bouton Retour, mise en pause en arrière-plan.
// Tout est INJECTÉ (window, plugins, application) : aucun import de Capacitor ici. Testable sous Node ; dans le navigateur, rien de tout cela ne s'active.

import { isLevelLink } from "../editor/core/share.js";

/** Les clés de sauvegarde du jeu (progression, niveaux perso). Preferences ne sait pas « tout lister » de façon synchrone : on les charge par leur nom. */
// Clés HISTORIQUES (du temps où le jeu s'appelait autrement) : ne jamais les renommer, les sauvegardes existantes seraient perdues.
// (+ neon-sacrifice:zoom:v1 : le cran de zoom des niveaux à vue fixe ; sans elle dans cette liste, le réglage serait perdu à la fermeture)
export const SAVE_KEYS = Object.freeze(["neon-sacrifice:v1", "neon-sacrifice:custom:v1", "neon-sacrifice:zoom:v1"]);

/** Sommes-nous dans l'application Android (et non dans un navigateur) ? */
export function isNativePlatform(win) {
  try { return !!(win && win.Capacitor && typeof win.Capacitor.isNativePlatform === "function" && win.Capacitor.isNativePlatform()); } catch (_) { return false; }
}

/**
 * Stockage clé/valeur SYNCHRONE (l'interface que save.js et custom.js attendent) adossé au plugin Preferences, qui est asynchrone :
 * tout est chargé en mémoire au démarrage (`await load()`), les lectures sont instantanées, et chaque écriture est envoyée à Preferences
 * DANS L'ORDRE (une file) : la dernière valeur écrite est toujours celle qui reste.
 * @param {{get:(o:{key:string})=>Promise<{value:string|null}>, set:(o:{key:string,value:string})=>Promise<void>, remove?:(o:{key:string})=>Promise<void>}} prefs plugin Preferences
 * @param {{keys?:string[], fallback?:{getItem:(k:string)=>string|null}|null}} [opts]
 *   fallback : ancien stockage (localStorage) dont on RECOPIE une clé si Preferences ne l'a pas encore (migration unique).
 */
export function createNativeStore(prefs, { keys = SAVE_KEYS, fallback = null } = {}) {
  const mem = new Map();
  let chain = Promise.resolve(), errors = 0;
  const enqueue = (job) => { chain = chain.then(job).catch(() => { errors++; }); };
  const write = (k, v) => enqueue(() => prefs.set({ key: k, value: v }));
  return {
    /** À attendre AVANT de créer l'application : charge les clés (une clé illisible est simplement absente). */
    async load() {
      for (const k of keys) {
        try {
          const r = await prefs.get({ key: k });
          if (r && typeof r.value === "string") { mem.set(k, r.value); continue; }
          const old = fallback && fallback.getItem(k);                         // premier lancement avec des données d'avant : on les reprend
          if (typeof old === "string") { mem.set(k, old); write(k, old); }
        } catch (_) { errors++; }
      }
    },
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem(k, v) { const s = String(v); mem.set(k, s); write(k, s); },
    removeItem(k) { mem.delete(k); if (prefs.remove) enqueue(() => prefs.remove({ key: k })); },
    /** Promesse résolue quand toutes les écritures déjà demandées sont terminées (à attendre avant que l'appli passe en arrière-plan). */
    flush: () => chain,
    /** Nombre d'opérations Preferences qui ont échoué (pour le débogage). */
    errorCount: () => errors,
  };
}

/**
 * Le bouton RETOUR d'Android. Dans un niveau, il ouvre le menu (= pause) ; dans le menu du jeu, un 1er appui prévient, un 2e appui rapide quitte ;
 * ailleurs (éditeur, test, fenêtres), il agit comme la touche Échap. Renvoie ce qui a été fait : "exit" | "ask" | "escape".
 */
export function createBackHandler({ app, pressEscape, toast, exit, now = () => Date.now(), quitWindowMs = 2000 }) {
  let askedAt = -Infinity;
  return function onBack() {
    if (app.getMode() === "play" && app.isMenuOpen() && !(app.isPauseOpen && app.isPauseOpen())) {            // écran des niveaux : 1er appui prévient, 2e quitte (le menu de pause, lui, se referme)
      if (now() - askedAt <= quitWindowMs) { exit(); return "exit"; }
      askedAt = now();
      toast("Appuyez encore sur Retour pour quitter");
      return "ask";
    }
    pressEscape();
    return "escape";
  };
}

/** L'application passe en arrière-plan : on termine les écritures, et le jeu se met en PAUSE (menu ouvert) pour qu'on ne retrouve pas son robot mort. */
export function createPauseHandler({ app, store }) {
  return function onPause() {
    if (store && store.flush) store.flush();
    if (app.getMode() === "play" && !app.isMenuOpen()) app.openMenu();
  };
}

/**
 * LIEN D'IMPORT (klone://import?…, QR code de l'éditeur PC) reçu par Android : transmis à l'application, qui le lit,
 * le valide et demande confirmation (app.importFromLink). Tout autre lien est ignoré. Un même lien reçu deux fois en
 * moins de `sameWindowMs` (lancement par le lien : getLaunchUrl ET appUrlOpen) n'est traité qu'une fois ; rescanné
 * plus tard, il est traité de nouveau.
 * @param {{app:{importFromLink:(url:string)=>Promise<string>}, now?:()=>number, sameWindowMs?:number}} deps
 * @returns {(url:unknown)=>Promise<string>|null}
 */
export function createLinkHandler({ app, now = () => Date.now(), sameWindowMs = 5000 }) {
  let last = null, lastAt = -Infinity;
  return function onLink(url) {
    if (!isLevelLink(url)) return null;
    if (url === last && now() - lastAt <= sameWindowMs) return null;
    last = url; lastAt = now();
    return app.importFromLink(url);
  };
}

/**
 * Branche tout ce qui est propre à Android sur l'application déjà créée.
 * @param {any} win window
 * @param {{App:{addListener:Function, exitApp:Function}}} plugins
 * @param {ReturnType<import("./app.js").createApp>} app
 * @param {ReturnType<typeof createNativeStore>} store
 */
export function installNative(win, plugins, app, store) {
  const pressEscape = () => { for (const type of ["keydown", "keyup"]) win.dispatchEvent(new win.KeyboardEvent(type, { code: "Escape", key: "Escape" })); };
  const back = createBackHandler({ app, pressEscape, toast: (t) => app.toast(t), exit: () => plugins.App.exitApp() });
  const pause = createPauseHandler({ app, store });
  plugins.App.addListener("backButton", () => { back(); });
  plugins.App.addListener("pause", pause);
  plugins.App.addListener("appStateChange", (s) => { if (s && s.isActive === false) pause(); });
  const link = createLinkHandler({ app });
  plugins.App.addListener("appUrlOpen", (e) => { link(e && e.url); });                    // appli déjà ouverte
  if (plugins.App.getLaunchUrl) plugins.App.getLaunchUrl().then((r) => { link(r && r.url); }, () => {});   // appli lancée par le lien
  return { back, pause, link };
}
