// Les endroits du moteur où la gravité est SIGNÉE (étape G1, 19/12/2026) : chaque entrée = [nom, [fichier, code signé, ancien
// code non signé]]. Les tests réintroduisent chaque ancien code un par un et vérifient que le défaut est vu.
export const SITES = [
  ["carcasses-sens", ["carcasses.js", "GAME_RULES.carcassFollowsPlayerGravity || state.others ? state.gravityDir : 1", "GAME_RULES.carcassFollowsPlayerGravity ? state.gravityDir : 1"]],
  ["carcasses-fil-appui", ["carcasses.js", "if (!isGrounded(c, state.gravityDir, solids)) { c.swing", "if (!isGrounded(c, 1, solids)) { c.swing"]],
  ["appui-supportOf", ["load.js", "(dir > 0 ? rider.y + rider.h !== b.y : rider.y !== b.y + b.h)", "rider.y + rider.h !== b.y"]],
  ["passagers-ridersOn", ["load.js", "supportOf(bodies, r, state.gravityDir) === body", "supportOf(bodies, r) === body"]],
  ["levee-ordre", ["load.js", "(state.gravityDir > 0 ? a.y - b.y : b.y + b.h - (a.y + a.h)) || a.id - b.id", "a.y - b.y || a.id - b.id"]],
  ["boucle-levee", ["loops.js", "if (dy * state.gravityDir < 0) liftRiders", "if (dy < 0) liftRiders"]],
  ["squad-pose", ["squad.js", "y: state.gravityDir === -1 ? b.y : b.y + ROBOT_H - def.h,", "y: b.y + ROBOT_H - def.h,"]],
  ["inertie-appui", ["squad.js", "const s = supportOf(bodies, b, state.gravityDir);", "const s = supportOf(bodies, b);"]],
  ["inertie-ordre", ["squad.js", "(state.gravityDir > 0 ? q[1].y + q[1].h - (p[1].y + p[1].h) : p[1].y - q[1].y) || p[0].id - q[0].id", "q[1].y + q[1].h - (p[1].y + p[1].h) || p[0].id - q[0].id"]],
  ["ecrasement-ordre", ["squad.js", "(state.gravityDir > 0 ? b.y + b.h - (a.y + a.h) : a.y - b.y) || a.id - b.id", "b.y + b.h - (a.y + a.h) || a.id - b.id"]],
  ["station-pose-depart", ["stations.js", "makeBot(id, s.pre, s.spawn, state.gravityDir)", "makeBot(id, s.pre, s.spawn)"]],
  ["station-pose-impression", ["stations.js", "level.stations[i].spawn, state.gravityDir);", "level.stations[i].spawn);"]],
  ["balancement-appui", ["swing.js", "return isGrounded(robot, state.gravityDir, collectSolids", "return isGrounded(robot, 1, collectSolids"]],
  ["balancement-gravite", ["swing.js", "let vx = robot.vx, vy = robot.vy + GRAVITY_FALL * g;\n  if (vy * g > def.maxFall) vy = g * def.maxFall;", "let vx = robot.vx, vy = Math.min(robot.vy + GRAVITY_FALL, def.maxFall);"]],
  ["balancement-levee", ["swing.js", "if (dy * g < 0 && above.length)", "if (dy < 0 && above.length)"]],
  ["balancement-descente", ["swing.js", "if (dy * g > 0) for (const r of above.slice().sort((a, b) => (g > 0 ? b.y - a.y : a.y + a.h - (b.y + b.h)) || a.id - b.id))", "if (dy > 0) for (const r of above.slice().sort((a, b) => b.y - a.y || a.id - b.id))"]],
  ["balancement-pose", ["swing.js", "    if (isGrounded(robot, g, solids)) {", "    if (isGrounded(robot, 1, solids)) {"]],
  ["balancement-sol", ["swing.js", "robot.onGround = isGrounded(robot, g, solids);", "robot.onGround = isGrounded(robot, 1, solids);"]],
  ["portail-ordre-pile", ["gates.js", "(g > 0 ? b.y + b.h - (a.y + a.h) : a.y - b.y) || a.id - b.id", "b.y + b.h - (a.y + a.h) || a.id - b.id"]],
  ["inverseur-bout-de-pile", ["gates.js", "up ? -dy : dy + b.h - robot.h", "-dy"]],   // option A (20/12/2026) : décalage de l'arrivée
  ["porte-du-sol", ["traps.js", 'traps[t].params.closeFrom === "BOTTOM"', "false"]],
];
