// Constantes de la simulation (aucun accès DOM ici : ce fichier tourne sous Node).
// Les valeurs de gameplay (vitesse, gravité...) arriveront en Phase 3 dans ce même fichier.

/** Sous-pixels par pixel : toutes les positions/vitesses sont des ENTIERS en 1/16 px. */
export const SUB = 16;

/** Fréquence de la simulation : pas de temps fixe. */
export const TICK_RATE = 60;

/** Résolution logique du jeu (en pixels). */
export const LOGICAL_W = 1280;
export const LOGICAL_H = 720;

/**
 * Quota de carcasses actives par défaut : 3 (un niveau peut le changer avec `maxCarcasses`).
 * Au-delà, la plus ancienne disparaît : il faut PLANIFIER quels corps on garde.
 */
export const MAX_CARCASSES = 3;

/** Équipe finie (champ `team` d'un niveau) : nombre maximal de robots, premier compris. */
export const TEAM_MAX = 8;
/** STATIONS d'impression (niveaux à stations) : au plus 4 par niveau (décision du 13/12/2026). */
export const STATIONS_MAX = 4;

/** Durée de réimpression du clone, en ticks. */
export const REPRINT_FLIGHT_TICKS = 10;                         // le noyau vole jusqu'à l'imprimante : 0,17 s
export const REPRINT_PRINT_TICKS = 26;                          // puis le corps est imprimé ligne après ligne : 0,43 s
/**
 * Durée totale de la réimpression : 36 ticks = 0,6 s.
 * Historique : 0,4 s (animation illisible) -> 0,9 s (jeu trop mou : on meurt souvent, on attendait trop) -> 0,6 s.
 */
export const REPRINT_TICKS = REPRINT_FLIGHT_TICKS + REPRINT_PRINT_TICKS;

/** Immunité d'une carcasse créée par un Warden, en ticks (1 s). */
export const WARDEN_CARCASS_IMMUNITY_TICKS = 60;

/** Convertit des pixels en unités de simulation. */
export const px = (n) => Math.round(n * SUB);

// =====================================================================
// RÉGLAGES DU ROBOT (Phase 3) : TOUT se règle ici, nulle part ailleurs.
// Unités : 1/16 px. Vitesses en unités/tick, accélérations en unités/tick².
// Repère : à 60 Hz, 1 px/tick = 60 px/s.
// =====================================================================

/** Taille du robot (24 x 40 px). */
export const ROBOT_W = px(24);
export const ROBOT_H = px(40);

/** Vitesse de course : 3,5 px/tick = 210 px/s (avant : 180 px/s, trop mou). Instantanée (pas d'inertie : contrôle précis). */
export const RUN_SPEED = px(3.5);

/** Gravité pendant la MONTÉE d'un saut : 0,5 px/tick². C'est elle qui fixe la hauteur maximale du saut. */
export const GRAVITY = 8;

/**
 * Gravité pendant la DESCENTE (et à l'apex) : 0,875 px/tick², plus forte que la montée.
 * Une courbe de saut asymétrique donne un robot nerveux qui ne « flotte » pas en retombant,
 * sans changer la hauteur maximale (la montée est inchangée).
 */
export const GRAVITY_FALL = 14;
/**
 * GRAVITY_FLIP déclenché SANS action du joueur (par un Nettoyeur JANITOR `firesTriggers`) dans un niveau à plusieurs robots :
 * DÉLAI de 60 ticks (1 s, piège ARMED) avant que tout le niveau se retourne (19/12/2026). Aucune annonce visible pendant ce délai
 * (21/12/2026, choix de l'utilisateur). Déclenché par le robot contrôlé : immédiat, comme avant.
 */
export const FLIP_WARN_TICKS = 60;

/**
 * Saut variable : si on RELÂCHE le saut pendant la montée, la vitesse de montée est PLAFONNÉE à 6 px/tick.
 * Petit appui = petit saut (~46 px, un peu plus d'une tuile), appui maintenu = saut complet (105 px).
 * Plafonner plutôt que diviser : un tap très bref garde un saut utilisable.
 */
export const JUMP_CUT_SPEED = px(6);

/** Vitesse de chute maximale : 14 px/tick. */
export const MAX_FALL_SPEED = px(14);

/**
 * Vitesse initiale de saut : 10,5 px/tick.
 * Avec GRAVITY = 0,5 : apex après 20 ticks, hauteur = 105 px (~2,6 "tuiles" de 40 px),
 * portée horizontale ~126 px en courant. À ajuster d'abord ici.
 */
