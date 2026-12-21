import type { Player, Round, Match, PlayerStats, SessionState, TournamentSettings } from '../types';

export function clampPlayPercentage(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 100;
  return Math.max(1, Math.min(100, Math.round(value)));
}

/**
 * When the active player count is a multiple of 4, all active players are needed
 * to fill the courts, so percentages below 100% are overridden to 100%.
 */
export function isPlayPercentageOverridden(activePlayerCount: number): boolean {
  return activePlayerCount > 0 && activePlayerCount % 4 === 0;
}

export function getEffectivePlayPercentage(player: Player, activePlayerCount: number): number {
  if (isPlayPercentageOverridden(activePlayerCount)) return 100;
  return clampPlayPercentage(player.playPercentage);
}

export function isMatchSkipped(match: Match): boolean {
  return match.skipped === true;
}

function canonicalTeamKey(playerA: string, playerB: string): string {
  return playerA < playerB ? `${playerA}|${playerB}` : `${playerB}|${playerA}`;
}

export function getMatchKey(match: Pick<Match, 'team1' | 'team2'>): string {
  return canonicalMatchKey(match.team1, match.team2);
}

function canonicalMatchKey(team1: readonly string[], team2: readonly string[]): string {
  const a = canonicalTeamKey(team1[0], team1[1]);
  const b = canonicalTeamKey(team2[0], team2[1]);
  return a < b ? `${a}__${b}` : `${b}__${a}`;
}

/**
 * A match counts as completed only when both scores are entered and the
 * result is not 0-0 (0-0 is treated as an unplayed/upcoming match).
 * Skipped matches never count as completed.
 */
export function isMatchCompleted(match: Match): boolean {
  if (isMatchSkipped(match)) return false;
  const t1 = match.score?.team1Score;
  const t2 = match.score?.team2Score;
  if (t1 === undefined || t2 === undefined) return false;
  if (t1 === 0 && t2 === 0) return false;
  return true;
}

export function isSessionFinished(sess: SessionState): boolean {
  return (
    sess.completed === true ||
    (sess.rounds.length > 0 &&
      sess.rounds.every(round =>
        round.matches.length > 0 &&
        round.matches.every(match => isMatchCompleted(match) || isMatchSkipped(match))
      ))
  );
}

/**
 * Computes comprehensive stats for all players based on completed rounds.
 */
export function computePlayerStats(players: Player[], rounds: Round[]): PlayerStats[] {
  const statsMap: Record<string, {
    gamesPlayed: number;
    wins: number;
    losses: number;
    pointsFor: number;
    pointsAgainst: number;
    sitsCount: number;
  }> = {};

  players.forEach(p => {
    statsMap[p.id] = { gamesPlayed: 0, wins: 0, losses: 0, pointsFor: 0, pointsAgainst: 0, sitsCount: 0 };
  });

  // Count sits
  rounds.forEach(r => {
    r.sittingOut.forEach(id => {
      if (statsMap[id]) {
        statsMap[id].sitsCount += 1;
      }
    });

    r.matches.forEach(m => {
      if (!isMatchCompleted(m)) return;
      const t1Score = m.score?.team1Score ?? 0;
      const t2Score = m.score?.team2Score ?? 0;

      const team1Won = t1Score > t2Score;
      const team2Won = t2Score > t1Score;

      [m.team1[0], m.team1[1]].forEach(pid => {
        if (statsMap[pid]) {
          statsMap[pid].gamesPlayed += 1;
          statsMap[pid].pointsFor += t1Score;
          statsMap[pid].pointsAgainst += t2Score;
          if (team1Won) statsMap[pid].wins += 1;
          else if (team2Won) statsMap[pid].losses += 1;
        }
      });

      [m.team2[0], m.team2[1]].forEach(pid => {
        if (statsMap[pid]) {
          statsMap[pid].gamesPlayed += 1;
          statsMap[pid].pointsFor += t2Score;
          statsMap[pid].pointsAgainst += t1Score;
          if (team2Won) statsMap[pid].wins += 1;
          else if (team1Won) statsMap[pid].losses += 1;
        }
      });
    });
  });

  return players.map(p => {
    const s = statsMap[p.id] || { gamesPlayed: 0, wins: 0, losses: 0, pointsFor: 0, pointsAgainst: 0, sitsCount: 0 };
    const winRate = s.gamesPlayed > 0 ? Math.round((s.wins / s.gamesPlayed) * 100) : 0;
    const pointDiff = s.pointsFor - s.pointsAgainst;
    return {
      playerId: p.id,
      name: p.name,
      active: p.active,
      gamesPlayed: s.gamesPlayed,
      wins: s.wins,
      losses: s.losses,
      winRate,
      pointsFor: s.pointsFor,
      pointsAgainst: s.pointsAgainst,
      pointDiff,
      sitsCount: s.sitsCount,
    };
  });
}

