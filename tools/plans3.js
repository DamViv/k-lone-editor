// Plans de résolution du chapitre « Essais » (concepts N1, N2, N3, N6 de docs/NIVEAUX-CONCEPTS.md). Une entrée par vie.
import { goals } from "./solver.js";

const search = { maxNodes: 400000 };
export const PLANS3 = {
  // N1 : un COUREUR meurt sur A, le second passe la porte.
  "essai-porte-01": () => [
    { chassis: "RUNNER", goal: goals.plate(0) },
    { chassis: "RUNNER", goal: goals.exit(), search },
  ],
  // N2 (640 px) : le 1er COUREUR meurt sur A, contre le mur (sa carcasse tient A et sert de marche) ; le 2e monte et passe.
  "essai-marche-01": () => [
    { chassis: "RUNNER", goal: goals.dieAt(355, 380) },
    { chassis: "RUNNER", goal: goals.exit(), search },
  ],
  // N3 : le BLINDÉ tient A (le Nettoyeur ne peut pas retirer sa carcasse), un COUREUR tient B, le dernier passe DA et DB.
  "essai-gardien-01": () => [
    { chassis: "SHIELD", goal: goals.plate(0) },
    { chassis: "RUNNER", goal: goals.plate(1) },
    { chassis: "RUNNER", goal: goals.exit(), search },
  ],
  // N6 : S1 puis S2 (le laser s'éteint, D1 et D2 s'ouvrent), puis la sortie. Une seule vie suffit.
  "essai-leviers-01": () => [
    { chassis: "RUNNER", goal: goals.touch(0), search },
    { goal: goals.touch(1), search },
    { goal: goals.exit(), search },
  ],
};