export const JUMP_SPEED = px(10.5);

/** Coyote time : ticks pendant lesquels le saut reste permis après avoir quitté un bord (0,1 s). */
export const COYOTE_TICKS = 6;

/** Jump buffer : ticks pendant lesquels un appui "saut" est mémorisé (appui compris) (0,1 s). */
export const JUMP_BUFFER_TICKS = 6;

/** Marge hors du monde avant de considérer le robot "tombé" (64 px). */
export const FALL_MARGIN = px(64);

// =====================================================================
// RÈGLES DE PARTIE (Phase 4)
// =====================================================================

/** Durée du fondu d'une carcasse évincée par le quota (0,5 s). Elle reste SOLIDE pendant le fondu. */
export const QUOTA_FADE_TICKS = 30;

/**
 * Règles modifiables (objet, pas constantes figées : les tests et un futur menu d'options
 * peuvent les changer).
 * - fallLeavesCarcass : une mort par chute hors écran laisse-t-elle une carcasse ?
 *   false (défaut) = non : elle serait créée hors écran, donc inutilisable, et gaspillerait
 *   un slot du quota. Pour une fosse "utile", mettre un piège (pointes) au fond : la mort par
 *   piège, elle, laisse une carcasse visible.
 */
export const GAME_RULES = {
  fallLeavesCarcass: false,
  /**
   * Gravité des carcasses : false (défaut) = elles tombent TOUJOURS vers le bas, même quand
   * un piège inverse la gravité du joueur (l'inversion est un effet "sur le robot vivant").
   * true = elles suivent la gravité du joueur.
   */
  carcassFollowsPlayerGravity: false,
  /**
   * Anticipation du Warden : il vise la position du joueur dans (jusqu'à) N ticks plutôt que sa
   * position actuelle. 0 = poursuite naïve (un joueur plus rapide le double toujours).
   */
  wardenLeadTicks: 30,
};

/**
 * SAUT AVEC CHARGE (robots multiples, 13/12/2026) : la HAUTEUR du saut est multipliée par max(0, P − C) / P (P = poids du robot,
 * C = sa charge). La hauteur suit le carré de la vitesse : la vitesse de saut (et la vitesse de coupure du saut variable) est donc
 * multipliée par racine((P − C) / P). Table PRÉCALCULÉE en 1/1024 (calcul entier, déterministe) : LOAD_SQRT_1024[P][C], C de 0 à P.
 * Exemple : COUREUR (3) portant un ASPIRATEUR (1) : 836/1024 de la vitesse, 69 px au lieu de 105 (2/3 visés : 70).
 */
export const LOAD_SQRT_1024 = Object.freeze({ 1: [1024, 0], 2: [1024, 724, 0], 3: [1024, 836, 591, 0], 4: [1024, 887, 724, 512, 0] });

/**
 * ÉCRASEMENT (robots multiples, 13/12/2026) : un robot VIVANT dont la charge atteint son poids + CRUSH_MARGIN est écrasé.
 * Annonce : CRUSH_TICKS ticks de compression (corps tassé, points rouges), annulée si la charge redescend sous le seuil ;
 * au bout, il meurt et laisse une carcasse normale à sa place. Les carcasses ne sont jamais écrasées.
 */
export const CRUSH_MARGIN = 2;
export const CRUSH_TICKS = 30;

/**
 * INERTIE DES PASSAGERS (robots multiples, 13/12/2026) : TOUS les réglages du portage sont ici.
 *  - CARRY_GRIP : saut de vitesse (1/16 px/tick, en un tick) qu'un passager encaisse sans glisser. 60 > 56 (COUREUR, le plus rapide) :
 *    départ, arrêt et choc contre un mur sont toujours sûrs ; un demi-tour franc (2 × vitesse) fait glisser.
 *  - Glissement : la vitesse du passager rejoint celle de son support de K par tick, K = BASE + PAR_POIDS × poids du passager,
 *    réduit par la charge qu'il porte (K × P / (P + C)). Il tombe quand son centre sort du dessus du support.
 */
export const CARRY_GRIP = 60;
export const CARRY_SLIDE_BASE = 5;
export const CARRY_SLIDE_PER_WEIGHT = 2;

/** Nombre maximal de carcasses poussées en chaîne par le robot (au-delà : "trop lourd", bloqué). */
export const PUSH_CHAIN_MAX = 3;

