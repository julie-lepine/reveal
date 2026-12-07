import { getLobbyParticipants } from "./lobby.js";
import { getSortedEveningStandingPlayers } from "./players.js";
import { formatNameList, sortAndRankByScore } from "./competitionRank.js";
import { getState, getLieSuccessRate } from "./state.js";

export function getEveningRecap() {
  const { stats, scores, tierNightGame } = getState();
  const participants = getLobbyParticipants();
  // Classement historique soirée (actifs + contributeurs partis) - pas le roster seul.
  const ranked = sortAndRankByScore(getSortedEveningStandingPlayers(), (p) => scores[p.name] || 0);
  const top = ranked
    .filter((p) => (scores[p.name] || 0) > 0 && p.rank <= 3)
    .map((p) => ({ ...p, score: scores[p.name] || 0 }));
  const leaders = top.filter((p) => p.rank === 1);
  const leadersLabel = formatNameList(leaders.map((p) => p.name));

  const hotTakes = stats.hotTakesPlayed || 0;
  const speedVotes = stats.speedVotesPlayed || 0;
  const clutches = stats.clutchesPlayed || 0;
  const wrongAnswers = stats.wrongAnswersPlayed || 0;
  const traitreGames = stats.traitreGamesPlayed || 0;
  const triviaGames = stats.triviaGamesPlayed || 0;
  const truthMeters = stats.truthMetersPlayed || 0;
  const consensusGames = stats.consensusGamesPlayed || 0;
  const dilemmas = stats.dilemmasPlayed || 0;
  const liesTotal = stats.liesTotal || 0;
  const guessLieGamesPlayed = stats.guessLieGamesPlayed || 0;
  const liesFound = stats.liesFound || 0;
  const tierNights = stats.tierNightsPlayed || 0;
  const holdUps = stats.holdUpsPlayed || 0;
  const bunkers = stats.bunkersPlayed || 0;
  const lastTier = tierNightGame?.listName || null;

  const hasActivity =
    hotTakes > 0 ||
    speedVotes > 0 ||
    clutches > 0 ||
    wrongAnswers > 0 ||
    traitreGames > 0 ||
    triviaGames > 0 ||
    truthMeters > 0 ||
    consensusGames > 0 ||
    dilemmas > 0 ||
    liesTotal > 0 ||
    tierNights > 0 ||
    holdUps > 0 ||
    bunkers > 0 ||
    top.length > 0;

  return {
    participantCount: participants.length,
    hotTakes,
    speedVotes,
    clutches,
    wrongAnswers,
    traitreGames,
    triviaGames,
    truthMeters,
    consensusGames,
    dilemmas,
    liesFound,
    liesTotal,
    guessLieGamesPlayed,
    lieRate: getLieSuccessRate(),
    tierNights,
    holdUps,
    bunkers,
    lastTier,
    top,
    leaders,
    leadersLabel,
    hasActivity,
  };
}
