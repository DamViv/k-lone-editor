// Plans de résolution : pour chaque niveau, la suite des "vies" (corps, imprimante, but). Utilisé par tools/try.mjs et
// tools/author.mjs pour trouver (puis enregistrer) la solution de chaque niveau.
import { goals } from "./solver.js";
import { PLANS2 } from "./plans2.js";
import { PLANS3 } from "./plans3.js";

export const PLANS = {
  // Le cadavre se pose contre le mur (x ≈ 596..620) et sert de marche.
  "marchepied-01": () => [
    { chassis: "RUNNER", goal: goals.dieAt(598, 606) },
    { chassis: "RUNNER", goal: goals.exit() },
  ],

  // La plaque : un cadavre la tient enfoncée, la porte reste ouverte.
  "plaque-01": () => [
    { chassis: "RUNNER", goal: goals.plate(0) },
    { chassis: "RUNNER", goal: goals.exit() },
  ],

  // Escalier : deux cadavres empilés contre le mur (le 2e meurt SUR le 1er), le 3e passe.
  "escalier-01": () => [
    { chassis: "RUNNER", goal: goals.dieAt(596, 608) },
    { chassis: "RUNNER", goal: goals.dieAt(596, 608, 605) },
    { chassis: "RUNNER", goal: goals.exit() },
  ],

  // Pont de pointes : deux cadavres tombés dans le bassin servent de pierres.
  "pointes-01": () => [
    { chassis: "RUNNER", goal: goals.fallDeath(466, 502) },
    { chassis: "RUNNER", goal: goals.fallDeath(572, 608) },
    { chassis: "RUNNER", goal: goals.exit() },
  ],

  // Laser bas : l'ASPIRATEUR passe SOUS le faisceau et tient la plaque (qui éteint le laser) ; le COUREUR traverse ensuite.
  "laserbas-01": () => [
    { chassis: "VACUUM", goal: goals.plate(0) },
    { chassis: "RUNNER", goal: goals.exit() },
  ],

  // Aller-retour : le planeur traverse le vide et tient la plaque B ; on REVIENT au départ (imprimante 1) pour la plaque A ;
  // puis on s'imprime à l'imprimante 2 (de l'autre côté) pour finir.
  "retour-01": () => [
    { chassis: "ATTRACTOR", goal: goals.plate(1) },
    { chassis: "RUNNER", printer: 0, goal: goals.plate(0) },
    { chassis: "RUNNER", printer: 1, goal: goals.exit() },
  ],

  // Niveaux d'origine : une seule vie suffit pour lab et mvp (le solveur a montré que mvp n'EXIGE aucun sacrifice).
  "lab-01": () => [{ chassis: "RUNNER", goal: goals.exit(), search: { timeKey: true, maxNodes: 200000 } }],
  "mvp-01": () => [{ chassis: "RUNNER", goal: goals.exit(), search: { timeKey: true, maxNodes: 200000 } }],

  // Trio : COUREUR (étagère) -> ASPIRATEUR (tunnel) -> PLANEUR (au-dessus du vide, brouille les lasers) -> COUREUR (sortie).
  "trio-01": () => [
    { chassis: "RUNNER", goal: goals.plate(0), search: { timeKey: true, maxNodes: 300000 } },
    { chassis: "VACUUM", goal: goals.plate(1), search: { timeKey: true, maxNodes: 300000 } },
    { chassis: "ATTRACTOR", goal: goals.plate(2), search: { timeKey: true, maxNodes: 300000 } },
    { chassis: "RUNNER", goal: goals.exit(), search: { timeKey: true, maxNodes: 300000 } },
  ],

  // Soirée à trois : COUREUR (étagère) -> BLINDÉ (plaque lourde dans les pointes) -> PLANEUR (vide) -> COUREUR (sortie).
  "party-01": () => [
    { chassis: "RUNNER", goal: goals.plate(0), search: { timeKey: true, maxNodes: 300000 } },
    { chassis: "SHIELD", goal: goals.plate(1), search: { timeKey: true, maxNodes: 300000 } },
    { chassis: "ATTRACTOR", goal: goals.plate(2), search: { timeKey: true, maxNodes: 300000 } },
    { chassis: "RUNNER", goal: goals.exit(), search: { timeKey: true, maxNodes: 300000 } },
  ],

  // Chaîne de montage : le solveur a montré qu'UNE seule mort suffit (plaque -> sortie) : les lasers pulsés et le laser caché
  // peuvent être évités par un joueur qui les connaît. Les autres actes (bouclier, appât du Warden) sont des routes plus sûres.
  "demo-01": () => [
    { chassis: "RUNNER", goal: goals.plate(0), search: { timeKey: true, maxNodes: 250000 } },
    { chassis: "RUNNER", goal: goals.exit(), search: { timeKey: true, maxNodes: 250000 } },
  ],
};

Object.assign(PLANS, PLANS2, PLANS3);
