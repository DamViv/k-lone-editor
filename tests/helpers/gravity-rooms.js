// Salles construites pour les tests de la gravité signée (aucun niveau de la campagne ni d'essai : politique du 18/12/2026).
const WALLS = (w) => [{ x: 0, y: 0, w: 20, h: 720 }, { x: w - 20, y: 0, w: 20, h: 720 }, { x: 20, y: 640, w: w - 40, h: 80 }];
const EMPTY = { traps: [], triggers: [], plates: [], checkpoints: [], purgeZones: [], cleaners: [], gravityEvents: [] };

/** TOUR : 4 robots empilés (ASPIRATEUR, BLINDÉ, ATTRACTEUR sur le COUREUR de départ), boucles, un plafond bas, deux blocs. */
export const TOUR = {
  id: "tour-gravite", width: 640, seed: 1, maxCarcasses: 4, entry: { x: 100, y: 600 }, exit: { x: 560, y: 560, w: 40, h: 80 },
  terrain: [...WALLS(640), { x: 20, y: 0, w: 600, h: 300 }, { x: 200, y: 560, w: 60, h: 80 }, { x: 380, y: 300, w: 40, h: 200 }],
  ...EMPTY, roster: ["RUNNER", "SHIELD", "VACUUM", "ATTRACTOR"],
  team: { mode: "FREE", bodies: ["RUNNER", "SHIELD", "VACUUM", "ATTRACTOR", "RUNNER", "SHIELD"] },
  squad: [{ chassis: "VACUUM", x: 100, y: 520 }, { chassis: "SHIELD", x: 100, y: 440 }, { chassis: "ATTRACTOR", x: 100, y: 360 }],
  loops: { maxTicks: 120 },
};

/** FIL : station A sur une plateforme (bord x 320), station B au sol, fil de 380 px : chutes retenues, balancements, carcasses au fil. */
export const ROPE = {
  id: "fil-gravite", width: 1280, seed: 1, maxCarcasses: 3, budget: { total: 6 },
  stations: [{ id: "A", x: 100, y: 360, bodies: ["RUNNER", "SHIELD"], pre: "RUNNER" }, { id: "B", x: 700, y: 600, bodies: ["RUNNER", "VACUUM"], pre: "RUNNER" }],
  exit: { x: 1200, y: 100, w: 40, h: 80 }, terrain: [...WALLS(1280), { x: 20, y: 400, w: 300, h: 240 }, { x: 900, y: 500, w: 80, h: 40 }],
  ...EMPTY, tether: { length: 380 },
};

/** STATIONS : trois stations proches, boucles, marche : piles, inertie, écrasement, impressions. */
export const STATIONS = {
  id: "stations-gravite", width: 800, seed: 1, maxCarcasses: 4, budget: { total: 10 },
  stations: [{ id: "A", x: 80, y: 600, bodies: ["SHIELD", "RUNNER"], pre: "SHIELD" }, { id: "B", x: 200, y: 600, bodies: ["RUNNER", "VACUUM"], pre: "RUNNER" },
    { id: "C", x: 320, y: 600, bodies: ["ATTRACTOR", "VACUUM"], pre: "VACUUM" }],
  exit: { x: 720, y: 560, w: 40, h: 80 }, terrain: [...WALLS(800), { x: 480, y: 600, w: 80, h: 40 }, { x: 600, y: 520, w: 60, h: 120 }],
  ...EMPTY, loops: { maxTicks: 90 },
};

// ---- Scénarios du fil (repris de tests/swing.test.js) : salle + touches, pour le test miroir ----
const FWALLS = [...WALLS(1280)];
const PLATFORM = { x: 20, y: 400, w: 300, h: 240 };
const ST_A = { id: "A", x: 100, y: 360, bodies: ["RUNNER"], pre: "RUNNER" };
const swingRoom = ({ len, stations = [ST_A], terrain = [PLATFORM], traps = [], plates = [] }) => ({
  id: "swing-gravite", width: 1280, seed: 1, maxCarcasses: 3, stations, budget: { total: 2 },
  exit: { x: 1200, y: 100, w: 40, h: 80 }, terrain: [...FWALLS, ...terrain], ...EMPTY, traps, plates, tether: { length: len },
});
const rep = (n, m) => Array(n).fill(m);
const [L, R, J, SW, X] = [1, 2, 4, 16, 8];   // GAUCHE, DROITE, SAUT, SWAP, ⏻ (src/core/input.js) ; 512 = 1re station, 32 = 1er corps (impression)
const FLOAT = { x: 400, y: 300, w: 120, h: 20 }, ON_FLOAT = { id: "A", x: 420, y: 260, bodies: ["RUNNER"], pre: "RUNNER" };

