// Plans de résolution du chapitre 2 : générés depuis tools/gen-chapter2.mjs (le générateur connaît la structure de chaque niveau).
import { goals } from "./solver.js";
import { LEVELS } from "./gen-chapter2.mjs";

// xGrid 32 (2 px) : certains modules (faisceau au-dessus de pointes) n'ont qu'une fenêtre de décollage de ~7 px.
const search = { maxNodes: 400000, timeKey: false, xGrid: 32 };
export const PLANS2 = {};
for (const lv of LEVELS) {
  PLANS2[lv.id] = (level) => {
    const idx = (id) => { const i = level.plates.findIndex((p) => p.id === id); if (i < 0) throw new Error(`${lv.id} : plaque ${id} introuvable`); return i; };
    const out = [];
    for (const life of lv.plan) {
      life.steps.forEach((s, k) => {
        const goal = s.at ? goals.at(s.at[0], s.at[1]) : s.plate ? goals.plate(idx(s.plate)) : s.touch ? goals.touch(idx(s.touch)) : s.die ? goals.dieAt(s.die[0], s.die[1]) : goals.exit();
        out.push({ ...(k === 0 && life.body ? { chassis: life.body } : {}), goal, search });
      });
    }
    return out;
  };
}
