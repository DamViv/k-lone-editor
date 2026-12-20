// Démarrage du jeu : navigateur (localStorage) ou application Android (Preferences, bouton Retour, pause). Le point d'entrée (main.js) ne fait que fournir les pièces.
import { createApp } from "./app.js";
import { safeLocalStorage } from "./save.js";
import { isNativePlatform, createNativeStore, installNative } from "./native.js";

/**
 * @param {{window:any, document:any}} env
 * @param {Record<string,Object>} byId niveaux par id
 * @param {{order:string[], registerPlugin?:(name:string)=>any, createApp?:Function}} opts  registerPlugin : celui de @capacitor/core (sans lui, pas de natif) ; createApp : pour les tests
 */
export async function boot(env, byId, { order, registerPlugin, createApp: make = createApp }) {
  const win = env.window;
  let store = null, plugins = null;
  if (registerPlugin && isNativePlatform(win)) {
    plugins = { App: registerPlugin("App"), Preferences: registerPlugin("Preferences") };
    store = createNativeStore(plugins.Preferences, { fallback: safeLocalStorage(win) });
    await store.load();                                                    // la progression est lue AVANT que l'appli ne la demande
  }
  const app = make(env, byId, { order, startInMenu: true, ...(store ? { storage: store } : {}), ...(plugins ? { onQuit: () => plugins.App.exitApp() } : {}) });
  app.start();
  win.__app = app;                                                         // pratique pour déboguer
  if (plugins) installNative(win, plugins, app, store);
  return { app, store, native: !!plugins };
}
