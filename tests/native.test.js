// PLATEFORME NATIVE (Android / Capacitor) : sauvegarde Preferences, bouton Retour, pause, démarrage. Tout est injecté : aucune dépendance à Capacitor.
import test from "node:test";
import assert from "node:assert/strict";
import { SAVE_KEYS, isNativePlatform, createNativeStore, createBackHandler, createPauseHandler, installNative } from "../src/platform/native.js";
import { boot } from "../src/platform/boot.js";
import { createSave } from "../src/platform/save.js";
import { createCustomStore, newCustomId } from "../src/platform/custom.js";
import { newLevelDoc } from "../src/editor/model.js";
import { createZoomPref, ZOOM_KEY } from "../src/platform/zoompref.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Faux plugin Preferences : une « base » en mémoire, avec latence réglable. */
function fakePrefs(initial = {}, { delay = () => 0, failOn = () => false } = {}) {
  const db = { ...initial }, log = [];
  return {
    db, log,
    async get({ key }) { await sleep(delay("get", key)); if (failOn("get", key)) throw new Error("illisible"); return { value: key in db ? db[key] : null }; },
    async set({ key, value }) { log.push(["set", key]); await sleep(delay("set", key, value)); if (failOn("set", key)) throw new Error("disque plein"); db[key] = value; },
    async remove({ key }) { delete db[key]; },
  };
}

test("isNativePlatform : vrai seulement dans l'application, jamais dans un navigateur, jamais d'exception", () => {
  assert.equal(isNativePlatform({ Capacitor: { isNativePlatform: () => true } }), true);
  assert.equal(isNativePlatform({ Capacitor: { isNativePlatform: () => false } }), false);
  assert.equal(isNativePlatform({}), false); assert.equal(isNativePlatform(null), false); assert.equal(isNativePlatform(undefined), false);
  assert.equal(isNativePlatform({ Capacitor: {} }), false);
  assert.equal(isNativePlatform({ Capacitor: { isNativePlatform() { throw new Error("boum"); } } }), false);
});

test("stockage natif : charge Preferences en mémoire, puis lit SYNCHRONE ; une clé absente vaut null", async () => {
  const prefs = fakePrefs({ [SAVE_KEYS[0]]: '{"done":{"mvp-01":{"deaths":2,"ticks":99}},"last":"mvp-01"}' }, { delay: () => 5 });
  const s = createNativeStore(prefs);
  assert.equal(s.getItem(SAVE_KEYS[0]), null, "pas encore chargé");
  await s.load();
  assert.equal(s.getItem(SAVE_KEYS[0]), prefs.db[SAVE_KEYS[0]]);
  assert.equal(s.getItem(SAVE_KEYS[1]), null); assert.equal(s.getItem("autre"), null);
});

test("stockage natif : les écritures partent à Preferences DANS L'ORDRE (la dernière valeur gagne, même si la 1re est lente)", async () => {
  const prefs = fakePrefs({}, { delay: (op, k, v) => (v === "première" ? 30 : 1) });
  const s = createNativeStore(prefs); await s.load();
  s.setItem(SAVE_KEYS[0], "première"); s.setItem(SAVE_KEYS[0], "seconde");
  assert.equal(s.getItem(SAVE_KEYS[0]), "seconde", "la lecture est immédiate");
  await s.flush();
  assert.equal(prefs.db[SAVE_KEYS[0]], "seconde", "et c'est elle qui reste sur le disque");
  assert.deepEqual(prefs.log.map((l) => l[1]), [SAVE_KEYS[0], SAVE_KEYS[0]]);
  s.setItem(SAVE_KEYS[1], 42); await s.flush(); assert.equal(prefs.db[SAVE_KEYS[1]], "42", "converti en texte");
  s.removeItem(SAVE_KEYS[1]); await s.flush(); assert.equal(s.getItem(SAVE_KEYS[1]), null); assert.equal(SAVE_KEYS[1] in prefs.db, false);
});

test("stockage natif : jamais de plantage (lecture ou écriture refusée) ; les erreurs sont comptées ; l'écriture suivante repart", async () => {
  let broken = true;
  const prefs = fakePrefs({ [SAVE_KEYS[1]]: "ok" }, { failOn: (op, k) => broken && (op === "set" || k === SAVE_KEYS[0]) });
  const s = createNativeStore(prefs);
  await s.load();
  assert.equal(s.getItem(SAVE_KEYS[0]), null, "illisible : absent, pas d'exception"); assert.equal(s.getItem(SAVE_KEYS[1]), "ok");
  s.setItem(SAVE_KEYS[0], "a"); await s.flush();
  assert.ok(s.errorCount() >= 2); assert.equal(s.getItem(SAVE_KEYS[0]), "a", "la mémoire garde la valeur : la partie en cours n'est pas perdue");
  broken = false; s.setItem(SAVE_KEYS[0], "b"); await s.flush(); assert.equal(prefs.db[SAVE_KEYS[0]], "b");
});

