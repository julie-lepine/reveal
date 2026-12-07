// Fiches de règles affichées dans la modale « Règles » (écrans de paramétrage + cartes).
// Contenu volontairement court et concret. Les points correspondent au barème réel des jeux.

import { TRAITRE_MIN_PLAYERS } from "./traitre.js";

export const GAME_RULES = {
  consensus: {
    title: "Consensus",
    emoji: "🤝",
    but: "Réponds comme le groupe, pas comme toi : vise la réponse moyenne du lobby.",
    etapes: [
      "Une question avec un curseur de 0 à 100 s'affiche.",
      "Chacun place son curseur en secret.",
      "On révèle tout et on compare au consensus du groupe.",
    ],
    points: [
      "Plus tu es proche du consensus du groupe, plus tu marques sur la manche.",
      "Bonus : précision +5, plus proche +15, intuition +5, mode du groupe +5.",
      "À la fin, le podium reprend le cumul des manches - sans bonus supplémentaire.",
    ],
    exemple:
      "« À quel point la pizza ananas est acceptable ? » Le groupe tourne autour de 35. Tu as mis 33 : tu es tout proche → top score sur la manche.",
  },

  hottake: {
    title: "HotTake",
    emoji: "🔥",
    but: "Une opinion clivante : vote Valide, Acceptable ou Criminel - suis le troupeau (+10) ou assume ton côté outsider (+15).",
    etapes: [
      "Une affirmation s'affiche (ex. « Le sucré-salé, c'est non »).",
      "Chacun vote : Valide (d'accord), Acceptable (bof), ou Criminel (non).",
      "On révèle la répartition - et qui a joué outsider.",
    ],
    points: [
      "Si une majorité se dégage : le troupeau gagne +10 pts.",
      "Les outsiders (minorité) gagnent +15 pts - c'est eux qui cartonnent.",
      "En cas d'égalité parfaite : +5 pts pour tout le monde.",
    ],
    exemple:
      "5 votent « Valide », 1 « Criminel ». Les 5 du troupeau gagnent +10, l'outsider solo empoche +15.",
  },

  guesslie: {
    title: "Guess The Lie",
    emoji: "🕵️",
    but: "Deux vérités et un mensonge : démasque le bluff des autres.",
    etapes: [
      "Un joueur présente 3 affirmations sur lui : 2 vraies, 1 fausse.",
      "Les autres votent pour celle qu'ils pensent être le mensonge.",
      "On révèle la vraie réponse.",
    ],
    points: [
      "Chaque détective qui trouve le mensonge : +10 pts.",
      "Le menteur : +15 pts s'il trompe au moins la moitié du groupe.",
    ],
    exemple:
      "Tom prétend avoir sauté en parachute. 4 joueurs sur 6 se trompent → Tom gagne +15, et les 2 qui ont trouvé gagnent +10.",
  },

  speedvote: {
    title: "SpeedVote",
    emoji: "⚡",
    but: "Vote instantané : qui colle le mieux à la question ?",
    etapes: [
      "Une question « Qui est le plus… ? » s'affiche.",
      "Vote pour un joueur du lobby (tu peux voter pour toi).",
      "La manche se clôt quand tout le monde a voté.",
    ],
    points: [
      "Le(s) joueur(s) le plus voté(s) : +10 pts.",
      "Certaines manches « bonus » doublent les points.",
    ],
    exemple:
      "« Qui rirait à un enterrement ? » La majorité vote Sarah → Sarah gagne +10.",
  },

  drawit: {
    title: "Draw it !",
    emoji: "✏️",
    but: "Un joueur dessine un mot secret, les autres le devinent en 60 secondes.",
    etapes: [
      "Un dessinateur est désigné à tour de rôle et reçoit un mot secret.",
      "Il dessine pendant 60 secondes ; les autres proposent des réponses.",
      "Dès que tout le monde a trouvé, ou à la fin du chrono, le mot est révélé.",
    ],
    points: [
      "Les 3 premiers à trouver : +20, +15, +10. Les suivants : +5.",
      "Le dessinateur : +5 pts par personne qui a trouvé.",
      "Personne ne trouve : 0 point pour tout le monde.",
    ],
    exemple:
      "Emma trouve en première (+20), Lucas ensuite (+15). Le dessinateur gagne +10 (2 trouvailles). Les autres n'ont pas trouvé : 0 pt.",
  },

  clutch: {
    title: "Clutch",
    emoji: "💥",
    but: "Un chrono part de 0 et monte vers une cible (7 à 15 s). Il disparaît juste avant la cible : tape pile à la cible. Le plus proche gagne.",
    etapes: [
      "La cible de la manche s'affiche (ex. « 11,3 s »).",
      "Le chrono monte de 0 et reste visible…",
      "…puis disparaît un peu avant la cible - un délai différent à chaque manche : tape à l'instinct au bon moment.",
      "Taper avant ou après compte pareil : c'est l'écart absolu qui compte.",
      "La manche se clôt quand tout le monde a tapé (ou peu après la cible).",
    ],
    points: [
      "Podium de chaque manche : 1er +15, 2e +10, 3e +5.",
      "Égalité d'écart : départage au tap enregistré le plus tôt.",
      "Pas de tap à temps : 0 pt pour la manche.",
    ],
    exemple:
      "Cible 10 s. Léa tape à 9,8 s (écart 0,2), Tom à 10,5 s (écart 0,5). Léa finit 1re (+15), Tom 2e (+10).",
  },

  holdup: {
    title: "Hold Up",
    emoji: "💣",
    but: "Tout le monde garde le doigt posé, un compteur de points grimpe… et une bombe explose à un moment secret. Lâche avant le boom pour encaisser le compteur (sa partie entière).",
    etapes: [
      "Chacun pose le doigt sur la zone. Quand tout le monde tient : 3, 2, 1…",
      "Le compteur de points monte, de plus en plus vite.",
      "Ça explose au hasard entre 1 et 30 points : personne ne sait quand.",
      "Lève le doigt pour encaisser : tu gardes la partie entière du compteur (7,8 → 7).",
      "Toujours posé au moment du boom : 0 point pour la manche.",
    ],
    points: [
      "Tu gagnes la partie entière du compteur quand tu lâches (1 à 29).",
      "Encore posé au boom : 0.",
      "Fin de partie : distinctions Trouillard, Sang-froid et Kamikaze.",
    ],
    exemple:
      "La bombe saute à 12 points. Léa a lâché à 4 (+4), Tom à 11 (+11), Sam tenait encore : 0.",
  },

  bunker: {
    title: "Bunker",
    emoji: "🛡️",
    but: "Chaque manche, choisis en secret une case où te planquer et une case à viser. Survis le plus longtemps et touche les autres.",
    etapes: [
      "Une grille s'affiche (4 à 12 cases selon le nombre de survivants).",
      "15 s pour choisir ta planque puis ta cible (au hasard à 0 si tu n'as rien choisi).",
      "Révélation : les cases visées, puis qui était où, puis qui saute.",
      "Touché ? Tu deviens un fantôme : tu ne te planques plus mais tu continues de viser.",
      "La grille rétrécit avec les survivants. Fin après les manches prévues ou quand il reste un survivant.",
    ],
    points: [
      "Survivre à la manche : +10.",
      "Chaque joueur touché par ton tir : +15 (+10 si tu es fantôme).",
      "Plusieurs tireurs sur la même case : chacun marque.",
    ],
    exemple:
      "Léa se planque en B2 et vise A1 où se cachait Tom : Tom saute, Léa marque +15 +10. Tom, fantôme, vise C3 la manche suivante.",
  },

  wronganswer: {
    title: "Wrong Answer Only",
    emoji: "↩️",
    but: "Donne la PIRE réponse possible à la question. Les réponses sont anonymes : le groupe vote pour la pire.",
    etapes: [
      "Une question s'affiche (ex. « Quel est le meilleur animal de compagnie ? »).",
      "Chacun écrit en secret la pire réponse possible.",
      "Les réponses sont mélangées et anonymisées.",
      "Tout le monde vote pour la pire réponse (impossible de voter pour la sienne).",
      "On révèle les auteurs et le décompte des votes.",
    ],
    points: [
      "Podium de chaque manche : 1re pire réponse +15, 2e +10, 3e +5.",
      "En plus : +5 pts par vote reçu sur ta réponse.",
      "Sans vote sur ta réponse : 0 pt pour la manche.",
    ],
    exemple:
      "« Quel est le meilleur animal de compagnie ? » Ta « Girafe » finit 1re avec 3 votes → +15 (podium) +15 (votes) = +30. Le 2e et le 3e cumulent aussi podium + votes.",
  },

  dilemma: {
    title: "Dilemma",
    emoji: "⚖️",
    but: "Choix A ou B, sans demi-mesure : rejoins le camp majoritaire.",
    etapes: [
      "Un dilemme « A vs B » s'affiche.",
      "Chacun choisit son camp.",
      "On révèle la répartition.",
    ],
    points: [
      "Les joueurs du camp majoritaire : +15 pts.",
      "Égalité parfaite (50/50) : +5 pts pour chaque votant.",
    ],
    exemple:
      "« Sans téléphone 1 an, ou sans musique 1 an ? » 4 choisissent « sans musique » → ces 4 gagnent +15.",
  },

  truthmeter: {
    title: "TruthMeter",
    emoji: "📏",
    but: "Une affirmation chiffrée et un curseur Faux → Vrai : le groupe estime, l'auteur bluffe ou non.",
    etapes: [
      "Un joueur écrit une affirmation et garde son estimation secrète.",
      "Chacun place son curseur entre Faux (0%) et Vrai (100%).",
      "On compare l'estimation de l'auteur et la moyenne du groupe.",
    ],
    points: [
      "L'auteur : +15 si l'écart avec la moyenne du groupe est d'au moins 20. En dessous, 0.",
      "Le ou les joueurs les plus proches de la moyenne : +10 pts chacun.",
    ],
    exemple:
      "Léa estime 80. Le groupe tourne autour de 40 (écart 40) → Léa +15. Celui qui a visé le plus près de 40 prend +10.",
  },

  tiernight: {
    title: "TierNight",
    emoji: "🏆",
    but: "Deux modes : Classe le groupe (les joueurs sont les items) et Rank live (vote item par item en temps réel).",
    etapes: [
      "Choisis un mode : Classe le groupe ou Rank live.",
      "Classe le groupe : choisis un thème, puis classe les joueurs de S à D.",
      "Rank live : choisis (ou crée) une tier list ; tout le monde vote en même temps sur chaque item.",
      "On révèle le classement du groupe, l'item le plus clivant et le board.",
    ],
    points: [
      "Chaque élément : +15 s'il est sur le même tier que le groupe, +10 à un tier d'écart, 0 au-delà.",
      "Le score de la manche est la moyenne arrondie de ces points, pas leur somme.",
      "Bonus Outsider : +5 pour l'avis le plus tranché sur l'item le plus clivant.",
      "Mode À contre-courant : +15 à 3 tiers d'écart ou plus, +10 à 2 tiers, 0 sinon. Même moyenne.",
      "Rank live : votes simultanés item par item, puis consensus médian du groupe.",
    ],
    exemple:
      "Classe le groupe : « Qui survit à l'apocalypse ? » - tu places Bob en S. Le groupe aussi → points de proximité. Rank live : tout le monde vote « Alien » en A en même temps.",
  },

  trivia: {
    title: "Trivia Quiz",
    emoji: "🧠",
    but: "Quiz de culture générale : réponds juste, et vite.",
    etapes: [
      "Une question à choix multiple s'affiche.",
      "Chacun choisit sa réponse (modifiable avant la révélation).",
      "Plus tu réponds vite et juste, plus tu marques de points bonus.",
      "On révèle la bonne réponse.",
    ],
    points: [
      "Pendant la partie : bonne réponse +10, et le plus rapide à répondre juste +5.",
      "À la fin, le cumul quiz est crédité à la soirée, plus un bonus podium : +15 / +10 / +5 selon le rang.",
      "Ex æquo au score quiz : même rang et même bonus (1, 1, 3) - deux 1ers reçoivent +15 chacun.",
    ],
    exemple:
      "« Capitale de l'Australie ? » Tu réponds Canberra en premier et juste → +10 (bonne) +5 (rapide).",
  },

  traitre: {
    title: "Spot the fake",
    emoji: "🎭",
    but: "Tous reçoivent un mot secret - sauf un, qui a un mot proche. À l'oral, donnez des indices sans prononcer votre mot. Trouvez le fake avant qu'il ne finisse dans le duo final.",
    etapes: [
      `${TRAITRE_MIN_PLAYERS} joueurs minimum. Tour de révélation : chacun lit son mot en privé sur son téléphone, puis valide.`,
      "Tour 1 : chacun dit un indice à voix haute, dans l'ordre libre. L'hôte finalise le tour quand tout le monde a parlé.",
      "Fin du tour 1 : l'hôte choisit « Continuer » (nouveau tour d'indices) ou « Voter ».",
      "À partir du tour 2, un vote d'élimination est obligatoire après les indices.",
      "Les indices d'un nouveau tour doivent être différents des précédents.",
      "Égalité au vote : nouveau tour d'indices (mêmes mots) jusqu'à obtenir une majorité.",
      "On ne peut pas voter pour soi-même.",
      "La partie continue jusqu'à l'élimination du fake ou s'il reste dans les 2 derniers survivants.",
      "Un joueur qui quitte le salon est retiré des survivants au vote suivant. Si c'est le fake, la partie s'arrête sans points.",
    ],
    points: [
      "Fake encore présent dans les 2 derniers : +15 pts (+10 pts par vote survécu, cumulés).",
      "Fake éliminé : +10 pts par vote survécu (0 pt s'il est tombé dès le premier vote).",
      "Groupe gagne : +10 pts pour chaque survivant.",
      "+15 pts en plus si tu as voté pour le fake au vote qui l'a éliminé (détective).",
      "+10 pts si tu as été éliminé à tort alors que tu avais voté pour le fake (bonne intuition).",
    ],
    exemple:
      "Mot majorité « Android », fake « iOS ». Tour 1 : indices oraux. Tour 2 : vote - le fake survit (+10). Tour 3 : vote - Léa et Tom éliminent le fake : Léa et Tom +25 chacun (+10 survivant +15 détective), les autres survivants +10, le fake garde +10 pour son vote survécu.",
  },
};

/** Correspondance entre l'id de navigation (cartes / écrans) et la clé de règles. */
export const RULES_KEY_BY_NAV = {
  "traitre-prep": "traitre",
  "consensus-prep": "consensus",
  "hottake-prep": "hottake",
  guesslie: "guesslie",
  "speedvote-prep": "speedvote",
  "clutch-prep": "clutch",
  "holdup-prep": "holdup",
  "bunker-prep": "bunker",
  "drawit-prep": "drawit",
  "wronganswer-prep": "wronganswer",
  "dilemma-prep": "dilemma",
  "truthmeter-prep": "truthmeter",
  "tiernight-select": "tiernight",
  "trivia-prep": "trivia",
};

export function getGameRules(key) {
  return GAME_RULES[key] || null;
}
