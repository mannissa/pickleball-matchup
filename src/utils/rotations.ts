import type { Player, Round, Match, PlayerStats, TournamentSettings } from '../types';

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
      const isCompleted = m.score && m.score.completed;
      const t1Score = m.score?.team1Score || 0;
      const t2Score = m.score?.team2Score || 0;

      const team1Won = isCompleted && t1Score > t2Score;
      const team2Won = isCompleted && t2Score > t1Score;

      [m.team1[0], m.team1[1]].forEach(pid => {
        if (statsMap[pid]) {
          statsMap[pid].gamesPlayed += 1;
          statsMap[pid].pointsFor += t1Score;
          statsMap[pid].pointsAgainst += t2Score;
          if (isCompleted) {
            if (team1Won) statsMap[pid].wins += 1;
            else if (team2Won) statsMap[pid].losses += 1;
          }
        }
      });

      [m.team2[0], m.team2[1]].forEach(pid => {
        if (statsMap[pid]) {
          statsMap[pid].gamesPlayed += 1;
          statsMap[pid].pointsFor += t2Score;
          statsMap[pid].pointsAgainst += t1Score;
          if (isCompleted) {
            if (team2Won) statsMap[pid].wins += 1;
            else if (team1Won) statsMap[pid].losses += 1;
          }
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
 * Minimizes repeat partners and opponents while prioritizing players who have sat out the most.
 */
export function generateSocialRound(
  activePlayers: Player[],
  numCourts: number,
  existingRounds: Round[],
  nextRoundNumber: number
): Round {
  const neededPlayers = numCourts * 4;
  const pool = [...activePlayers.filter(p => p.active)];

  // Gather past pairing & opponent statistics
  const partnerCount: Record<string, Record<string, number>> = {};
  const opponentCount: Record<string, Record<string, number>> = {};
  const sitsCount: Record<string, number> = {};

  pool.forEach(p => {
    partnerCount[p.id] = {};
    opponentCount[p.id] = {};
    sitsCount[p.id] = 0;
  });

  existingRounds.forEach(r => {
    r.sittingOut.forEach(id => {
      if (sitsCount[id] !== undefined) sitsCount[id]++;
    });
    r.matches.forEach(m => {
      const [p1, p2] = m.team1;
      const [p3, p4] = m.team2;

      // Partners
      if (partnerCount[p1]) partnerCount[p1][p2] = (partnerCount[p1][p2] || 0) + 1;
      if (partnerCount[p2]) partnerCount[p2][p1] = (partnerCount[p2][p1] || 0) + 1;
      if (partnerCount[p3]) partnerCount[p3][p4] = (partnerCount[p3][p4] || 0) + 1;
      if (partnerCount[p4]) partnerCount[p4][p3] = (partnerCount[p4][p3] || 0) + 1;

      // Opponents
      [p1, p2].forEach(pa => {
        [p3, p4].forEach(pb => {
          if (opponentCount[pa]) opponentCount[pa][pb] = (opponentCount[pa][pb] || 0) + 1;
          if (opponentCount[pb]) opponentCount[pb][pa] = (opponentCount[pb][pa] || 0) + 1;
        });
      });
    });
  });

  // Sort pool by sits (descending) so players who sat out more get priority, then random shuffle for ties
  pool.sort((a, b) => {
    const diff = (sitsCount[b.id] || 0) - (sitsCount[a.id] || 0);
    if (diff !== 0) return diff;
    return Math.random() - 0.5;
  });

  const playingCount = Math.min(pool.length, neededPlayers);
  const selectedPlayers = pool.slice(0, playingCount);
  const sittingOutIds = pool.slice(playingCount).map(p => p.id);

  const matches: Match[] = [];
  let courtIdx = 1;
  const unassigned = [...selectedPlayers];

  while (unassigned.length >= 4 && courtIdx <= numCourts) {
    const p1 = unassigned.shift()!;

    unassigned.sort((a, b) => {
      const countA = partnerCount[p1.id]?.[a.id] || 0;
      const countB = partnerCount[p1.id]?.[b.id] || 0;
      if (countA !== countB) return countA - countB;
      return Math.random() - 0.5;
    });
    const p2 = unassigned.shift()!;

    unassigned.sort((a, b) => {
      const oppA = (opponentCount[p1.id]?.[a.id] || 0) + (opponentCount[p2.id]?.[a.id] || 0);
      const oppB = (opponentCount[p1.id]?.[b.id] || 0) + (opponentCount[p2.id]?.[b.id] || 0);
      if (oppA !== oppB) return oppA - oppB;
      return Math.random() - 0.5;
    });
    const p3 = unassigned.shift()!;

    unassigned.sort((a, b) => {
      const pCountA = partnerCount[p3.id]?.[a.id] || 0;
      const pCountB = partnerCount[p3.id]?.[b.id] || 0;
      if (pCountA !== pCountB) return pCountA - pCountB;
      return Math.random() - 0.5;
    });
    const p4 = unassigned.shift()!;

    matches.push({
      id: `m_${nextRoundNumber}_c${courtIdx}_${Date.now()}`,
      courtNumber: courtIdx,
      team1: [p1.id, p2.id],
      team2: [p3.id, p4.id],
      score: { team1Score: 0, team2Score: 0, completed: false },
    });

    courtIdx++;
  }

  if (unassigned.length > 0) {
    unassigned.forEach(p => sittingOutIds.push(p.id));
  }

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
  nextRoundNumber: number,
  _roundIdxInStage: number = 0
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
        score: { team1Score: 0, team2Score: 0, completed: false },
      });
      matches.push({
        id: `bracket_sf2_${Date.now()}`,
        courtNumber: 2,
        team1: [p2, p7],
        team2: [p3, p6],
        score: { team1Score: 0, team2Score: 0, completed: false },
      });
    } else {
      matches.push({
        id: `bracket_sf1_${Date.now()}`,
        courtNumber: 1,
        team1: [p1, p2],
        team2: [p7, p8],
        score: { team1Score: 0, team2Score: 0, completed: false },
      });
      matches.push({
        id: `bracket_sf2_${Date.now()}`,
        courtNumber: 2,
        team1: [p3, p4],
        team2: [p5, p6],
        score: { team1Score: 0, team2Score: 0, completed: false },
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
      score: { team1Score: 0, team2Score: 0, completed: false },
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