/** [nom, salle, touches] : balancements, repos, passager porté, appuis, pose, saut au bout du fil, écrasement, plaque. */
export const SWING_SCENES = [
  ["arc libre", swingRoom({ len: 300, stations: [ON_FLOAT], terrain: [FLOAT] }), [...rep(60, R), ...rep(400, 0)]],
  ["passager porté puis ⏻", swingRoom({ len: 300, stations: [{ id: "P", x: 220, y: 260, bodies: ["RUNNER"], pre: "RUNNER" }, { id: "C", x: 120, y: 360, bodies: ["RUNNER"], pre: "RUNNER" }], terrain: [PLATFORM, { x: 200, y: 300, w: 80, h: 20 }] }),
    [...rep(26, L), ...rep(40, 0), SW, 0, ...rep(120, R), ...rep(120, 0), SW, 0, SW, 0, X, ...rep(200, 0)]],
  ["contre un robot", swingRoom({ len: 300, stations: [ST_A, { id: "B", x: 322, y: 480, bodies: ["RUNNER"], pre: "RUNNER" }], terrain: [PLATFORM, { x: 320, y: 520, w: 26, h: 12 }] }), [...rep(120, R), ...rep(300, 0)]],
  ["plaque relâchée", swingRoom({ len: 300, plates: [{ id: "K", rect: { x: 276, y: 394, w: 40, h: 6 }, links: [{ id: "D", mode: "HOLD" }] }], traps: [{ id: "D", type: "DOOR", rect: { x: 700, y: 540, w: 20, h: 100 }, params: {} }] }), [...rep(120, R), ...rep(300, 0)]],
  // porte (tempo 3 s, ouverte d'abord) qui se ferme en travers du fil, entre le coin du quai et le robot figé (miroir : du sol)
  ["porte en travers du fil", swingRoom({ len: 300, traps: [{ id: "D", type: "DOOR", rect: { x: 323, y: 404, w: 16, h: 62 }, params: { tempo: 3, tempoShift: true } }] }), [...rep(120, R), ...rep(300, 0)]],
  // porte qui écrase un robot en veille posé dans sa zone (miroir : panneau qui monte du « sol » = plafond retourné)
  ["porte sur un robot en veille", swingRoom({ len: 600, stations: [ST_A, { id: "B", x: 600, y: 600, bodies: ["RUNNER"], pre: "RUNNER" }], traps: [{ id: "D", type: "DOOR", rect: { x: 596, y: 300, w: 32, h: 340 }, params: { tempo: 3, tempoShift: true } }] }), rep(220, 0)],
  ["saut au bout du fil", swingRoom({ len: 260 }), [...rep(50, R), ...rep(14, R | J), ...rep(40, R), ...rep(300, 0)]],
  ["écrasé sur un robot figé", swingRoom({ len: 300, stations: [{ id: "C", x: 100, y: 360, bodies: ["VACUUM"], pre: "VACUUM" }, { id: "P", x: 290, y: 260, bodies: ["RUNNER"], pre: "RUNNER" }], terrain: [PLATFORM, { x: 286, y: 300, w: 40, h: 20 }] }),
    [...rep(120, R), SW, 0, ...rep(11, R), ...rep(200, 0)]],
  ["posé pendant l'arc", swingRoom({ len: 300, stations: [ON_FLOAT], terrain: [FLOAT, { x: 560, y: 515, w: 60, h: 20 }] }), [...rep(60, R), ...rep(100, 0), ...rep(10, L)]],
  ["tué en plein arc", swingRoom({ len: 300, stations: [ON_FLOAT], terrain: [FLOAT] }), [...rep(60, R), ...rep(5, 0), X, 0, 512 | 32, ...rep(300, 0)]],
  // fil de 430 px : le robot arrive au sol EXACTEMENT au bout du fil ; sa carcasse, retenue et posée, ne se balance pas
  ["carcasse posée au bout du fil", swingRoom({ len: 430 }), [...rep(120, R), X, 0, 512 | 32, ...rep(40, 0)]],
  ["tué en plein arc, posé", swingRoom({ len: 300, stations: [ON_FLOAT], terrain: [FLOAT, { x: 560, y: 515, w: 60, h: 20 }] }), [...rep(60, R), X, 0, 512 | 32, ...rep(300, 0)]],
];

