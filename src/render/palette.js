// Palette néon (voir la spec de design visuel). Un seul endroit pour changer les couleurs.
export const COLORS = Object.freeze({
  bg: "#05060a",
  bgGrid: "#0b1018",
  terrainFill: "#12161d",
  terrainEdge: "#2c3643",
  robot: "#00CFFF",          // robot vivant : bleu néon
  robotDark: "#04141c",
  carcass: "#5f6773",        // carcasse : gris inerte, néon éteint
  carcassFill: "#22262d",
  danger: "#FF5A1F",         // pièges et porte : orange
  dangerDark: "#2a1206",
  janitor: "#B84DFF",        // Nettoyeur Janitor : violet
  warden: "#FF2A2A",         // Warden : rouge vif
  eyeCalm: "#FFD400",        // œil du Warden au repos
  text: "#00CFFF",
});

/**
 * Apparence des imprimantes selon leur état. Elles doivent rester LISIBLES même inactives (on les touche pour les choisir) :
 * trait épais et clair, jamais le gris sombre du terrain. Le contraste avec le fond est vérifié par un test.
 *   on     : l'imprimante choisie (bleu néon vif)
 *   idle   : débloquée mais pas choisie (bleu clair : invite à la toucher)
 *   locked : pas encore atteinte (gris clair + voyant rouge "hors service")
 */
export const PRINTER_LOOK = Object.freeze({
  on:     Object.freeze({ color: "#00CFFF", width: 3,   label: "#03121a" }),
  idle:   Object.freeze({ color: "#6fd8ff", width: 3,   label: "#bfeaff" }),
  locked: Object.freeze({ color: "#a9b6c6", width: 2.5, label: "#c4cfdb", led: "#FF5A1F" }),
});
/** Couleur de fond sombre sur laquelle les imprimantes sont posées (pour mesurer le contraste). */
export const PRINTER_BACKDROP = "#0a1020";
