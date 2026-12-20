// Sons : un petit synthétiseur Web Audio. AUCUN fichier audio : tout est généré par code
// (oscillateurs + bruit filtré), donc rien à embarquer ni à charger.
//
// Les navigateurs (et la WebView Android) interdisent de produire du son avant un geste de
// l'utilisateur : `unlock()` crée le contexte audio au PREMIER toucher/clic/touche.
// Avant ça, `play()` ne fait rien (pas d'erreur).
//
// Les sons sont déclenchés par les ÉVÉNEMENTS de la simulation (jump, landed, robotDied...) :
// l'audio ne lit jamais l'état et n'influence jamais la simulation.

/**
 * @param {Object} win window (AudioContext, performance)
 * @returns {{unlock():void, play(events:Object[]):void, toggleMute():boolean, isMuted():boolean, isUnlocked():boolean}}
 */
export function createAudio(win) {
  let ac = null, master = null, noiseBuf = null;
  let muted = false;
  const lastPlayed = {};                    // anti-spam : un même son ne se répète pas à la même milliseconde
  const nowMs = () => (win.performance && win.performance.now ? win.performance.now() : Date.now());

  function unlock() {
    if (ac) { if (ac.state === "suspended" && ac.resume) ac.resume(); return; }
    const AC = win.AudioContext || win.webkitAudioContext;
    if (!AC) return;
    try {
      ac = new AC();
      master = ac.createGain();
      master.gain.value = 0.32;
      master.connect(ac.destination);
      if (ac.state === "suspended" && ac.resume) ac.resume();
      // bruit blanc partagé (1 s) pour les explosions, craquements, souffles
      const len = Math.floor(ac.sampleRate || 44100);
      noiseBuf = ac.createBuffer(1, len, ac.sampleRate || 44100);
      const d = noiseBuf.getChannelData(0);
      let s = 1;
      for (let i = 0; i < len; i++) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; d[i] = s / 2147483648 - 1; }
    } catch (_) { ac = null; master = null; }
  }

  const ready = () => !!ac && !muted;

  /** Note : oscillateur qui glisse de f0 à f1 Hz en `dur` s. */
  function tone(type, f0, f1, dur, vol, delay = 0) {
    if (!ready()) return;
    const t = ac.currentTime + delay;
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(master);
    o.start(t); o.stop(t + dur + 0.03);
  }

  /** Bruit filtré (passe-bas) : explosions, craquements, souffles. */
  function noise(dur, vol, freq, delay = 0, freqEnd = freq) {
    if (!ready() || !noiseBuf) return;
    const t = ac.currentTime + delay;
    const src = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
    src.buffer = noiseBuf;
    f.type = "lowpass";
    f.frequency.setValueAtTime(freq, t);
    if (freqEnd !== freq) f.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); g.connect(master);
    src.start(t); src.stop(t + dur + 0.03);
  }

  /** Un événement de simulation -> un son. */
  function playEvent(e) {
    switch (e.type) {
      case "jump": tone("square", 300, 640, 0.09, 0.10); break;
      case "landed": {
        const sp = e.speed / 16;
        if (sp > 3) { tone("sine", 140, 55, 0.12, Math.min(0.35, sp * 0.03)); noise(0.08, Math.min(0.2, sp * 0.015), 900); }
        break;
      }
      case "robotDied":
        noise(0.28, 0.45, 2600, 0, 200); tone("sawtooth", 420, 50, 0.4, 0.22);
        if (e.cause === "TRAP") tone("square", 1200, 300, 0.12, 0.12);
        break;
      case "chassisSelected": {
        const f = { RUNNER: 660, SHIELD: 330, VACUUM: 480, ATTRACTOR: 990 }[e.chassis] || 500;   // chaque corps a sa hauteur : on l'entend
        tone("square", f, f * 1.25, 0.08, 0.1); tone("triangle", f * 2, f * 2, 0.06, 0.05, 0.05);
        break;
      }
      case "robotSpawned": tone("sine", 280, 900, 0.16, 0.14); tone("triangle", 560, 1800, 0.12, 0.06, 0.04); break;
      case "reprintStarted":
        tone("triangle", 160, 520, 0.22, 0.09);                     // le noyau qui vole
        tone("sawtooth", 240, 1200, 0.62, 0.05, 0.24);               // la tête d'impression qui monte, ligne après ligne (démarre à l'arrivée du noyau)
        break;
      case "gateEnter": if (e.kind === "INVERTER") tone("sawtooth", 180, 900, 0.5, 0.06); else tone("sine", 700, 160, 0.35, 0.09); break;
      case "gateExit": if (e.kind === "INVERTER") { tone("sawtooth", 900, 240, 0.25, 0.05); tone("sine", 520, 780, 0.15, 0.07, 0.1); } else { tone("sine", 220, 880, 0.3, 0.09); tone("triangle", 880, 880, 0.12, 0.05, 0.2); } break;
      case "gateWarp": tone("sine", 600, 200, 0.2, 0.07); tone("sine", 300, 700, 0.2, 0.07, 0.12); break;
      case "gateBlocked": tone("square", 140, 100, 0.18, 0.07); break;
      case "uiDenied": tone("square", 180, 120, 0.14, 0.08); break;
      case "printerSelected": { const f = 420 + 90 * (e.index || 0); tone("square", f, f * 1.5, 0.07, 0.09); tone("sine", f * 2, f * 2, 0.08, 0.05, 0.06); break; }
      case "carcassDestroyed":
        if (e.reason === "PURGE" || e.reason === "CLEANER") { tone("sine", 900, 200, 0.3, 0.07); noise(0.25, 0.1, 5000, 0, 300); }
        else noise(0.18, 0.12, 1400, 0, 300);
        break;
      case "trapChanged":
        if (e.trapType === "CRUMBLE") { if (e.state === "ARMED") noise(0.22, 0.12, 400); else noise(0.4, 0.4, 1800, 0, 120); }
        else if (e.trapType === "LASER") { if (e.state === "ARMED") tone("square", 880, 880, 0.07, 0.08); else if (e.state === "ACTIVE") tone("sawtooth", 220, 110, 0.18, 0.18); }
        break;
      case "laserMode":
        if (e.mode === "WARN") tone("square", 880, 880, 0.06, 0.07);
        else if (e.mode === "DEADLY") tone("sawtooth", 240, 120, 0.15, 0.1);
        break;
      case "plateLock": if (!e.locked) { tone("sine", 520, 880, 0.2, 0.08); tone("triangle", 880, 1320, 0.18, 0.06, 0.1); } else tone("sine", 400, 200, 0.16, 0.07); break;
      case "plateChanged": tone("square", e.pressed ? 520 : 360, e.pressed ? 760 : 240, 0.07, 0.1); break;
      case "doorSlammed": tone("square", 110, 45, 0.2, 0.14); noise(0.12, 0.35, 500); break;
      case "doorChanged":
        if (e.open) { tone("sawtooth", 120, 260, 0.22, 0.09); noise(0.15, 0.08, 1500); }
        else { tone("sawtooth", 260, 90, 0.16, 0.1); noise(0.14, 0.4, 700, 0.12); tone("sine", 90, 40, 0.14, 0.3, 0.12); }
        break;
      case "checkpointReached": tone("triangle", 660, 660, 0.12, 0.14); tone("triangle", 990, 990, 0.2, 0.14, 0.1); break;
      case "gravityFlipped": noise(0.35, 0.18, 300, 0, 3000); tone("sine", 600, 120, 0.35, 0.16); break;
      case "cleanerAlert": tone("square", 440, 440, 0.12, 0.13); tone("square", 330, 330, 0.18, 0.13, 0.14); break;
      case "cleanerState":
        if (e.state === "CLEANING") { tone("sawtooth", 90, 90, 0.22, 0.08); noise(0.2, 0.07, 800); }
        break;
      case "triggerFired": tone("sine", 1200, 1200, 0.03, 0.04); break;
      case "levelWon": [523, 659, 784, 1047].forEach((f, i) => tone("triangle", f, f, 0.25, 0.16, i * 0.1)); break;
      default: break;
    }
  }

  return {
    unlock,
    /** Joue les sons correspondant à une liste d'événements. */
    play(events) {
      if (!ready()) return;
      const t = nowMs();
      for (const e of events) {
        const key = e.type + (e.id || "");
        if (lastPlayed[key] !== undefined && t - lastPlayed[key] < 25) continue;   // anti-doublon (même image)
        lastPlayed[key] = t;
        playEvent(e);
      }
    },
    toggleMute() { muted = !muted; return muted; },
    isMuted: () => muted,
    isUnlocked: () => !!ac,
  };
}