// ---- Scénarios de piles et d'impressions (salles construites) ----
const pileRoom = (squad, extra = []) => ({
  id: "pile-gravite", width: 800, seed: 1, maxCarcasses: 4, entry: { x: 100, y: 600 }, exit: { x: 720, y: 560, w: 40, h: 80 },
  terrain: [...WALLS(800), ...extra], ...EMPTY, roster: ["SHIELD"], squad,
});
// BLINDÉ (départ, haut y 592) portant deux ASPIRATEURS empilés (boîtes de référence : bas à 592, puis à 578)
const TWO_VACUUMS = [{ chassis: "VACUUM", x: 100, y: 552 }, { chassis: "VACUUM", x: 100, y: 538 }];
const stationRoom = (stations) => ({
  id: "impression-gravite", width: 800, seed: 1, maxCarcasses: 4, budget: { total: 6 }, stations,
  exit: { x: 720, y: 560, w: 40, h: 80 }, terrain: WALLS(800), ...EMPTY,
});

/** [nom, salle, touches] : pile qui saute (levée), course et demi-tour (inertie), impressions de corps de hauteurs différentes. */
export const PILE_SCENES = [
  ["pile qui saute", pileRoom(TWO_VACUUMS), [...rep(10, 0), ...rep(20, J), ...rep(30, 0), ...rep(12, R | J), ...rep(40, 0)]],
  ["demi-tour de la pile", pileRoom(TWO_VACUUMS), [...rep(10, 0), ...rep(25, R), ...rep(25, L), ...rep(8, R), ...rep(30, L), ...rep(60, 0)]],
  ["demi-tour sous le plafond", pileRoom(TWO_VACUUMS, [{ x: 200, y: 520, w: 300, h: 40 }]), [...rep(10, 0), ...rep(40, R), ...rep(30, L), ...rep(10, R | J), ...rep(30, L | J), ...rep(60, 0)]],
  ["impressions", stationRoom([{ id: "A", x: 80, y: 600, bodies: ["SHIELD"], pre: "SHIELD" }, { id: "B", x: 300, y: 600, bodies: ["RUNNER", "VACUUM"], pre: "RUNNER" }]),
    [...rep(5, 0), SW, 0, X, ...rep(5, 0), 512 * 2 | 64, ...rep(60, 0), X, ...rep(5, 0), 512 * 2 | 32, ...rep(60, 0), X, ...rep(5, 0), 512 | 32, ...rep(80, R)]],
];

// ---- Inversion EN COURS DE PARTIE (G3) : déclencheur GRAVITY_FLIP, inverseur ----
const CEIL = { x: 20, y: 0, w: 760, h: 40 };
/** STATIONS + plafond + GRAVITY_FLIP au milieu (le 1er robot qui y passe retourne tout), boucles. */
export const FLIP_ROOM = { ...STATIONS, id: "inversion-gravite", terrain: [...STATIONS.terrain, CEIL],
  traps: [{ id: "G", type: "GRAVITY_FLIP" }], triggers: [{ id: "T", rect: { x: 420, y: 40, w: 30, h: 600 }, trapIds: ["G"] }] };
/** TOUR (4 robots, boucles) + plafond + deux inverseurs (sol et plafond) : on monte, on redescend. */
export const INVERTER_ROOM = { ...TOUR, id: "inverseurs-gravite", terrain: [...WALLS(640).slice(0, 3), { x: 20, y: 0, w: 600, h: 40 }, { x: 200, y: 560, w: 60, h: 80 }],
  traps: [{ id: "I", type: "INVERTER", rect: { x: 300, y: 632, w: 44, h: 8 }, params: {} }, { id: "J", type: "INVERTER", rect: { x: 450, y: 40, w: 44, h: 8 }, params: { dir: "DOWN" } }] };
/** FIL + GRAVITY_FLIP : un corps retenu est libéré puis rattrapé. */
export const ROPE_FLIP_ROOM = { ...ROPE, id: "fil-inversion-gravite", terrain: [...ROPE.terrain, { x: 20, y: 0, w: 1240, h: 40 }],
  traps: [{ id: "G", type: "GRAVITY_FLIP" }], triggers: [{ id: "T", rect: { x: 1000, y: 40, w: 40, h: 600 }, trapIds: ["G"] }] };

