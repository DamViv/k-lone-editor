// ÉCRAN « ÉQUIPE ÉPUISÉE » (DOM) : quand le dernier robot d'une équipe finie est mort (phase LOST du moteur), une superposition
// SEMI-TRANSPARENTE couvre le plateau, pour qu'on voie encore la disposition finale (cadavres, plaques). Pas de redémarrage automatique :
// RECOMMENCER (bouton principal) ou CHOIX DU NIVEAU.

/**
 * @param {Document} doc
 * @param {HTMLElement} parent
 * @param {{restart:()=>void, levels:()=>void}} actions
 */
export function createLostScreen(doc, parent, actions) {
  const root = doc.createElement("div"); root.className = "lost hidden";
  const title = doc.createElement("div"); title.className = "lost-title"; title.textContent = "ÉQUIPE ÉPUISÉE";
  const sub = doc.createElement("div"); sub.className = "lost-sub"; sub.textContent = "Tous les robots sont tombés.";
  root.appendChild(title); root.appendChild(sub);
  const buttons = {};
  for (const [id, label, cls] of [["restart", "RECOMMENCER", "primary"], ["levels", "CHOIX DU NIVEAU", ""]]) {
    const b = doc.createElement("button"); b.className = "pause-btn lost-btn " + cls; b.textContent = label; b.setAttribute("aria-label", label);
    b.addEventListener("pointerdown", (e) => { if (e.preventDefault) e.preventDefault(); actions[id](); });
    root.appendChild(b); buttons[id] = b;
  }
  parent.appendChild(root);
  return {
    el: root,
    buttons,
    isVisible: () => !root.classList.contains("hidden"),
    setVisible(v) { root.classList.toggle("hidden", !v); },
    /** Pose la superposition exactement sur le plateau (rectangle calculé par computeScreenLayout). */
    place(board) {
      if (!board) return;
      for (const [k, v] of [["left", board.left], ["top", board.top], ["width", board.cssW], ["height", board.cssH]]) root.style[k] = v + "px";
    },
  };
}