// =====================================================================
// PIÈGES ET NETTOYEURS (Phase 5)
// =====================================================================

/** Fondu d'une carcasse détruite par un Nettoyeur, une fois son nettoyage terminé (0,2 s). */
export const CLEANER_DISSOLVE_TICKS = 12;

/** Délai de dissolution par défaut d'une PurgeZone (0,8 s). */
export const DEFAULT_PURGE_DELAY_TICKS = 48;

/** Hitbox "kill" du Warden = son corps réduit de 6 px de chaque côté (frôler ne tue pas). */
export const KILL_INSET = px(6);

/**
 * Pour gagner, le CENTRE du robot doit être dans l'arche de la porte, à au moins 4 px de ses bords (sur une porte
 * très étroite, au plus un quart de sa largeur). Un robot collé à côté de la porte ne gagne pas.
 */
export const EXIT_INSET = px(4);

/** Zone de contact avec une carcasse = corps du Nettoyeur élargi de 6 px. */
export const REACH_INFLATE = px(6);

/** Un Nettoyeur ré-évalue sa cible (la carcasse la plus proche par le chemin) toutes les 30 ticks (0,5 s). */
export const CLEANER_RETARGET_TICKS = 30;

/**
 * Hystérésis : il ne change de cible que si la nouvelle est plus proche d'au moins 20 unités de coût
 * (~2 cellules, 32 px) : évite qu'il hésite entre deux carcasses presque à égale distance.
 */
export const RETARGET_HYSTERESIS = 20;

/**
 * BOUCLES REC / REPLAY (niveaux qui déclarent `loops`, docs/ETUDE-BOUCLES.md) :
 *  - LOOP_TICKS_DEFAULT : durée maximale d'un enregistrement (3 s), réglable par niveau (`loops.maxTicks`) jusqu'à LOOP_TICKS_MAX ;
 *  - LOOP_MIN_TICKS : un enregistrement plus court (0,5 s) est annulé (un appui accidentel ne crée pas une boucle d'un pixel) ;
 *  - LOOP_PAUSE_TICKS : arrêt à chaque bout de l'aller-retour. Un demi-tour sec fait tomber un passager (56 -> -56 dépasse
 *    CARRY_GRIP) ; avec un arrêt, chaque saut de vitesse reste sous l'adhérence (mesuré, ETUDE-BOUCLES §2).
 */
export const LOOP_TICKS_DEFAULT = 180;
export const LOOP_TICKS_MAX = 600;
export const LOOP_MIN_TICKS = 30;
export const LOOP_PAUSE_TICKS = 8;

/**
 * FIL (niveaux à `tether` seulement, src/core/tether.js, docs/ETUDE-FIL.md) :
 *  - TETHER_SLOW_PCT : la marche au sol qui rallonge le fil ralentit à partir de ce pourcentage de Lmax ;
 *  - TETHER_FLOOR_DIV : plancher de vitesse dans cette zone = vitesse / TETHER_FLOOR_DIV (sans plancher, le robot rampe
 *    sans jamais atteindre la limite, mesuré) ;
 *  - TETHER_MIN_PX / TETHER_MAX_PX : longueurs permises pour `tether.length` (px).
 */
export const TETHER_SLOW_PCT = 80;                 // 95 jusqu'au 16/12/2026 : ralenti imperceptible (retour de l'utilisateur sur téléphone)
export const TETHER_FLOOR_DIV = 4;
export const TETHER_MIN_PX = 40;
export const TETHER_MAX_PX = 2000;
/**
 * FIL V2b : BALANCEMENT (pendule amorti, entiers) d'un robot dont la chute est arrêtée par son fil sans appui :
 *  - SWING_DAMP_NUM / SWING_DAMP_DEN : vitesse = déplacement réel × 15/16 à chaque tick ;
 *  - SWING_REST_SUB / SWING_REST_TICKS : au repos (au plus 2/16 px par axe pendant 10 ticks), le robot est FIGÉ (suspendu) ;
 *  - SWING_MAX_TICKS : garde-fou, figé au plus tard après 5 s de balancement (jamais d'oscillation sans fin).
 */
export const SWING_DAMP_NUM = 15;
export const SWING_DAMP_DEN = 16;
export const SWING_REST_SUB = 2;
export const SWING_REST_TICKS = 10;
export const SWING_MAX_TICKS = 300;
