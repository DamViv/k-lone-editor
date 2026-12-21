// Copie d'un fichier source avec UN défaut réintroduit, posée à côté de l'original (mêmes imports relatifs), chargée puis effacée.
import fs from "node:fs";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/**
 * @param {string} rel Chemin depuis la racine du dépôt (ex. "editor/view.js").
 * @param {[string, string][]} patches [texte actuel (présent UNE fois), texte du défaut]
 * @returns {Promise<Object>} le module avec le défaut
 */
export async function srcMutant(rel, patches) {
  const src = fileURLToPath(new URL("../../" + rel, import.meta.url));
  let text = fs.readFileSync(src, "utf8");
  for (const [from, to] of patches) {
    assert.equal(text.split(from).length, 2, `${rel} : le texte à muter existe une fois : ${from.slice(0, 60)}`);
    text = text.replace(from, to);
  }
  // à côté de l'original seulement s'il a des imports relatifs (sinon dans le dossier temporaire : rien dans le dépôt pendant les autres tests)
  const tag = `.mutant-${process.pid}-${Math.random().toString(36).slice(2, 8)}.js`;
  const tmp = /from\s+["']\.\.?\//.test(text) ? src.replace(/\.js$/, tag) : path.join(os.tmpdir(), path.basename(src).replace(/\.js$/, tag));
  fs.writeFileSync(tmp, text);
  try { return await import(pathToFileURL(tmp).href); } finally { fs.rmSync(tmp, { force: true }); }
}