/**
 * Social Play Round Generator:
 * Takes active players, number of courts, previous rounds history, and generates optimal doubles matches.
 * Rules enforced:
 * - Minimizes repeat partners and opponents across all previous rounds.
 * - NO back-to-back partners (cannot be partners in the immediately preceding round).
 * - Respects each player's play percentage target (default 100%), distributing sits
 *   so lower-percentage players play less often. When the active player count is a
 *   multiple of 4, all percentages are overridden to 100%.
 */
export interface SocialRoundOptions {
  /** Deterministic random source for debugging/replay; defaults to Math.random. */
  rng?: () => number;
  /** When true, treat skipped matches as normal scheduled history and do not ban them (debug baseline). */
  ignoreSkippedMatches?: boolean;
}

export function generateSocialRound(
  activePlayers: Player[],
  numCourts: number,
  existingRounds: Round[],
  nextRoundNumber: number,
  options: SocialRoundOptions = {}
): Round {
  const random = options.rng ?? Math.random;
  const ignoreSkippedMatches = options.ignoreSkippedMatches === true;
  const neededPlayers = numCourts * 4;
  const pool = [...activePlayers.filter(p => p.active)];

  // Skipped matches are ignored for scheduling history/fairness, but the exact
  // matchup must never be generated again for this session.
  const skippedMatchKeys = new Set<string>();
  if (!ignoreSkippedMatches) {
    existingRounds.forEach(round => {
      round.matches.forEach(match => {
        if (isMatchSkipped(match)) {
          skippedMatchKeys.add(canonicalMatchKey(match.team1, match.team2));
        }
      });
    });
  }

  const scheduledRounds = existingRounds
    .map(round => ({
      ...round,
      matches: ignoreSkippedMatches
        ? round.matches
        : round.matches.filter(match => !isMatchSkipped(match)),
    }))
    .filter(round => round.matches.length > 0);

  // Identify who were partners and who sat out in the very last round
  const lastRound = scheduledRounds.length > 0 ? scheduledRounds[scheduledRounds.length - 1] : null;
  const lastRoundSittingOut = new Set(lastRound ? lastRound.sittingOut : []);
  const lastRoundPartners = new Map<string, string>(); // playerId -> partnerId
  if (lastRound) {
    lastRound.matches.forEach(m => {
      lastRoundPartners.set(m.team1[0], m.team1[1]);
      lastRoundPartners.set(m.team1[1], m.team1[0]);
      lastRoundPartners.set(m.team2[0], m.team2[1]);
      lastRoundPartners.set(m.team2[1], m.team2[0]);
    });
  }

  // Gather historical partner & opponent counts
  const partnerCount: Record<string, Record<string, number>> = {};
  const opponentCount: Record<string, Record<string, number>> = {};
  const sitsCount: Record<string, number> = {};
  const playsCount: Record<string, number> = {};

  pool.forEach(p => {
    partnerCount[p.id] = {};
    opponentCount[p.id] = {};
    sitsCount[p.id] = 0;
    playsCount[p.id] = 0;
  });

  scheduledRounds.forEach(r => {
    r.sittingOut.forEach(id => {
      if (sitsCount[id] !== undefined) sitsCount[id]++;
    });
    r.matches.forEach(m => {
      const [p1, p2] = m.team1;
      const [p3, p4] = m.team2;

      [p1, p2, p3, p4].forEach(id => {
        if (playsCount[id] !== undefined) playsCount[id]++;
      });

      if (partnerCount[p1]) partnerCount[p1][p2] = (partnerCount[p1][p2] || 0) + 1;
      if (partnerCount[p2]) partnerCount[p2][p1] = (partnerCount[p2][p1] || 0) + 1;
      if (partnerCount[p3]) partnerCount[p3][p4] = (partnerCount[p3][p4] || 0) + 1;
      if (partnerCount[p4]) partnerCount[p4][p3] = (partnerCount[p4][p3] || 0) + 1;

      [p1, p2].forEach(pa => {
        [p3, p4].forEach(pb => {
          if (opponentCount[pa]) opponentCount[pa][pb] = (opponentCount[pa][pb] || 0) + 1;
          if (opponentCount[pb]) opponentCount[pb][pa] = (opponentCount[pb][pa] || 0) + 1;
        });
      });
    });
  });

  const activeCount = pool.length;
  const forceFullPlay = isPlayPercentageOverridden(activeCount);
  const playRate = (player: Player) =>
    forceFullPlay ? 1 : clampPlayPercentage(player.playPercentage) / 100;
  const roundsScheduled = scheduledRounds.length;
  const roundIndex = roundsScheduled + 1;
  const playDeficit = (player: Player) =>
    playRate(player) * roundIndex - (playsCount[player.id] || 0);

  const randomOrder = new Map(pool.map(player => [player.id, random()]));
  const orderedPool = [...pool].sort((a, b) => {
    // Full-play players who sat out last round should not sit out again when possible.
    const aReturningFull = playRate(a) >= 1 && lastRoundSittingOut.has(a.id) ? 1 : 0;
    const bReturningFull = playRate(b) >= 1 && lastRoundSittingOut.has(b.id) ? 1 : 0;
    if (aReturningFull !== bReturningFull) return bReturningFull - aReturningFull;
    const deficitDiff = playDeficit(b) - playDeficit(a);
    if (Math.abs(deficitDiff) > 1e-9) return deficitDiff;
    const sitDiff = (sitsCount[b.id] || 0) - (sitsCount[a.id] || 0);
    if (sitDiff !== 0) return sitDiff;
    return randomOrder.get(a.id)! - randomOrder.get(b.id)!;
  });

  const playingCount = Math.floor(Math.min(pool.length, neededPlayers) / 4) * 4;
  const selectedPlayers = orderedPool.slice(0, playingCount);
  const sittingOutIds = orderedPool.slice(playingCount).map(p => p.id);

  const matches: Match[] = [];
  type TeamPair = [Player, Player];
  type PartnerPairing = { pairs: TeamPair[]; repeatCount: number };
  type AssignedMatch = { team1: TeamPair; team2: TeamPair };

  const buildPartnerPairs = (
    remaining: Player[],
    bannedTeamKeys: Set<string>,
    pairingCache: Map<string, PartnerPairing | null>
  ): PartnerPairing | null => {
    if (remaining.length === 0) return { pairs: [], repeatCount: 0 };
    const key = JSON.stringify(remaining.map(player => player.id).sort());
    if (pairingCache.has(key)) return pairingCache.get(key)!;

    const options = remaining.map(player => ({
      player,
      partners: remaining
        .filter(candidate =>
          candidate.id !== player.id &&
          lastRoundPartners.get(player.id) !== candidate.id &&
          !bannedTeamKeys.has(canonicalTeamKey(player.id, candidate.id))
        )
        .sort((a, b) => {
          const countDiff =
            (partnerCount[player.id]?.[a.id] || 0) - (partnerCount[player.id]?.[b.id] || 0);
          return countDiff || randomOrder.get(a.id)! - randomOrder.get(b.id)!;
        }),
    }));
    options.sort((a, b) => a.partners.length - b.partners.length);
    if (options[0].partners.length === 0) {
      pairingCache.set(key, null);
      return null;
    }

    const { player, partners } = options[0];
    let bestPairing: PartnerPairing | null = null;
    for (const partner of partners) {
      const partnerRepeatCount = partnerCount[player.id]?.[partner.id] || 0;
      if (bestPairing && partnerRepeatCount >= bestPairing.repeatCount) continue;
      const nextPairing = buildPartnerPairs(
        remaining.filter(candidate => candidate.id !== player.id && candidate.id !== partner.id),
        bannedTeamKeys,
        pairingCache
      );
      if (!nextPairing) continue;

      const repeatCount = partnerRepeatCount + nextPairing.repeatCount;
      if (!bestPairing || repeatCount < bestPairing.repeatCount) {
        bestPairing = {
          pairs: [[player, partner], ...nextPairing.pairs],
          repeatCount,
        };
      }
      if (bestPairing.repeatCount === 0) break;
    }

    pairingCache.set(key, bestPairing);
    return bestPairing;
  };

  const findPartnerPairs = (
    remaining: Player[],
    bannedTeamKeys: Set<string> = new Set()
  ): PartnerPairing | null => {
    if (remaining.length === 4) {
      const [a, b, c, d] = remaining;
      const candidatePairings: Array<{ pairs: TeamPair[]; tie: number }> = [
        { pairs: [[a, b], [c, d]], tie: random() },
        { pairs: [[a, c], [b, d]], tie: random() },
        { pairs: [[a, d], [b, c]], tie: random() },
      ];
      const pickBest = (respectLastRound: boolean): PartnerPairing | null => {
        let best: PartnerPairing | null = null;
        let bestTie = Infinity;
        for (const candidate of candidatePairings) {
          const pairs = candidate.pairs;
          if (
            pairs.some(([x, y]) =>
              bannedTeamKeys.has(canonicalTeamKey(x.id, y.id)) ||
              (respectLastRound && lastRoundPartners.get(x.id) === y.id)
            )
          ) {
            continue;
          }
          if (
            skippedMatchKeys.has(
              canonicalMatchKey(
                [pairs[0][0].id, pairs[0][1].id],
                [pairs[1][0].id, pairs[1][1].id]
              )
            )
          ) {
            continue;
          }
          const repeatCount = pairs.reduce(
            (sum, [x, y]) => sum + (partnerCount[x.id]?.[y.id] || 0),
            0
          );
          if (
            !best ||
            repeatCount < best.repeatCount ||
            (repeatCount === best.repeatCount && candidate.tie < bestTie)
          ) {
            best = { pairs, repeatCount };
            bestTie = candidate.tie;
          }
        }
        return best;
      };
      return pickBest(true) ?? pickBest(false);
    }
    return buildPartnerPairs(remaining, bannedTeamKeys, new Map());
  };

  const opponentScore = (team1: TeamPair, team2: TeamPair) =>
    (opponentCount[team1[0].id]?.[team2[0].id] || 0) +
    (opponentCount[team1[0].id]?.[team2[1].id] || 0) +
    (opponentCount[team1[1].id]?.[team2[0].id] || 0) +
    (opponentCount[team1[1].id]?.[team2[1].id] || 0);

  const failedAssignmentKeys = new Set<string>();
  const assignOpponents = (pairs: TeamPair[]): AssignedMatch[] | null => {
    if (pairs.length === 0) return [];
    const assignmentKey = pairs
      .map(([a, b]) => canonicalTeamKey(a.id, b.id))
      .sort()
      .join('+');
    if (failedAssignmentKeys.has(assignmentKey)) return null;

    const first = pairs[0];
    const candidates = pairs
      .slice(1)
      .map((pair, index) => ({
        pair,
        index: index + 1,
        score: opponentScore(first, pair),
      }))
      .sort(
        (a, b) =>
          a.score - b.score ||
          randomOrder.get(a.pair[0].id)! - randomOrder.get(b.pair[0].id)!
      );

    for (const candidate of candidates) {
      if (
        skippedMatchKeys.has(
          canonicalMatchKey(
            [first[0].id, first[1].id],
            [candidate.pair[0].id, candidate.pair[1].id]
          )
        )
      ) {
        continue;
      }
      const rest = pairs.slice(1).filter((_, idx) => idx !== candidate.index - 1);
      const restMatches = assignOpponents(rest);
      if (restMatches) {
        return [{ team1: first, team2: candidate.pair }, ...restMatches];
      }
    }

    failedAssignmentKeys.add(assignmentKey);
    return null;
  };

  let bestPairing = findPartnerPairs(selectedPlayers);
  if (!bestPairing && selectedPlayers.length > 0) {
    throw new Error('Unable to generate a round without back-to-back partners.');
  }

  let assignedMatches = bestPairing ? assignOpponents(bestPairing.pairs) : [];
  if (!assignedMatches && selectedPlayers.length >= 8) {
    // Fallback: ban the original teams from skipped matchups so the exact
    // matchup cannot be recreated, then search for another partner pairing.
    const bannedTeamKeys = new Set<string>();
    existingRounds.forEach(round => {
      round.matches.forEach(match => {
        if (ignoreSkippedMatches || !isMatchSkipped(match)) return;
        const participants = [...match.team1, ...match.team2];
        if (!participants.every(id => selectedPlayers.some(p => p.id === id))) return;
        bannedTeamKeys.add(canonicalTeamKey(match.team1[0], match.team1[1]));
        bannedTeamKeys.add(canonicalTeamKey(match.team2[0], match.team2[1]));
      });
    });
    bestPairing = findPartnerPairs(selectedPlayers, bannedTeamKeys);
    assignedMatches = bestPairing ? assignOpponents(bestPairing.pairs) : null;
  }
  if (!assignedMatches) {
    throw new Error('Unable to generate a round without repeating a skipped matchup.');
  }

  assignedMatches.forEach(({ team1, team2 }, index) => {
    matches.push({
      id: `m_${nextRoundNumber}_c${index + 1}_${Date.now()}`,
      courtNumber: index + 1,
      team1: [team1[0].id, team1[1].id],
      team2: [team2[0].id, team2[1].id],
      score: { completed: false },
    });
  });

  return {
    id: `round_${nextRoundNumber}_${Date.now()}`,
    roundNumber: nextRoundNumber,
    matches,
    sittingOut: sittingOutIds,
    timestamp: Date.now(),
    mode: 'social',
  };
}

