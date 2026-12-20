// OUTIL DE DÉVELOPPEMENT : premier tick de divergence entre deux versions du moteur, sur l'ENSEMBLE DE RÉFÉRENCE.
// Politique de test du 13/12/2026 : cette preuve n'est exigée que pour relais-01, trio-01, party-01, pluie-01, pointes-01, essai-duo-01.
// Pour chaque niveau : rejoue la solution déclarée avec l'ANCIEN moteur (une révision git) et le moteur ACTUEL, compare le hash
// de l'état à chaque tick, et décrit le tick qui diverge (entrée, robot, carcasses proches, Nettoyeurs) pour qu'on puisse le relier
// à la règle modifiée. Ne modifie rien dans le dépôt (l'ancienne version est extraite dans un dossier temporaire, puis retirée).
//
// Usage : node tools/divergence.mjs <révision git> [id ...]      ex. node tools/divergence.mjs agent/equipe
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const REFERENCE_SET = ["relais-01", "trio-01", "party-01", "pluie-01", "pointes-01", "essai-duo-01"];
const [ref, ...ids] = process.argv.slice(2);
if (!ref) { console.error("usage : node tools/divergence.mjs <révision git> [id ...]"); process.exit(2); }
const levels = ids.length ? ids : REFERENCE_SET;
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, "$1")), "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "klone-ancien-"));
execFileSync("git", ["worktree", "add", "--detach", tmp, ref], { cwd: root, stdio: "ignore" });
try {
  const load = async (dir) => {
    const R = pathToFileURL(dir + path.sep).href;
    return { buildLevel: (await import(R + "src/core/loader.js")).buildLevel, ...(await import(R + "src/core/game.js")),
      hashState: (await import(R + "src/core/state.js")).hashState, unrle: (await import(R + "src/core/replay.js")).unrle };
  };
  const OLD = await load(tmp), NEW = await load(root);
  const px = (u) => Math.round(u / 16);
  for (const id of levels) {
    const file = path.join(root, "levels", id + ".json");
    if (!fs.existsSync(file)) { console.log(`${id} : niveau absent`); continue; }
    const raw = JSON.parse(fs.readFileSync(file, "utf8")), inputs = NEW.unrle(raw.declaredSolution);
    const go = (M) => { const lv = M.buildLevel(raw), st = M.createGame(lv, []); return { lv, st }; };
    const a = go(OLD), b = go(NEW);
    let div = -1;
    for (let t = 0; t < inputs.length; t++) {
      const before = JSON.parse(JSON.stringify(a.st));
      OLD.stepGame(a.st, a.lv, inputs[t], []); NEW.stepGame(b.st, b.lv, inputs[t], []);
      if (OLD.hashState(a.st) !== NEW.hashState(b.st)) { div = t; a.before = before; break; }
    }
    if (div < 0) { console.log(`${id} : identique sur toute la solution (${inputs.length} ticks) ; fin : ${b.st.phase}`); continue; }
    for (let t = div + 1; t < inputs.length; t++) NEW.stepGame(b.st, b.lv, inputs[t], []);
    const s = a.before, r = s.robot;
    const near = r ? s.carcasses.filter((c) => Math.abs(c.x - r.x) < 16 * 80 && Math.abs(c.y - r.y) < 16 * 80).map((c) => `${c.chassis}@${px(c.x)},${px(c.y)}`) : [];
    console.log(`${id} : 1er état différent au tick ${div + 1} (entrée ${inputs[div]}) ; robot ${r ? `${r.chassis}@${px(r.x)},${px(r.y)}` : "absent"} ; ` +
      `carcasses proches [${near.join(" ")}] ; Nettoyeurs [${s.cleaners.map((c) => c.state).join(" ")}]${s.others ? ` ; en veille [${s.others.map((o) => `${o.chassis}@${px(o.x)},${px(o.y)}`).join(" ")}]` : ""} ; ` +
      `la solution actuelle finit : ${b.st.phase}`);
  }
} finally {
  execFileSync("git", ["worktree", "remove", "--force", tmp], { cwd: root, stdio: "ignore" });
}
