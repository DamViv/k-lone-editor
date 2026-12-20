// FRONTIÈRE entre le jeu (APK) et l'éditeur PC (docs/ETUDE-EDITEUR.md §7.2, §7.3), sans build (rapide) :
//  - aucun fichier de src/ n'importe editor/ ni tools/ ;
//  - le cœur commun src/editor/core/ est pur (n'importe que src/core et lui-même, aucun DOM) ;
//  - vite.config.js : seule entrée index.html, relais en développement seulement ; vite.editor.config.js : editor.html,
//    base relative, dist-editor/, aucun relais.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfigFromFile } from "vite";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const at = (...p) => path.join(ROOT, ...p);

function jsFiles(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...jsFiles(p));
    else if (/\.(m?js)$/.test(e.name)) out.push(p);
  }
  return out;
}
/** Imports relatifs d'un fichier (statiques, dynamiques, export … from), résolus en chemins absolus. */
function importsOf(file) { return importsIn(fs.readFileSync(file, "utf8"), path.dirname(file)); }
/** Imports relatifs d'un texte source situé dans le dossier `dir`, résolus en chemins absolus. */
function importsIn(src, dir) {
  const out = [];
  for (const m of src.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["']([^"']+)["']/g)) if (m[1].startsWith(".")) out.push(path.resolve(dir, m[1]));
  return out;
}
const inside = (p, dir) => { const r = path.relative(dir, p); return !!r && !r.startsWith("..") && !path.isAbsolute(r); };

test("aucun fichier de src/ n'importe editor/ (éditeur PC) ni tools/ : l'APK ne peut pas les embarquer", () => {
  const bad = [];
  for (const f of jsFiles(at("src"))) for (const i of importsOf(f)) if (inside(i, at("editor")) || inside(i, at("tools"))) bad.push(`${path.relative(ROOT, f)} → ${path.relative(ROOT, i)}`);
  assert.deepEqual(bad, []);
  // Le test voit le défaut : un import vers editor/ est bien reconnu. Sonde EN MÉMOIRE, comme si elle était dans src/editor/core/
  // (20/12/2026 : plus de fichier écrit dans le dépôt, qu'une autre suite lancée en même temps pouvait voir ou effacer)
  assert.ok(importsIn('import "../../../editor/main.js";\n', at("src", "editor", "core")).some((i) => inside(i, at("editor"))));
});

test("cœur commun src/editor/core/ : pur (n'importe que src/core et lui-même ; ni DOM, ni temps réel, ni hasard)", () => {
  for (const f of jsFiles(at("src", "editor", "core"))) {
    for (const i of importsOf(f)) assert.ok(inside(i, at("src", "core")) || inside(i, at("src", "editor", "core")), `${path.relative(ROOT, f)} importe ${path.relative(ROOT, i)}`);
    const code = fs.readFileSync(f, "utf8").replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const w of ["document", "window", "localStorage", "navigator", "fetch(", "Date.now", "Math.random", "performance."]) assert.ok(!code.includes(w), `${path.relative(ROOT, f)} utilise ${w}`);
  }
});

test("vite.config.js (APPLICATION) : aucune entrée autre que index.html, relais en développement seulement", async () => {
  const { config } = await loadConfigFromFile({ command: "build", mode: "production" }, at("vite.config.js"), ROOT, "silent");
  assert.equal(config.base, "./");
  assert.equal(config.build.outDir, "dist");
  assert.equal(config.build.rollupOptions, undefined, "aucune entrée déclarée : Vite ne construit que index.html");
  const relay = (config.plugins || []).flat().filter((p) => p && p.name === "k-lone-editor-relay");
  assert.equal(relay.length, 1);
  assert.equal(relay[0].apply, "serve", "le relais n'est jamais appliqué au build");
});

test("vite.editor.config.js (ÉDITEUR PC) : editor.html, base relative, dist-editor/, aucun relais", async () => {
  const { config } = await loadConfigFromFile({ command: "build", mode: "production" }, at("vite.editor.config.js"), ROOT, "silent");
  assert.equal(config.base, "./");
  assert.equal(config.build.outDir, "dist-editor");
  assert.equal(config.build.rollupOptions.input, "editor.html");
  assert.ok(!(config.plugins || []).flat().some((p) => p && p.name === "k-lone-editor-relay"));
  assert.ok(fs.readFileSync(at(".gitignore"), "utf8").split(/\r?\n/).includes("dist-editor/"), "dist-editor/ ignoré par git");
});

test("l'éditeur PC charge le relais seulement sous import.meta.env.DEV (disparaît du build)", () => {
  const main = fs.readFileSync(at("editor", "main.js"), "utf8");
  assert.match(main, /if \(import\.meta\.env\.DEV\) relay = await import\("\.\/relay-client\.js"\);/);
  assert.equal(main.match(/relay-client/g).length, 2, "un seul import du client (et la mention en commentaire)");
});

test("levels/perso/ : hors du jeu publié (le jeu n'embarque que levels/*-NN.json, sans sous-dossiers)", () => {
  const m = fs.readFileSync(at("src", "platform", "main.js"), "utf8");
  assert.ok(m.includes('import.meta.glob("../../levels/*-[0-9][0-9].json"'));
  assert.ok(fs.existsSync(at("levels", "perso")));
});
