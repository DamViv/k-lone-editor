// BUILDS (docs/ETUDE-EDITEUR.md §7.3, §9 choix 8) : construit l'APPLICATION et l'ÉDITEUR PC dans des dossiers temporaires
// (les vrais dist/ et dist-editor/ ne sont pas touchés), puis vérifie avec tools/check-dist.mjs :
//  - dist/ (APK) : rien de l'éditeur PC (ni editor.html, ni relais, ni code ?essai, ni clé de la page PC) ;
//  - dist-editor/ : une seule page index.html, sans relais ni code ?essai, chemins relatifs.
// Et le contrôle voit bien un défaut (dossiers fabriqués avec un élément interdit). Environ 2 s.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { checkApp, checkEditor, scanDir, MARKERS } from "../tools/check-dist.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "klone-build-"));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const buildInto = (configFile, outDir) => build({ root: ROOT, configFile: path.join(ROOT, configFile), logLevel: "silent", build: { outDir, emptyOutDir: true } });

test("build de l'APPLICATION (dist/) : aucun élément de l'éditeur PC", async () => {
  const out = path.join(TMP, "dist");
  await buildInto("vite.config.js", out);
  assert.deepEqual(checkApp(out), []);
  const files = scanDir(out).map((f) => f.rel);
  assert.ok(files.includes("index.html"));
  assert.ok(files.every((f) => f === "index.html" || f.startsWith("assets/")), files.join(", "));
});

test("build de l'ÉDITEUR PC (dist-editor/) : une seule page index.html, sans relais ni code ?essai, chemins relatifs", async () => {
  const out = path.join(TMP, "dist-editor");
  await buildInto("vite.editor.config.js", out);
  assert.deepEqual(checkEditor(out), []);
  assert.deepEqual(scanDir(out).map((f) => f.rel), ["index.html"]);
  const page = fs.readFileSync(path.join(out, "index.html"), "utf8");
  assert.ok(page.includes(MARKERS.editorKey), "c'est bien l'éditeur (clé de la page PC présente)");
  assert.ok(!/(src|href)="\//.test(page), "aucun chemin absolu (la page marche sous /k-lone/ ou depuis le disque)");
  assert.ok(!/<script[^>]+src=/.test(page), "script intégré : un module externe ne se charge pas depuis file://");
});

test("le contrôle voit les défauts : éditeur dans l'APK, relais ou ?essai dans l'éditeur construit, page absente", () => {
  const mk = (name, entries) => { const d = path.join(TMP, name); for (const [f, t] of entries) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), t); } return d; };
  assert.deepEqual(checkApp(mk("app-ok", [["index.html", "<html>"], ["assets/a.js", "jeu"]])), []);
  assert.equal(checkApp(mk("app-editor-html", [["index.html", "x"], ["editor.html", "x"]])).length, 1);
  assert.equal(checkApp(mk("app-editor-dir", [["index.html", "x"], ["editor/main.js", "x"]])).length, 1);
  for (const [k, s] of Object.entries(MARKERS)) assert.equal(checkApp(mk(`app-${k}`, [["index.html", "x"], ["assets/a.js", `var u="${s}";`]])).length, 1, k);
  assert.deepEqual(checkEditor(mk("ed-ok", [["index.html", MARKERS.editorKey]])), []);
  assert.equal(checkEditor(mk("ed-relay", [["index.html", "/" + MARKERS.relay + "/save"]])).length, 1);
  assert.equal(checkEditor(mk("ed-essai", [["index.html", MARKERS.essai]])).length, 1);
  assert.equal(checkEditor(mk("ed-noindex", [["editor.html", "x"]])).length, 1);
  assert.equal(checkApp(path.join(TMP, "absent")).length, 1);
});