// ---- Portails avec une pile (G4) : sans boucles (refusées avec les portails) ----
const PAD = (id, x, y, params) => ({ id, type: "PORTAL", rect: { x, y, w: 44, h: 8 }, params });
const { loops: _tourLoops, ...TOUR_NO_LOOPS } = TOUR;
const { loops: _stLoops, ...STATIONS_NO_LOOPS } = STATIONS;
/** TOUR sans boucles + portail A (x 280) → B (x 460) : la tour de 4 robots passe, ou perd ses passagers sous le plafond. */
export const PORTAL_TOUR = { ...TOUR_NO_LOOPS, id: "portail-tour-gravite", traps: [PAD("A", 280, 632, { pair: "B" }), PAD("B", 460, 632, {})] };
/** STATIONS sans boucles + plafond + portails dans les deux sens : impressions, carcasses portées, piles téléportées. */
export const PORTAL_STATIONS = { ...STATIONS_NO_LOOPS, id: "portail-stations-gravite", terrain: [...STATIONS.terrain, CEIL],
  traps: [PAD("A", 400, 632, { pair: "B" }), PAD("B", 680, 632, { pair: "A" })] };
const portalRoom = (extra = {}) => ({ id: "portail-pile-gravite", width: 1280, seed: 1, maxCarcasses: 4, entry: { x: 100, y: 600 }, exit: { x: 1200, y: 560, w: 40, h: 80 },
  terrain: [...WALLS(1280), { x: 20, y: 0, w: 1240, h: 40 }], ...EMPTY, roster: ["SHIELD"], squad: [{ chassis: "VACUUM", x: 100, y: 552 }],
  traps: [PAD("A", 300, 632, { pair: "B" }), PAD("B", 900, 632, {})], ...extra });
const LOW_B = { x: 880, y: 560, w: 80, h: 25 };
/** [nom, salle, touches] : pile passée, passager qui ne tient pas, carcasse portée, arrivée prise pendant le passage. */
export const PORTAL_SCENES = [
  ["portail : pile passée", portalRoom(), rep(220, R)],
  ["portail : passager trop haut", portalRoom({ terrain: [...portalRoom().terrain, LOW_B] }), rep(260, R)],
  ["portail : carcasse portée trop haute", portalRoom({ terrain: [...portalRoom().terrain, LOW_B] }), [SW, 0, X, ...rep(30, 0), ...rep(200, R)]],
  // barre fine à la hauteur du PREMIER passager seulement : il ne tient pas, celui qu'il porte non plus (du plus proche au plus loin)
  ["portail : passager du milieu trop haut", portalRoom({ squad: [{ chassis: "VACUUM", x: 100, y: 552 }, { chassis: "VACUUM", x: 100, y: 538 }],
    terrain: [...portalRoom().terrain, { x: 880, y: 580, w: 80, h: 8 }] }), rep(260, R)],
  ["portail : arrivée prise", portalRoom({ traps: [PAD("A", 300, 632, { pair: "B" }), PAD("B", 900, 632, {}), { id: "D", type: "DOOR", rect: { x: 896, y: 540, w: 52, h: 100 }, params: { tempo: 3, tempoShift: true } }] }),
    [...rep(60, 0), ...rep(150, R), ...rep(60, 0)]],
];

// ---- Inverseur qui emporte sa pile (19/12/2026 ; option A le 20/12/2026 : la pile monte en bloc, le corps du haut porte) ----
const invPile = (terrain = [], squad = [{ chassis: "VACUUM", x: 100, y: 552 }]) => ({ id: "inverseur-pile-gravite", width: 800, seed: 1, maxCarcasses: 4,
  entry: { x: 100, y: 600 }, exit: { x: 720, y: 560, w: 40, h: 80 }, terrain: [...WALLS(800), CEIL, ...terrain], ...EMPTY,
  traps: [{ id: "I", type: "INVERTER", rect: { x: 500, y: 632, w: 44, h: 8 }, params: {} }, { id: "J", type: "INVERTER", rect: { x: 300, y: 40, w: 44, h: 8 }, params: { dir: "DOWN" } }],
  roster: ["SHIELD"], squad });
/** [nom, salle, touches] : pile emportée puis ramenée, passager qui ne tient pas, tour de deux passagers. */
export const INVERTER_SCENES = [
  ["inverseur : pile emportée et ramenée", invPile(), [...rep(190, R), ...rep(60, 0), ...rep(130, L), ...rep(80, 0)]],
  ["inverseur : passager qui ne tient pas", invPile([{ x: 530, y: 90, w: 40, h: 10 }]), [...rep(190, R), ...rep(80, 0)]],
  ["inverseur : tour de deux passagers", invPile([], [{ chassis: "VACUUM", x: 100, y: 552 }, { chassis: "VACUUM", x: 100, y: 538 }]), [...rep(190, R), ...rep(60, 0), ...rep(130, L), ...rep(80, 0)]],
];
