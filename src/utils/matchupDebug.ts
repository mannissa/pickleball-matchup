import type { Match, Player, SessionState } from '../types';
import {
  clampPlayPercentage,
  generateSocialRound,
  getEffectivePlayPercentage,
  getMatchKey,
  isMatchCompleted,
  isMatchSkipped,
  isPlayPercentageOverridden,
} from './rotations';

function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashSeed(text: string): number {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function formatTeams(
  match: Pick<Match, 'team1' | 'team2'>,
  nameOf: (id: string) => string
): string {
  return `${nameOf(match.team1[0])} & ${nameOf(match.team1[1])} vs ${nameOf(match.team2[0])} & ${nameOf(match.team2[1])}`;
}

function describeMatchStatus(match: Match): string {
  if (isMatchSkipped(match)) return 'SKIPPED';
  const t1 = match.score?.team1Score;
  const t2 = match.score?.team2Score;
  if (isMatchCompleted(match)) return `COMPLETED ${t1}-${t2}`;
  if (t1 === 0 && t2 === 0) return '0-0 NOT COMPLETED (treated as upcoming)';
  if (t1 !== undefined || t2 !== undefined) {
    return `UPCOMING (partial score ${t1 ?? 'TBD'}-${t2 ?? 'TBD'})`;
  }
  return 'UPCOMING (TBD)';
}

function formatSits(ids: string[], nameOf: (id: string) => string): string {
  return ids.length > 0 ? ids.map(nameOf).join(', ') : 'none';
}

function formatMatchList(roundMatches: Match[], nameOf: (id: string) => string): string[] {
  return roundMatches
    .slice()
    .sort((a, b) => a.courtNumber - b.courtNumber)
    .map(match => `Court ${match.courtNumber}: ${formatTeams(match, nameOf)}`);
}

/**
 * Produces a readable debug report for the social matchup algorithm:
 * match statuses, skip state, the scheduling history the generator sees, and
 * deterministic baseline-vs-adjusted simulations for future rounds.
 */
export function buildSessionMatchupDebug(
  players: Player[],
  session: SessionState,
  label: string,
  allSessions: SessionState[] = [session]
): string {
  const nameOf = (id: string) => {
    const found = players.find(player => player.id === id);
    return found ? found.name : `Unknown(${id})`;
  };

  const activePlayers = players.filter(player => player.active);
  const activeCount = activePlayers.length;
  const override = isPlayPercentageOverridden(activeCount);
  const lines: string[] = [];

  lines.push(`=== ${label}: ${session.name} ===`);
  lines.push(`Session ID: ${session.id} | Courts: ${session.numCourts} | Play to: ${session.targetScore ?? 11}`);
  if (session.playPercentageStartRound !== undefined) {
    lines.push(`Current play-percentage target starts at Round ${session.playPercentageStartRound}`);
  }
  if (session.matchupHistoryStartRound !== undefined) {
    lines.push(`Current matchup-history window starts at Round ${session.matchupHistoryStartRound}`);
  }
  lines.push(
    `Active players (${activeCount}): ${
      activePlayers.length > 0
        ? activePlayers
            .map(player => {
              const raw = clampPlayPercentage(player.playPercentage);
              const effective = getEffectivePlayPercentage(player, activeCount);
              return `${player.name} (raw ${raw}% -> effective ${effective}%)`;
            })
            .join(', ')
        : 'none'
    }`
  );
  const regenerationHistory = session.regenerationHistory ?? [];
  lines.push('', 'MATCH REGENERATION HISTORY:');
  if (regenerationHistory.length === 0) {
    lines.push('  No regenerations recorded');
  } else {
    regenerationHistory.forEach(regeneration => {
        lines.push(
          `  ${new Date(regeneration.timestamp).toISOString()} | replaced ${regeneration.replacedMatches} upcoming games with ${regeneration.generatedMatches} new games`
        );
        regeneration.changes.forEach(change => lines.push(`    - ${change}`));
    });
  }
  if (override) {
    lines.push('Play percentage override: ACTIVE (active player count is a multiple of 4, all effective rates are 100%)');
  }

  const sortedRounds = [...session.rounds].sort((a, b) => a.roundNumber - b.roundNumber);
  const skippedEntries = sortedRounds.flatMap(round =>
    round.matches
      .filter(match => isMatchSkipped(match))
      .map(match => ({ round, match }))
  );
  const activeSkippedBans = skippedEntries.filter(({ round }) =>
    session.matchupHistoryStartRound === undefined ||
    round.roundNumber >= session.matchupHistoryStartRound
  );
  const skippedMatchKeys = new Set(activeSkippedBans.map(({ match }) => getMatchKey(match)));
  const skippedMatchDetails = new Map(
    activeSkippedBans.map(({ round, match }) => [
      getMatchKey(match),
      `Round ${round.roundNumber} Court ${match.courtNumber} (${formatTeams(match, nameOf)})`,
    ])
  );

  lines.push('', 'MATCH ORDER / STATUS:');
  if (sortedRounds.length === 0) {
    lines.push('  (no rounds scheduled)');
  } else {
    sortedRounds.forEach(round => {
      lines.push(`  Round ${round.roundNumber} | Sitting out: ${formatSits(round.sittingOut, nameOf)}`);
      const sortedMatches = [...round.matches].sort((a, b) => a.courtNumber - b.courtNumber);
      if (sortedMatches.length === 0) {
        lines.push('    (no matches)');
      } else {
        sortedMatches.forEach(match => {
          lines.push(
            `    Court ${match.courtNumber}: ${formatTeams(match, nameOf)} | ${describeMatchStatus(match)}`
          );
        });
      }
    });
  }

  let completedCount = 0;
  let upcomingCount = 0;
  let skippedCount = 0;
  let zeroZeroCount = 0;
  session.rounds.forEach(round => {
    round.matches.forEach(match => {
      if (isMatchSkipped(match)) {
        skippedCount++;
      } else if (isMatchCompleted(match)) {
        completedCount++;
      } else {
        upcomingCount++;
        if (match.score?.team1Score === 0 && match.score?.team2Score === 0) zeroZeroCount++;
      }
    });
  });
  lines.push(
    '',
    `MATCH COUNTS: completed=${completedCount}, upcoming/unplayed=${upcomingCount} (0-0=${zeroZeroCount}), skipped=${skippedCount}`
  );

  lines.push('', 'SKIPPED VS NOT SKIPPED:');
  if (skippedEntries.length === 0) {
    lines.push('  Skipped matches: none');
  } else {
    lines.push(`  Skipped matches (${skippedEntries.length}) — excluded from stats/games played and scheduling history:`);
    skippedEntries.forEach(({ round, match }) => {
      lines.push(
        `    - Round ${round.roundNumber} Court ${match.courtNumber}: ${formatTeams(match, nameOf)} | matchup ban=${
          activeSkippedBans.some(entry => entry.round.id === round.id && entry.match.id === match.id)
            ? 'active'
            : 'ignored before current regeneration'
        }`
      );
    });
  }
  lines.push(
    `  Not skipped (${completedCount + upcomingCount}): completed=${completedCount}, upcoming/unplayed=${upcomingCount}`
  );

  // Lifetime stats across all sessions for players who participated in this session.
  const sessionParticipantIds = new Set<string>();
  session.rounds.forEach(round => {
    round.sittingOut.forEach(id => sessionParticipantIds.add(id));
    round.matches.forEach(match => {
      match.team1.forEach(id => sessionParticipantIds.add(id));
      match.team2.forEach(id => sessionParticipantIds.add(id));
    });
  });

  const uniqueSessions = new Map<string, SessionState>();
  allSessions.forEach(candidate => {
    if (!uniqueSessions.has(candidate.id)) uniqueSessions.set(candidate.id, candidate);
  });
  if (!uniqueSessions.has(session.id)) uniqueSessions.set(session.id, session);

  const lifetimeStats = new Map<string, {
    sessions: number;
    games: number;
    wins: number;
    losses: number;
    pointsFor: number;
    pointsAgainst: number;
  }>();
  const ensureLifetime = (id: string) => {
    let stats = lifetimeStats.get(id);
    if (!stats) {
      stats = { sessions: 0, games: 0, wins: 0, losses: 0, pointsFor: 0, pointsAgainst: 0 };
      lifetimeStats.set(id, stats);
    }
    return stats;
  };

  uniqueSessions.forEach(candidate => {
    const participantIds = new Set<string>();
    candidate.rounds.forEach(round => {
      round.sittingOut.forEach(id => participantIds.add(id));
      round.matches.forEach(match => {
        match.team1.forEach(id => participantIds.add(id));
        match.team2.forEach(id => participantIds.add(id));
      });
    });
    participantIds.forEach(id => {
      ensureLifetime(id).sessions += 1;
    });
    candidate.rounds.forEach(round => {
      round.matches.forEach(match => {
        if (!isMatchCompleted(match)) return;
        const t1 = match.score?.team1Score ?? 0;
        const t2 = match.score?.team2Score ?? 0;
        const team1Won = t1 > t2;
        const team2Won = t2 > t1;
        [match.team1[0], match.team1[1]].forEach(id => {
          const stats = ensureLifetime(id);
          stats.games += 1;
          stats.pointsFor += t1;
          stats.pointsAgainst += t2;
          if (team1Won) stats.wins += 1;
          else if (team2Won) stats.losses += 1;
        });
        [match.team2[0], match.team2[1]].forEach(id => {
          const stats = ensureLifetime(id);
          stats.games += 1;
          stats.pointsFor += t2;
          stats.pointsAgainst += t1;
          if (team2Won) stats.wins += 1;
          else if (team1Won) stats.losses += 1;
        });
      });
    });
  });

  lines.push(
    '',
    'LIFETIME STATS FOR SESSION PARTICIPANTS (all sessions; completed matches only; skipped/0-0 excluded):'
  );
  if (sessionParticipantIds.size === 0) {
    lines.push('  (no players recorded in this session)');
  } else {
    [...sessionParticipantIds]
      .sort((a, b) => nameOf(a).localeCompare(nameOf(b)))
      .forEach(id => {
        const stats = ensureLifetime(id);
        const winRate = stats.games > 0 ? Math.round((stats.wins / stats.games) * 100) : 0;
        const pointDiff = stats.pointsFor - stats.pointsAgainst;
        lines.push(
          `  - ${nameOf(id)}: sessions=${stats.sessions} | games=${stats.games} | record=${stats.wins}-${stats.losses} (${winRate}%) | points for=${stats.pointsFor}, against=${stats.pointsAgainst}, diff=${
            pointDiff > 0 ? `+${pointDiff}` : pointDiff
          }`
        );
      });
  }

  // Scheduling state as seen by the next generateSocialRound call.
  const scheduledRounds = sortedRounds
    .filter(round =>
      session.matchupHistoryStartRound === undefined ||
      round.roundNumber >= session.matchupHistoryStartRound
    )
    .map(round => ({
      ...round,
      matches: round.matches.filter(match => !isMatchSkipped(match)),
    }))
    .filter(round => round.matches.length > 0);
  const percentageBaselineRound = session.playPercentageStartRound;
  const percentageRounds = percentageBaselineRound === undefined
    ? scheduledRounds
    : scheduledRounds.filter(round => round.roundNumber >= percentageBaselineRound);

  const partnerCount: Record<string, Record<string, number>> = {};
  const opponentCount: Record<string, Record<string, number>> = {};
  const playsCount: Record<string, number> = {};
  const percentagePlaysCount: Record<string, number> = {};
  const sitsCount: Record<string, number> = {};
  activePlayers.forEach(player => {
    partnerCount[player.id] = {};
    opponentCount[player.id] = {};
    playsCount[player.id] = 0;
    percentagePlaysCount[player.id] = 0;
    sitsCount[player.id] = 0;
  });

  scheduledRounds.forEach(round => {
    round.sittingOut.forEach(id => {
      if (sitsCount[id] !== undefined) sitsCount[id]++;
    });
    round.matches.forEach(match => {
      const [p1, p2] = match.team1;
      const [p3, p4] = match.team2;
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

  percentageRounds.forEach(round => {
    round.matches.forEach(match => {
      [...match.team1, ...match.team2].forEach(id => {
        if (percentagePlaysCount[id] !== undefined) percentagePlaysCount[id]++;
      });
    });
  });

  const lastScheduledRound = scheduledRounds.length > 0 ? scheduledRounds[scheduledRounds.length - 1] : null;
  const lastRoundPartners: string[] = [];
  if (lastScheduledRound) {
    const seen = new Set<string>();
    lastScheduledRound.matches.forEach(match => {
      [
        [match.team1[0], match.team1[1]],
        [match.team2[0], match.team2[1]],
      ].forEach(([a, b]) => {
        const key = a < b ? `${a}|${b}` : `${b}|${a}`;
        if (seen.has(key)) return;
        seen.add(key);
        lastRoundPartners.push(`${nameOf(a)} & ${nameOf(b)}`);
      });
    });
  }

  lines.push('', 'SCHEDULING STATE SEEN BY GENERATOR (skipped matches excluded):');
  lines.push(
    `  Counted rounds: ${scheduledRounds.length} | play-percentage window rounds: ${percentageRounds.length}${
      lastScheduledRound ? ` | Last counted round: Round ${lastScheduledRound.roundNumber}` : ''
    }`
  );
  lines.push(
    `  Back-to-back partner pairs blocked from last counted round: ${
      lastRoundPartners.length > 0 ? lastRoundPartners.join('; ') : 'none'
    }`
  );
  lines.push(
    `  Last counted round sitting out: ${
      lastScheduledRound ? formatSits(lastScheduledRound.sittingOut, nameOf) : 'none'
    }`
  );
  activePlayers.forEach(player => {
    const effective = getEffectivePlayPercentage(player, activeCount);
    const rate = override ? 1 : clampPlayPercentage(player.playPercentage) / 100;
    const deficit = rate * (percentageRounds.length + 1) - (percentagePlaysCount[player.id] || 0);
    const partners = Object.entries(partnerCount[player.id] || {})
      .filter(([, count]) => count > 0)
      .map(([id, count]) => `${nameOf(id)} x${count}`)
      .join(', ');
    const opponents = Object.entries(opponentCount[player.id] || {})
      .filter(([, count]) => count > 0)
      .map(([id, count]) => `${nameOf(id)} x${count}`)
      .join(', ');
    lines.push(
      `  - ${player.name}: effective ${effective}% | total plays=${playsCount[player.id] || 0} | target-window plays=${
        percentagePlaysCount[player.id] || 0
      } | sits=${
        sitsCount[player.id] || 0
      } | next-round play deficit=${deficit.toFixed(2)} | partners=[${partners || 'none'}] | opponents=[${
        opponents || 'none'
      }]`
    );
  });

  lines.push(
    '',
    'FUTURE MATCHUP ADJUSTMENTS (next 3 rounds simulated from current state with identical seeded randomness; baseline ignores skipped matches, adjusted applies skips and bans within the current regeneration window):'
  );
  if (skippedEntries.length === 0) {
    lines.push('  No skipped matches in this session, so skip rules do not adjust future matchups.');
  } else if (activePlayers.length < 4) {
    lines.push('  Cannot simulate future rounds: fewer than 4 active players.');
  } else {
    lines.push(
      `  Skipped matchup bans in effect: ${activeSkippedBans.length === 0
        ? 'none (no skipped matchup bans in the current regeneration window)'
        : activeSkippedBans
        .map(({ round, match }) => `Round ${round.roundNumber} Court ${match.courtNumber}: ${formatTeams(match, nameOf)}`)
        .join('; ')}`
    );
    const maxRoundNumber = sortedRounds.reduce((max, round) => Math.max(max, round.roundNumber), 0);
    const baselineRounds = [...session.rounds];
    const adjustedRounds = [...session.rounds];

    for (let i = 0; i < 3; i++) {
      const roundNumber = maxRoundNumber + 1 + i;
      const seed = hashSeed(`${session.id}|${roundNumber}`);
      let baselineRound;
      let adjustedRound;
      try {
        baselineRound = generateSocialRound(players, session.numCourts, baselineRounds, roundNumber, {
          rng: createSeededRng(seed),
          ignoreSkippedMatches: true,
          percentageBaselineRound: session.playPercentageStartRound,
          matchupHistoryStartRound: session.matchupHistoryStartRound,
        });
      } catch (error) {
        lines.push(
          `  Round ${roundNumber}: baseline simulation failed: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
        break;
      }
      try {
        adjustedRound = generateSocialRound(players, session.numCourts, adjustedRounds, roundNumber, {
          rng: createSeededRng(seed),
          percentageBaselineRound: session.playPercentageStartRound,
          matchupHistoryStartRound: session.matchupHistoryStartRound,
        });
      } catch (error) {
        lines.push(
          `  Round ${roundNumber}: adjusted simulation failed: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
        break;
      }

      baselineRounds.push(baselineRound);
      adjustedRounds.push(adjustedRound);

      const baselineSorted = [...baselineRound.matches].sort((a, b) => a.courtNumber - b.courtNumber);
      const adjustedSorted = [...adjustedRound.matches].sort((a, b) => a.courtNumber - b.courtNumber);
      const sameSits =
        baselineRound.sittingOut.slice().sort().join('|') ===
        adjustedRound.sittingOut.slice().sort().join('|');
      const sameMatches =
        baselineSorted.length === adjustedSorted.length &&
        baselineSorted.every(
          (baselineMatch, index) =>
            getMatchKey(baselineMatch) === getMatchKey(adjustedSorted[index])
        );

      if (sameMatches && sameSits) {
        lines.push(`  Round ${roundNumber}: no adjustment (same matchups and sits as baseline)`);
        formatMatchList(adjustedSorted, nameOf).forEach(line => lines.push(`    ${line}`));
        lines.push(`    Sits: ${formatSits(adjustedRound.sittingOut, nameOf)}`);
        continue;
      }

      lines.push(`  Round ${roundNumber}: ADJUSTED`);
      lines.push('    Baseline (if skipped matches were not skipped and no bans):');
      lines.push(`      Sits: ${formatSits(baselineRound.sittingOut, nameOf)}`);
      formatMatchList(baselineSorted, nameOf).forEach(line => lines.push(`      ${line}`));
      lines.push('    Adjusted (actual skip rules):');
      lines.push(`      Sits: ${formatSits(adjustedRound.sittingOut, nameOf)}`);
      formatMatchList(adjustedSorted, nameOf).forEach(line => lines.push(`      ${line}`));

      const reasons: string[] = [];
      const maxMatchCount = Math.max(baselineSorted.length, adjustedSorted.length);
      for (let matchIndex = 0; matchIndex < maxMatchCount; matchIndex++) {
        const baselineMatch = baselineSorted[matchIndex];
        const adjustedMatch = adjustedSorted[matchIndex];
        if (baselineMatch && adjustedMatch && getMatchKey(baselineMatch) === getMatchKey(adjustedMatch)) {
          continue;
        }
        const courtNumber = baselineMatch?.courtNumber ?? adjustedMatch?.courtNumber ?? matchIndex + 1;
        const baselineText = baselineMatch ? formatTeams(baselineMatch, nameOf) : '(no match)';
        const adjustedText = adjustedMatch ? formatTeams(adjustedMatch, nameOf) : '(no match)';
        const matchReasons: string[] = [];
        if (baselineMatch && skippedMatchKeys.has(getMatchKey(baselineMatch))) {
          matchReasons.push(
            `baseline would repeat skipped matchup ${skippedMatchDetails.get(getMatchKey(baselineMatch)) ?? formatTeams(baselineMatch, nameOf)}, which is banned in the current regeneration window`
          );
        }
        if (!baselineMatch || !adjustedMatch) {
          matchReasons.push('match count/court assignment changed');
        }
        if (matchReasons.length === 0) {
          matchReasons.push(
            'skipped match was excluded from partner/opponent/play-count and back-to-back history, changing the pairing choice'
          );
        }
        reasons.push(
          `Court ${courtNumber}: baseline ${baselineText} -> adjusted ${adjustedText} | reason: ${matchReasons.join('; ')}`
        );
      }
      if (!sameSits) {
        reasons.push(
          `Sitting out changed: baseline [${formatSits(baselineRound.sittingOut, nameOf)}] -> adjusted [${formatSits(
            adjustedRound.sittingOut,
            nameOf
          )}] | reason: skipped match excluded from play-count history, changing play-deficit/sit selection`
        );
      }
      if (reasons.length === 0) {
        reasons.push('pairing/order changed because skip rules altered the scheduling history');
      }
      reasons.forEach(reason => lines.push(`    - ${reason}`));
    }
  }

  return lines.join('\n');
}
