// Moteur chargé depuis un dossier `core` : le vrai, ou une COPIE avec un défaut réintroduit (tests « le test voit-il le défaut ? »).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath, pathToFileURL } from "node:url";

export const CORE = fileURLToPath(new URL("../../src/core/", import.meta.url));
const DIRS = [];
let cleanup = false;

/**
 * Modules du moteur (loader, game, input, state, replay) chargés depuis `dir`.
 * @param {string} dir Dossier contenant les fichiers de src/core.
 * @returns {Promise<Object>}
 */
export async function engine(dir = CORE) {
  const u = (f) => pathToFileURL(path.join(dir, f)).href;
  const mods = await Promise.all(["loader.js", "game.js", "input.js", "state.js", "replay.js"].map((f) => import(u(f))));
  return Object.assign({}, ...mods);
}

/**
 * Copie de src/core avec des défauts : chaque [fichier, texte actuel, texte du défaut] doit exister UNE fois.
 * @param {string} name Nom du défaut (dossier temporaire, effacé à la fin des tests).
 * @param {string[][]} patches
 * @returns {Promise<Object>} moteur avec le défaut
 */
export async function mutant(name, patches) {
  if (!cleanup) { cleanup = true; test.after(() => { for (const d of DIRS) fs.rmSync(d, { recursive: true, force: true }); }); }
  const dir = path.join(os.tmpdir(), `klone-mutant-${process.pid}-${name}`);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.cpSync(CORE, dir, { recursive: true, filter: (p) => !/\.mutant-/.test(p) })   // (copies mutantes posées un instant par d'autres tests en parallèle);
  DIRS.push(dir);
  for (const [file, from, to] of patches) {
    const p = path.join(dir, file), src = fs.readFileSync(p, "utf8").replace(/\r\n/g, "\n");   // fins de ligne Windows
    assert.equal(src.split(from).length, 2, `défaut « ${name} » : motif absent ou multiple dans ${file} (le code a changé ?)`);
    fs.writeFileSync(p, src.replace(from, to));
  }
  return engine(dir);
}