/**
 * Tournament Seeding Round Generator
 */
export function generateTournamentSeedingRound(
  activePlayers: Player[],
  numCourts: number,
  existingRounds: Round[],
  nextRoundNumber: number
): Round {
  const round = generateSocialRound(activePlayers, numCourts, existingRounds, nextRoundNumber);
  round.mode = 'tournament';
  return round;
}

export interface TournamentStandingsRow {
  playerId: string;
  name: string;
  gamesPlayed: number;
  wins: number;
  losses: number;
  winRate: number;
  pointsFor: number;
  pointsAgainst: number;
  pointDiff: number;
  rank: number;
}

export function computeTournamentStandings(players: Player[], rounds: Round[]): TournamentStandingsRow[] {
  const stats = computePlayerStats(players, rounds);

  stats.sort((a, b) => {
    if (b.wins !== a.wins) return b.wins - a.wins;
    if (b.pointDiff !== a.pointDiff) return b.pointDiff - a.pointDiff;
    if (b.pointsFor !== a.pointsFor) return b.pointsFor - a.pointsFor;
    return a.gamesPlayed - b.gamesPlayed;
  });

  return stats.map((s, idx) => ({
    ...s,
    rank: idx + 1,
  }));
}

export function generateBracketRounds(
  standings: TournamentStandingsRow[],
  numCourts: number,
  nextRoundNumber: number,
  settings: TournamentSettings
): Round[] {
  const rounds: Round[] = [];
  const topPlayers = standings.slice(0, Math.min(standings.length, numCourts * 4));

  if (topPlayers.length < 4) {
    return [];
  }

  const matches: Match[] = [];
  if (topPlayers.length >= 8 && numCourts >= 2) {
    const p1 = topPlayers[0].playerId;
    const p2 = topPlayers[1].playerId;
    const p3 = topPlayers[2].playerId;
    const p4 = topPlayers[3].playerId;
    const p5 = topPlayers[4].playerId;
    const p6 = topPlayers[5].playerId;
    const p7 = topPlayers[6].playerId;
    const p8 = topPlayers[7].playerId;

    if (settings.bracketFormat === 'balanced_pairs') {
      matches.push({
        id: `bracket_sf1_${Date.now()}`,
        courtNumber: 1,
        team1: [p1, p8],
        team2: [p4, p5],
        score: { completed: false },
      });
      matches.push({
        id: `bracket_sf2_${Date.now()}`,
        courtNumber: 2,
        team1: [p2, p7],
        team2: [p3, p6],
        score: { completed: false },
      });
    } else {
      matches.push({
        id: `bracket_sf1_${Date.now()}`,
        courtNumber: 1,
        team1: [p1, p2],
        team2: [p7, p8],
        score: { completed: false },
      });
      matches.push({
        id: `bracket_sf2_${Date.now()}`,
        courtNumber: 2,
        team1: [p3, p4],
        team2: [p5, p6],
        score: { completed: false },
      });
    }

    const sitting = topPlayers.slice(8).map(p => p.playerId);
    rounds.push({
      id: `round_bracket_semis_${Date.now()}`,
      roundNumber: nextRoundNumber,
      matches,
      sittingOut: sitting,
      timestamp: Date.now(),
      mode: 'tournament',
      stageName: 'Championship Semifinals',
    });
  } else {
    const p1 = topPlayers[0].playerId;
    const p2 = topPlayers[1].playerId;
    const p3 = topPlayers[2].playerId;
    const p4 = topPlayers[3].playerId;

    matches.push({
      id: `bracket_final_${Date.now()}`,
      courtNumber: 1,
      team1: [p1, p3],
      team2: [p2, p4],
      score: { completed: false },
    });

    const sitting = topPlayers.slice(4).map(p => p.playerId);
    rounds.push({
      id: `round_bracket_final_${Date.now()}`,
      roundNumber: nextRoundNumber,
      matches,
      sittingOut: sitting,
      timestamp: Date.now(),
      mode: 'tournament',
      stageName: 'Championship Final',
    });
  }

  return rounds;
}
