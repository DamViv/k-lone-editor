// MENU DE PAUSE (DOM) : de grands boutons, ouvert par le bouton MENU de la barre, Échap ou le bouton Retour d'Android.
//   REPRENDRE · CHOIX DU NIVEAU · ÉDITEUR DE NIVEAU · RECOMMENCER LE NIVEAU · QUITTER (seulement dans l'application Android)

const ITEMS = [
  { id: "resume", label: "REPRENDRE", cls: "primary" },
  { id: "levels", label: "CHOIX DU NIVEAU", cls: "" },
  { id: "editor", label: "ÉDITEUR DE NIVEAU", cls: "" },
  { id: "restart", label: "RECOMMENCER LE NIVEAU", cls: "warn" },
  { id: "quit", label: "QUITTER", cls: "quit" },
];

/**
 * @param {Document} doc
 * @param {HTMLElement} parent
 * @param {{resume:()=>void, levels:()=>void, editor:()=>void, restart:()=>void, quit?:()=>void}} actions  `quit` absent : le bouton QUITTER n'existe pas (navigateur)
 */
export function createPauseMenu(doc, parent, actions) {
  const root = doc.createElement("div"); root.className = "pause hidden"; root.id = "pause";
  const title = doc.createElement("h1"); title.className = "pause-title"; title.textContent = "K-LONE";
  const sub = doc.createElement("div"); sub.className = "pause-sub";
  root.appendChild(title); root.appendChild(sub);
  const buttons = {};
  for (const it of ITEMS) {
    const b = doc.createElement("button"); b.className = "pause-btn " + it.cls; b.textContent = it.label; b.setAttribute("aria-label", it.label);
    if (it.id === "quit" && !actions.quit) b.classList.toggle("hidden", true);
    b.addEventListener("pointerdown", (e) => { if (e.preventDefault) e.preventDefault(); if (actions[it.id]) actions[it.id](); });
    root.appendChild(b); buttons[it.id] = b;
  }
  parent.appendChild(root);
  return {
    el: root,
    buttons,
    isVisible: () => !root.classList.contains("hidden"),
    setVisible(v) { root.classList.toggle("hidden", !v); },
    /** Sous-titre : niveau en cours, nombre de morts. */
    setSubtitle(t) { if (sub.textContent !== t) sub.textContent = t; },
  };
}
