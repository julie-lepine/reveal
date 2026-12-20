import { TRAITRE_MIN_PLAYERS } from "./traitre.js";
import { PARTY_GAMES_VISIBLE } from "../js/config/gameRelease.js";

/**
 * Catalogue des jeux affichés dans le menu (grille 2 colonnes, dans cet ordre).
 * `enabled: false` → section « Bientôt » (gameSelect).
 * `hidden: true` → nulle part (jeu pas encore sorti, js/config/gameRelease.js).
 * Hold Up (3e) et Bunker (10e) sont volontairement espacés : jamais sur la même ligne.
 */
export const GAMES = [
  {
    id: "traitre-prep",
    title: "Spot the fake",
    desc: `${TRAITRE_MIN_PLAYERS} joueurs min. - mot secret, indices oraux, démasque l'intrus`,
    emoji: "🎭",
    cssClass: "traitre",
    logo: "assets/games/traitre.png",
    borderGradient:
      "linear-gradient(145deg, #F97316 0%, #EF4444 48%, #2B2D66 100%)",
    enabled: true,
  },
  {
    id: "consensus-prep",
    title: "Consensus",
    desc: "Curseur 0 → 100 - pense comme le groupe, pas comme toi",
    emoji: "🤝",
    cssClass: "consensus",
    logo: "assets/games/consensus.png",
    borderGradient:
      "linear-gradient(145deg, #22D3EE 0%, #A78BFA 48%, #2B2D66 100%)",
    enabled: true,
  },
  {
    id: "holdup-prep",
    title: "Hold Up",
    desc: "Garde le doigt posé, lâche avant que la bombe explose",
    emoji: "💣",
    cssClass: "holdup",
    // Logo à venir (assets/games/holdup.png) : cadre emoji en attendant.
    logo: null,
    borderGradient:
      "linear-gradient(145deg, #F43F5E 0%, #DB2777 48%, #2B2D66 100%)",
    enabled: PARTY_GAMES_VISIBLE,
    hidden: !PARTY_GAMES_VISIBLE,
    premium: true,
  },
  {
    id: "hottake-prep",
    title: "HotTake",
    desc: "Opinions impopulaires",
    emoji: "🔥",
    cssClass: "hot",
    logo: "assets/games/hottake.png",
    borderGradient:
      "linear-gradient(145deg, #FF6B6B 0%, #FF3CAC 48%, #2B2D66 100%)",
    enabled: true,
  },
  {
    id: "guesslie",
    title: "Guess The Lie",
    desc: "2 vérités, 1 mensonge",
    emoji: "🕵️",
    cssClass: "guess",
    logo: "assets/games/guesslie.png",
    borderGradient:
      "linear-gradient(200deg, #FF6B6B 0%, #FF3CAC 48%, #2B2D66 100%)",
    enabled: true,
  },
  {
    id: "speedvote-prep",
    title: "SpeedVote",
    desc: "Vote éclair - chaos instantané en 7 secondes",
    emoji: "⚡",
    cssClass: "speed",
    logo: "assets/games/speedvote.png",
    borderGradient:
      "linear-gradient(145deg, #FBBF24 0%, #FF3CAC 48%, #2B2D66 100%)",
    enabled: true,
  },
  {
    id: "clutch-prep",
    title: "Clutch",
    desc: "Le chrono monte puis disparaît - tape pile à la cible",
    emoji: "💥",
    cssClass: "clutch",
    logo: "assets/games/clutch.png",
    borderGradient:
      "linear-gradient(145deg, #FF6B6B 0%, #FF3CAC 48%, #2B2D66 100%)",
    enabled: true,
   /* badgeLabel: "Prochainement",*/
  },
  {
    id: "drawit-prep",
    title: "Draw it !",
    desc: "Un joueur dessine - les autres devinent en 60 secondes",
    emoji: "✏️",
    cssClass: "drawit",
    logo: "assets/games/drawit.png",
    borderGradient:
      "linear-gradient(145deg, #FBBF24 0%, #F97316 48%, #2B2D66 100%)",
    enabled: true,
  },
  {
    id: "wronganswer-prep",
    title: "Wrong Answer Only",
    desc: "Donne la pire réponse possible - les autres votent la pire",
    emoji: "↩️",
    cssClass: "wrong",
    logo: "assets/games/wronganswer.png",
    borderGradient:
      "linear-gradient(145deg, #FF3CAC 0%, #6366F1 48%, #2B2D66 100%)",
    enabled: true,
  },
  {
    id: "bunker-prep",
    title: "Bunker",
    desc: "Planque-toi, vise une case, survis jusqu'au bout",
    emoji: "🛡️",
    cssClass: "bunker",
    // Logo à venir (assets/games/bunker.png) : cadre emoji en attendant.
    logo: null,
    borderGradient:
      "linear-gradient(145deg, #22D3EE 0%, #6366F1 48%, #2B2D66 100%)",
    enabled: PARTY_GAMES_VISIBLE,
    hidden: !PARTY_GAMES_VISIBLE,
    premium: true,
  },
  {
    id: "dilemma-prep",
    title: "Dilemma",
    desc: "Dilemme A vs B - Choisis ton camp, défends-le… vote",
    emoji: "⚖️",
    cssClass: "dilemma",
    logo: "assets/games/dilemma.png",
    borderGradient:
      "linear-gradient(145deg, #6366F1 0%, #FF3CAC 48%, #2B2D66 100%)",
    enabled: true,
  },
  {
    id: "truthmeter-prep",
    title: "TruthMeter",
    desc: "Affirmation + curseur Faux → Vrai, le groupe tranche",
    emoji: "📏",
    cssClass: "truth",
    logo: "assets/games/truthmeter.png",
    borderGradient:
      "linear-gradient(145deg, #FF6B6B 0%, #FF3CAC 48%, #2B2D66 100%)",
    enabled: true,
  },
  {
    id: "tiernight-select",
    title: "TierNight",
    desc: "Classe le groupe ou Rank live - S / A / B / C / D",
    emoji: "🏆",
    cssClass: "tier",
    logo: "assets/games/tiernight.png",
    borderGradient:
      "linear-gradient(320deg, #FBBF24 0%, #FF6B6B 48%, #2B2D66 100%)",
    enabled: true,
  },
  {
    id: "trivia-prep",
    title: "Trivia Quiz",
    desc: "Testez votre culture générale",
    emoji: "🧠",
    cssClass: "trivia",
    logo: "assets/games/trivia.png",
    borderGradient:
      "linear-gradient(145deg, #34D399 0%, #22D3EE 48%, #2B2D66 100%)",
    enabled: true,
  },
];

export const GAMES_COMING_SOON = GAMES.filter((g) => !g.enabled && !g.hidden);
export const GAMES_AVAILABLE = GAMES.filter((g) => g.enabled);
