// ÉLÉMENTS CACHÉS : un élément `hidden` (bloc, piège, bouton...) est invisible tant que le robot (ou un cadavre) ne l'a pas TOUCHÉ ;
// une fois découvert il reste visible mais TRANSLUCIDE. Purement visuel : le jeu (collisions, pièges, boutons) ignore ce réglage.

/** Marge (sous-unités) autour d'un élément : « toucher » = être à moins de 4 px. */
export const REVEAL_MARGIN = 4 * 16;
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Clé d'un élément : r<i> bloc de terrain, t<i> piège, p<i> bouton. */
export function rectOfKey(level, key) {
  const i = Number(key.slice(1));
  return key[0] === "r" ? level.terrain[i] : key[0] === "t" ? level.traps[i].rect : level.plates[i].rect;
}

/**
 * Enveloppe un contexte 2D pour dessiner avec une opacité globale `a` MÊME si le dessin règle lui-même globalAlpha (beaucoup le font) :
 * chaque réglage de globalAlpha est MULTIPLIÉ par `a`, et la lecture renvoie la valeur « vue » par le dessin.
 */
export function alphaContext(real, a) {
  return new Proxy(real, {
    get(t, k) { if (k === "globalAlpha") return t.globalAlpha / a; const v = t[k]; return typeof v === "function" ? v.bind(t) : v; },
    set(t, k, v) { t[k] = k === "globalAlpha" ? v * a : v; return true; },
  });
}

export function createReveal() {
  const revealed = new Set();
  return {
    reset() { revealed.clear(); },
    has: (key) => revealed.has(key),
    list: () => [...revealed],
    /** Regarde qui touche quoi : renvoie les clés des éléments cachés qui viennent d'être DÉCOUVERTS. */
    update(level, state) {
      const found = [];
      const bodies = [];
      if (state.robot) bodies.push(state.robot);
      for (const c of state.carcasses) bodies.push(c);
      if (!bodies.length) return found;
      const check = (key, hidden, r) => {
        if (!hidden || revealed.has(key)) return;
        const zone = { x: r.x - REVEAL_MARGIN, y: r.y - REVEAL_MARGIN, w: r.w + 2 * REVEAL_MARGIN, h: r.h + 2 * REVEAL_MARGIN };
        for (const b of bodies) if (overlap(b, zone)) { revealed.add(key); found.push(key); return; }
      };
      level.terrain.forEach((r, i) => check("r" + i, r.hidden, r));
      (level.traps || []).forEach((t, i) => check("t" + i, t.hidden, t.rect));
      (level.plates || []).forEach((p, i) => check("p" + i, p.hidden && !p.secret, p.rect));   // `secret` : jamais révélé
      return found;
    },
  };
}
