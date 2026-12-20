// Sauvegarde de la progression : quels niveaux sont terminés, avec quel score. Stockage injecté :
//  - navigateur : window.localStorage (protégé : peut être absent ou refusé, ex. navigation privée) ;
//  - Capacitor (phase 6) : on branchera le plugin Preferences derrière la MÊME interface get/set.
// Rien ici ne touche à la simulation : c'est de la plateforme.

const KEY = "neon-sacrifice:v1";

/**
 * Stockage clé/valeur synchrone (texte). Renvoie null si le navigateur n'en offre pas ou le refuse.
 * @param {any} win
 * @returns {{getItem:(k:string)=>string|null, setItem:(k:string,v:string)=>void}|null}
 */
export function safeLocalStorage(win) {
  try {
    const s = win && win.localStorage;
    if (!s) return null;
    s.setItem("__probe", "1"); s.removeItem && s.removeItem("__probe");   // certains navigateurs lèvent l'erreur seulement à l'écriture
    return s;
  } catch (_) { return null; }
}

/**
 * @param {{getItem:(k:string)=>string|null, setItem:(k:string,v:string)=>void}|null} storage
 */
export function createSave(storage) {
  let data = { done: {}, last: null };
  if (storage) {
    try {
      const raw = storage.getItem(KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      if (parsed && typeof parsed === "object" && parsed.done && typeof parsed.done === "object") data = { done: parsed.done, last: typeof parsed.last === "string" ? parsed.last : null };
    } catch (_) { /* sauvegarde illisible : on repart de zéro plutôt que de planter */ }
  }
  const persist = () => { if (storage) { try { storage.setItem(KEY, JSON.stringify(data)); } catch (_) { /* disque plein, mode privé... : tant pis */ } } };
  return {
    /** Le niveau a-t-il été terminé ? */
    isDone: (id) => !!data.done[id],
    /** Meilleur score {deaths, ticks} d'un niveau terminé, ou null. */
    best: (id) => (data.done[id] ? { ...data.done[id] } : null),
    /**
     * Note un niveau comme terminé. On garde le MEILLEUR score (moins de morts d'abord, puis moins de temps).
     * @returns {boolean} true si c'est un nouveau record (ou une première victoire)
     */
    markDone(id, deaths, ticks) {
      const old = data.done[id];
      const better = !old || deaths < old.deaths || (deaths === old.deaths && ticks < old.ticks);
      if (better) { data.done[id] = { deaths, ticks }; persist(); }
      return better;
    },
    /** Dernier niveau joué (pour reprendre). */
    setLast(id) { if (data.last !== id) { data.last = id; persist(); } },
    last: () => data.last,
    count: () => Object.keys(data.done).length,
    /** Efface toute la progression. */
    reset() { data = { done: {}, last: null }; persist(); },
  };
}