test("stockage natif : une ancienne sauvegarde localStorage est RECOPIÉE une seule fois dans Preferences", async () => {
  const old = { getItem: (k) => (k === SAVE_KEYS[0] ? "ancienne" : null) };
  const prefs = fakePrefs(); const s = createNativeStore(prefs, { fallback: old });
  await s.load(); await s.flush();
  assert.equal(s.getItem(SAVE_KEYS[0]), "ancienne"); assert.equal(prefs.db[SAVE_KEYS[0]], "ancienne"); assert.equal(s.getItem(SAVE_KEYS[1]), null);
  const prefs2 = fakePrefs({ [SAVE_KEYS[0]]: "nouvelle" }); const s2 = createNativeStore(prefs2, { fallback: old });
  await s2.load(); assert.equal(s2.getItem(SAVE_KEYS[0]), "nouvelle", "Preferences prime sur l'ancien stockage");
});

test("les clés de sauvegarde listées sont bien celles que le jeu utilise (progression, niveaux perso ET zoom des niveaux à vue fixe)", async () => {
  const prefs = fakePrefs(); const s = createNativeStore(prefs); await s.load();
  createSave(s).markDone("mvp-01", 1, 100);
  const c = createCustomStore(s); c.put(newLevelDoc(newCustomId([]), "Ma tour"));
  createZoomPref(s).write(2);
  await s.flush();
  for (const k of SAVE_KEYS) assert.ok(typeof prefs.db[k] === "string", "Preferences contient " + k);
  assert.equal(Object.keys(prefs.db).length, SAVE_KEYS.length, "et rien d'autre : aucune clé oubliée dans SAVE_KEYS");
  const s2 = createNativeStore(prefs); await s2.load();                                   // « redémarrage de l'appli »
  assert.equal(createSave(s2).isDone("mvp-01"), true); assert.equal(createCustomStore(s2).count(), 1);
  assert.equal(createZoomPref(s2).read(), 2, "le cran de zoom survit au redémarrage (clé enregistrée dans Preferences)");
});

test("bouton Retour : dans un niveau il agit comme Échap ; dans le menu du jeu : 1er appui prévient, 2e appui rapide quitte, appui tardif re-prévient", () => {
  const ui = { mode: "play", menu: false }, calls = [];
  let t = 0;
  const back = createBackHandler({ app: { getMode: () => ui.mode, isMenuOpen: () => ui.menu }, pressEscape: () => calls.push("esc"), toast: (m) => calls.push("toast:" + m), exit: () => calls.push("exit"), now: () => t });
  assert.equal(back(), "escape"); ui.menu = true;
  assert.equal(back(), "ask"); assert.ok(calls.some((c) => /^toast:.*Retour.*quitter/.test(c)));
  t = 1500; assert.equal(back(), "exit"); assert.equal(calls.at(-1), "exit");
  t = 10000; ui.menu = true; assert.equal(back(), "ask", "trop tard : on re-prévient");
  t = 13000; assert.equal(back(), "ask", "2 s dépassées : on prévient encore");
  ui.mode = "edit"; ui.menu = false; assert.equal(back(), "escape", "éditeur : Échap");
  ui.mode = "test"; assert.equal(back(), "escape", "test : Échap");
  ui.mode = "edit"; ui.menu = true; assert.equal(back(), "escape", "dans l'éditeur, jamais de sortie de l'appli par Retour");
});

test("pause : le jeu s'arrête (menu ouvert) en passant en arrière-plan, uniquement s'il tournait ; les écritures sont terminées", () => {
  const log = []; const ui = { mode: "play", menu: false };
  const app = { getMode: () => ui.mode, isMenuOpen: () => ui.menu, openMenu: () => { ui.menu = true; log.push("menu"); } };
  const pause = createPauseHandler({ app, store: { flush: () => log.push("flush") } });
  pause(); assert.deepEqual(log, ["flush", "menu"]);
  log.length = 0; pause(); assert.deepEqual(log, ["flush"], "menu déjà ouvert : rien de plus");
  log.length = 0; ui.menu = false; ui.mode = "edit"; pause(); assert.deepEqual(log, ["flush"], "l'éditeur n'est pas interrompu");
  assert.doesNotThrow(() => createPauseHandler({ app, store: null })());
});

class FakeWin extends EventTarget { constructor() { super(); this.KeyboardEvent = class extends Event { constructor(t, o = {}) { super(t); Object.assign(this, o); } }; } }

test("installNative : branche Retour, pause et passage en arrière-plan ; Retour envoie bien Échap à la page", () => {
  const win = new FakeWin(), handlers = {}, sent = [], exits = [];
  win.addEventListener("keydown", (e) => sent.push(e.code));
  const plugins = { App: { addListener: (n, f) => { handlers[n] = f; }, exitApp: () => exits.push(1) } };
  const ui = { mode: "play", menu: false, toasts: [] };
  const app = { getMode: () => ui.mode, isMenuOpen: () => ui.menu, openMenu: () => { ui.menu = true; }, toast: (t) => ui.toasts.push(t) };
  installNative(win, plugins, app, { flush: () => {} });
  assert.deepEqual(Object.keys(handlers).sort(), ["appStateChange", "appUrlOpen", "backButton", "pause"]);
  handlers.backButton({ canGoBack: false }); assert.deepEqual(sent, ["Escape"]);
  handlers.appStateChange({ isActive: true }); assert.equal(ui.menu, false, "retour au premier plan : rien");
  handlers.appStateChange({ isActive: false }); assert.equal(ui.menu, true, "arrière-plan : pause");
  handlers.backButton({}); assert.equal(ui.toasts.length, 1, "menu ouvert : avertissement");
  handlers.backButton({}); assert.deepEqual(exits, [1], "2e appui : on quitte");
  ui.menu = false; handlers.pause(); assert.equal(ui.menu, true);
});

