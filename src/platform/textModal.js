// FENÊTRE DE SAISIE (DOM) : nommer un niveau, coller ou copier un texte. Un vrai champ de texte est indispensable sur
// téléphone : c'est lui qui fait apparaître le clavier et permet « coller » par appui long, ce qu'un canvas ne sait pas faire.
// Reçoit le `document` en paramètre (testable avec de faux objets).

/**
 * @param {Document} doc
 * @returns {{ask:(o:{title:string, message?:string, value?:string, multiline?:boolean, readOnly?:boolean, field?:boolean, okLabel?:string, cancelLabel?:string|null})=>Promise<string|null>, isOpen:()=>boolean, close:()=>void}}
 */
export function createTextModal(doc) {
  let open = null;                    // { resolve, root }
  function close(value) {
    if (!open) return;
    const { resolve, root } = open;
    open = null;
    if (root.remove) root.remove(); else if (root.parentNode) root.parentNode.removeChild(root);
    resolve(value);
  }
  function ask(o) {
    if (open) close(null);
    return new Promise((resolve) => {
      const el = (tag, css, text) => { const e = doc.createElement(tag); if (css) e.style.cssText = css; if (text !== undefined) e.textContent = text; return e; };
      const root = el("div", "position:fixed;left:0;top:0;right:0;bottom:0;background:rgba(2,4,10,0.86);z-index:50;display:flex;align-items:center;justify-content:center;font-family:system-ui,sans-serif;");
      root.className = "text-modal";
      const box = el("div", "width:min(92vw,640px);max-height:92vh;background:#05101c;border:2px solid #00CFFF;border-radius:14px;padding:16px;color:#e8fbff;display:flex;flex-direction:column;gap:10px;box-sizing:border-box;");
      const title = el("div", "font-weight:bold;font-size:20px;color:#00CFFF;", o.title);
      box.appendChild(title);
      if (o.message) box.appendChild(el("div", "font-size:14px;color:#9fb3c0;white-space:pre-wrap;", o.message));
      const field = o.multiline ? el("textarea", "width:100%;height:36vh;min-height:120px;background:#020810;color:#e8fbff;border:1px solid #3d5066;border-radius:8px;font:13px monospace;padding:8px;box-sizing:border-box;resize:none;") : el("input", "width:100%;background:#020810;color:#e8fbff;border:1px solid #3d5066;border-radius:8px;font:18px system-ui;padding:12px;box-sizing:border-box;");
      field.className = "text-modal-field";
      field.value = o.value || "";
      if (o.readOnly) { field.readOnly = true; if (field.setAttribute) field.setAttribute("readonly", "readonly"); }
      if (o.field !== false) box.appendChild(field);                     // field: false = simple confirmation (OK renvoie "")
      const row = el("div", "display:flex;gap:10px;justify-content:flex-end;");
      const mkBtn = (label, primary, onClick) => {
        const b = el("button", `min-height:52px;min-width:120px;padding:0 20px;border-radius:10px;font:bold 17px system-ui;border:2px solid ${primary ? "#00CFFF" : "#5a6c80"};background:${primary ? "#06425a" : "#0a1522"};color:#e8fbff;`, label);
        b.className = primary ? "text-modal-ok" : "text-modal-cancel";
        b.addEventListener("click", onClick);
        return b;
      };
      if (o.cancelLabel !== null) row.appendChild(mkBtn(o.cancelLabel || "Annuler", false, () => close(null)));
      row.appendChild(mkBtn(o.okLabel || "OK", true, () => close(o.field === false ? "" : field.value)));
      box.appendChild(row);
      root.appendChild(box);
      root.addEventListener("keydown", (e) => { if (e.key === "Escape") close(null); else if (e.key === "Enter" && !o.multiline) close(field.value); });
      doc.body.appendChild(root);
      open = { resolve, root, field };
      if (o.field !== false && field.focus) field.focus();
      if (o.readOnly && field.select) field.select();
    });
  }
  return { ask, isOpen: () => open !== null, close: () => close(null) };
}

/**
 * Copie un texte dans le presse-papiers. Renvoie false si le navigateur refuse (l'appelant affichera alors le texte à copier à la main).
 * @param {any} win
 * @param {string} text
 * @returns {Promise<boolean>}
 */
export async function copyToClipboard(win, text) {
  try {
    const nav = win && win.navigator;
    if (nav && nav.clipboard && nav.clipboard.writeText) { await nav.clipboard.writeText(text); return true; }
  } catch (_) { /* refusé : repli manuel */ }
  return false;
}