test("démarrage navigateur : pas de plugin, stockage par défaut (localStorage), aucune écoute native", async () => {
  const seen = {}; const win = new FakeWin();
  const make = (env, byId, o) => { seen.opts = o; return { start() { seen.started = true; } }; };
  const r = await boot({ window: win, document: {} }, { a: {} }, { order: ["a"], registerPlugin: () => { throw new Error("ne doit pas être appelé"); }, createApp: make });
  assert.equal(r.native, false); assert.equal(seen.started, true); assert.equal("storage" in seen.opts, false, "pas de stockage imposé : le défaut du navigateur");
  assert.equal(seen.opts.startInMenu, true); assert.equal(win.__app, r.app);
  const r2 = await boot({ window: new FakeWin(), document: {} }, {}, { order: [], createApp: make });
  assert.equal(r2.native, false, "sans registerPlugin : navigateur");
});

test("démarrage Android : la sauvegarde est CHARGÉE AVANT la création de l'appli, qui reçoit le stockage natif ; Retour et pause sont branchés", async () => {
  const win = new FakeWin(); win.Capacitor = { isNativePlatform: () => true };
  const order = [], handlers = {};
  const prefs = fakePrefs({ [SAVE_KEYS[0]]: '{"done":{"mvp-01":{"deaths":0,"ticks":50}},"last":"mvp-01"}' }, { delay: () => 10 });
  const origGet = prefs.get; prefs.get = async (o) => { const r = await origGet(o); order.push("get"); return r; };
  const registerPlugin = (name) => (name === "Preferences" ? prefs : { addListener: (n, f) => { handlers[n] = f; }, exitApp() {} });
  let received;
  const make = (env, byId, o) => { order.push("createApp"); received = o; return { start() { order.push("start"); }, getMode: () => "play", isMenuOpen: () => false, openMenu() {}, toast() {} }; };
  const r = await boot({ window: win, document: {} }, {}, { order: ["mvp-01"], registerPlugin, createApp: make });
  assert.equal(r.native, true);
  assert.deepEqual(order.filter((x) => x !== "get").slice(0, 2), ["createApp", "start"]);
  assert.ok(order.indexOf("createApp") > order.lastIndexOf("get"), "toutes les lectures Preferences sont finies avant createApp : " + order.join(","));
  assert.equal(createSave(received.storage).isDone("mvp-01"), true, "l'appli voit la progression sauvegardée dès son premier dessin");
  assert.deepEqual(Object.keys(handlers).sort(), ["appStateChange", "appUrlOpen", "backButton", "pause"]);
});

test("bouton Retour dans le MENU DE PAUSE : il le referme (Échap) au lieu de proposer de quitter ; dans l'écran des niveaux : 1er appui prévient, 2e quitte", () => {
  const ui = { mode: "play", menu: true, pause: true }, calls = []; let t = 0;
  const back = createBackHandler({ app: { getMode: () => ui.mode, isMenuOpen: () => ui.menu, isPauseOpen: () => ui.pause }, pressEscape: () => calls.push("esc"), toast: (m) => calls.push("toast"), exit: () => calls.push("exit"), now: () => t });
  assert.equal(back(), "escape"); assert.deepEqual(calls, ["esc"]);
  ui.pause = false;                                                            // écran des niveaux
  assert.equal(back(), "ask"); t = 800; assert.equal(back(), "exit");
});

test("démarrage Android : l'application reçoit une action QUITTER qui ferme l'application ; dans un navigateur il n'y en a pas", async () => {
  const exits = [], seen = {};
  const win = new FakeWin(); win.Capacitor = { isNativePlatform: () => true };
  const registerPlugin = (n) => (n === "Preferences" ? fakePrefs() : { addListener() {}, exitApp: () => exits.push(1) });
  const make = (env, byId, o) => { seen.opts = o; return { start() {}, getMode: () => "play", isMenuOpen: () => false, openMenu() {}, toast() {} }; };
  await boot({ window: win, document: {} }, {}, { order: [], registerPlugin, createApp: make });
  assert.equal(typeof seen.opts.onQuit, "function"); seen.opts.onQuit(); assert.deepEqual(exits, [1]);
  await boot({ window: new FakeWin(), document: {} }, {}, { order: [], createApp: make });
  assert.equal("onQuit" in seen.opts, false, "navigateur : pas de QUITTER");
});
