import { useState, useEffect, useRef } from 'react';
import { Play, Trophy, Users, History as HistoryIcon, Settings as SettingsIcon, Plus, Trash2, Check, X, RefreshCw, SkipForward, Undo2, ChevronDown } from 'lucide-react';
import type {
  Player,
  Match,
  Round,
  SessionState,
  AppSettings,
  PlayerStats,
  ScheduleRegeneration,
} from '../types';
import {
  clampPlayPercentage,
  computePlayerStats,
  generateSocialRound,
  getEffectivePlayPercentage,
  getMatchKey,
  isMatchCompleted,
  isMatchSkipped,
  isPlayPercentageOverridden,
  isSessionFinished,
} from '../utils/rotations';
import { playSound } from '../utils/storage';
import { buildSessionMatchupDebug } from '../utils/matchupDebug';
import { parseSpokenManualMatch, parseSpokenMatchScore } from '../utils/voiceInput';
import { VoiceInputButton } from './VoiceInputButton';

interface AppProps {
  players: Player[];
  setPlayers: React.Dispatch<React.SetStateAction<Player[]>>;
  archivedPlayers: Player[];
  setArchivedPlayers: React.Dispatch<React.SetStateAction<Player[]>>;
  settings: AppSettings;
  setSettings: React.Dispatch<React.SetStateAction<AppSettings>>;
  sessions: SessionState[];
  setSessions: React.Dispatch<React.SetStateAction<SessionState[]>>;
  setDeletedSessionIds: React.Dispatch<React.SetStateAction<string[]>>;
  setDeletedPlayerNames: React.Dispatch<React.SetStateAction<string[]>>;
  activeSession: SessionState | null;
  setActiveSession: React.Dispatch<React.SetStateAction<SessionState | null>>;
  cloudSyncReady: boolean;
  forceReloadAllDevices: () => Promise<boolean>;
}

function normalizePlayerName(name: string): string {
  return name.trim().toLowerCase();
}

const PLACING_RULE_DESCRIPTION =
  'Placing is based on win percentage (wins / games played). If tied, the higher average point differential ((points for - points against) / games played) ranks higher.';

const MANUAL_MATCH_SLOTS: Array<{ index: 0 | 1 | 2 | 3; label: string; team: 1 | 2 }> = [
  { index: 0, label: 'Team 1 Player 1', team: 1 },
  { index: 1, label: 'Team 1 Player 2', team: 1 },
  { index: 2, label: 'Team 2 Player 1', team: 2 },
  { index: 3, label: 'Team 2 Player 2', team: 2 },
];

function averagePointDiff(stats: PlayerStats): number {
  return stats.gamesPlayed > 0 ? stats.pointDiff / stats.gamesPlayed : 0;
}

function formatWinRate(stats: PlayerStats): string {
  const winRate = stats.gamesPlayed > 0 ? (stats.wins / stats.gamesPlayed) * 100 : 0;
  return `${winRate.toFixed(1)}%`;
}

function formatAveragePointDiff(stats: PlayerStats): string {
  const average = averagePointDiff(stats);
  return `${average > 0 ? '+' : ''}${average.toFixed(2)}`;
}

function comparePlayerStats(a: PlayerStats, b: PlayerStats): number {
  if (a.gamesPlayed === 0 && b.gamesPlayed > 0) return 1;
  if (b.gamesPlayed === 0 && a.gamesPlayed > 0) return -1;

  const aWinRate = a.gamesPlayed > 0 ? a.wins / a.gamesPlayed : 0;
  const bWinRate = b.gamesPlayed > 0 ? b.wins / b.gamesPlayed : 0;
  if (aWinRate !== bWinRate) return bWinRate - aWinRate;
  return averagePointDiff(b) - averagePointDiff(a);
}

function generateTestScore(targetScore: number): NonNullable<Match['score']> {
  const scoreToWin = Math.max(1, targetScore);
  const maxLosingScore = Math.max(0, scoreToWin - 2);
  const losingScore = Math.floor(Math.random() * (maxLosingScore + 1));
  const team1Wins = Math.random() < 0.5;

  return {
    team1Score: team1Wins ? scoreToWin : losingScore,
    team2Score: team1Wins ? losingScore : scoreToWin,
    completed: true,
  };
}

function buildScheduleConfiguration(
  players: Player[],
  numCourts: number
): NonNullable<SessionState['lastGeneratedConfig']> {
  const activePlayers = players
    .filter(player => player.active)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));

  return {
    numCourts,
    players: activePlayers.map(player => ({
      id: player.id,
      name: player.name,
      playPercentage: getEffectivePlayPercentage(player, activePlayers.length),
    })),
  };
}

function describeScheduleChanges(
  previous: SessionState['lastGeneratedConfig'],
  current: NonNullable<SessionState['lastGeneratedConfig']>
): string[] {
  if (!previous) {
    const activePlayers = current.players
      .map(player => `${player.name} (${player.playPercentage}%)`)
      .join(', ');
    return [
      `Current active players and play percentages: ${activePlayers || 'none'}.`,
      `Courts: ${current.numCourts}.`,
    ];
  }

  const previousPlayers = new Map(previous.players.map(player => [player.id, player]));
  const currentPlayers = new Map(current.players.map(player => [player.id, player]));
  const changes: string[] = [];
  const addedPlayers = current.players.filter(player => !previousPlayers.has(player.id));
  const removedPlayers = previous.players.filter(player => !currentPlayers.has(player.id));
  const changedPercentages = current.players.filter(player => {
    const oldPlayer = previousPlayers.get(player.id);
    return oldPlayer && oldPlayer.playPercentage !== player.playPercentage;
  });
  const renamedPlayers = current.players.filter(player => {
    const oldPlayer = previousPlayers.get(player.id);
    return oldPlayer && oldPlayer.name !== player.name;
  });

  if (addedPlayers.length > 0) {
    changes.push(`Players added: ${addedPlayers.map(player => player.name).join(', ')}.`);
  }
  if (removedPlayers.length > 0) {
    changes.push(`Players removed: ${removedPlayers.map(player => player.name).join(', ')}.`);
  }
  if (changedPercentages.length > 0) {
    changes.push(
      `Play % changed: ${changedPercentages
        .map(player => `${player.name} ${previousPlayers.get(player.id)?.playPercentage}% → ${player.playPercentage}%`)
        .join(', ')}.`
    );
  }
  if (renamedPlayers.length > 0) {
    changes.push(
      `Player names changed: ${renamedPlayers
        .map(player => `${previousPlayers.get(player.id)?.name} → ${player.name}`)
        .join(', ')}.`
    );
  }
  if (previous.numCourts !== current.numCourts) {
    changes.push(`Courts changed: ${previous.numCourts} → ${current.numCourts}.`);
  }

  return changes.length > 0
    ? changes
    : ['No changes to active players, play percentages, or courts; upcoming matchups were refreshed.'];
}

function scheduleConfigurationsMatch(
  first: SessionState['lastGeneratedConfig'],
  second: NonNullable<SessionState['lastGeneratedConfig']>
): boolean {
  if (!first || first.numCourts !== second.numCourts || first.players.length !== second.players.length) {
    return false;
  }
  return second.players.every((player, index) => {
    const previous = first.players[index];
    return previous?.id === player.id &&
      previous.name === player.name &&
      previous.playPercentage === player.playPercentage;
  });
}

function orderRounds(rounds: Round[]): Round[] {
  return [...rounds].sort((a, b) => a.roundNumber - b.roundNumber);
}

function getRegenerationPlan(rounds: Round[]) {
  let lastCompletedPosition = -1;
  let position = 0;
  const orderedRounds = orderRounds(rounds);
  orderedRounds.forEach(round => {
    round.matches.forEach(match => {
      if (isMatchCompleted(match)) lastCompletedPosition = position;
      position++;
    });
  });

  let replacedMatches = 0;
  position = 0;
  const retainedRounds = orderedRounds
    .map(round => ({
      ...round,
      matches: round.matches.filter(match => {
        const currentPosition = position++;
        if (
          isMatchCompleted(match) ||
          isMatchSkipped(match) ||
          (lastCompletedPosition >= 0 && currentPosition < lastCompletedPosition)
        ) {
          return true;
        }
        replacedMatches++;
        return false;
      }),
    }))
    .filter(round => round.matches.length > 0);

  return {
    rounds: retainedRounds,
    replacedMatches,
    firstRoundNumber: retainedRounds.reduce(
      (max, round) => Math.max(max, round.roundNumber),
      0
    ) + 1,
  };
}

function ScoreInput({
  value,
  onCommit,
}: {
  value: number | undefined;
  onCommit: (value: string) => void;
}) {
  const [draft, setDraft] = useState(value === undefined ? '' : String(value));

  const commit = () => {
    let normalized = '';
    if (draft !== '') {
      const parsed = Math.floor(Number(draft));
      if (Number.isFinite(parsed)) {
        normalized = String(Math.max(0, Math.min(99, parsed)));
      }
    }
    setDraft(normalized);
    onCommit(normalized);
  };

  return (
    <input
      type="text"
      inputMode="numeric"
      pattern="[0-9]*"
      maxLength={2}
      value={draft}
      placeholder="TBD"
      onFocus={e => e.target.select()}
      onChange={e => setDraft(e.target.value.replace(/\D/g, '').slice(0, 2))}
      onBlur={commit}
      onKeyDown={e => {
        if (e.key === 'Enter') {
          e.currentTarget.blur();
        }
      }}
      className="w-14 h-8 px-1.5 text-center text-base font-black text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 placeholder:text-xs placeholder:font-bold placeholder:text-slate-400"
    />
  );
}

function PercentInput({
  value,
  onCommit,
}: {
  value: number;
  onCommit: (value: string) => boolean;
}) {
  const [draft, setDraft] = useState(String(value));

  const commit = () => {
    if (draft === '') {
      setDraft(String(value));
      return;
    }
    const parsed = Math.floor(Number(draft));
    if (!Number.isFinite(parsed)) {
      setDraft(String(value));
      return;
    }
    const clamped = Math.max(1, Math.min(100, parsed));
    const accepted = onCommit(String(clamped));
    setDraft(accepted ? String(clamped) : String(value));
  };

  return (
    <div className="flex items-center gap-0.5">
      <input
        type="text"
        inputMode="numeric"
        pattern="[0-9]*"
        maxLength={3}
        value={draft}
        aria-label="Play percentage"
        title="Percentage of games this player wants to play"
        onFocus={e => e.target.select()}
        onChange={e => setDraft(e.target.value.replace(/\D/g, '').slice(0, 3))}
        onBlur={commit}
        onKeyDown={e => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
        className="w-12 h-8 px-1.5 text-center text-sm font-black text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500"
      />
      <span className="text-xs font-bold text-slate-500">%</span>
    </div>
  );
}

export function AppContent({
  players,
  setPlayers,
  archivedPlayers,
  setArchivedPlayers,
  settings,
  setSettings,
  sessions,
  setSessions,
  setDeletedSessionIds,
  setDeletedPlayerNames,
  activeSession,
  setActiveSession,
  cloudSyncReady,
  forceReloadAllDevices,
}: AppProps) {
  const [activeTab, setActiveTab] = useState<'session' | 'players' | 'standings' | 'history' | 'settings'>(
    activeSession ? 'session' : 'players'
  );
  const [upcomingVisibleCount, setUpcomingVisibleCount] = useState(5);
  const [loggedMatchesExpanded, setLoggedMatchesExpanded] = useState(true);
  const [upcomingMatchesExpanded, setUpcomingMatchesExpanded] = useState(true);
  const [lastActiveSessionId, setLastActiveSessionId] = useState<string | null>(
    activeSession?.id ?? null
  );
  const currentActiveSessionId = activeSession?.id ?? null;
  if (currentActiveSessionId !== lastActiveSessionId) {
    setLastActiveSessionId(currentActiveSessionId);
    setUpcomingVisibleCount(5);
    if (currentActiveSessionId && lastActiveSessionId === null && activeTab === 'players') {
      setActiveTab('session');
    }
  }

  // New player input state
  const [newPlayerName, setNewPlayerName] = useState('');
  const [batchNames, setBatchNames] = useState('');
  const [showBatchModal, setShowBatchModal] = useState(false);
  const [playerAddError, setPlayerAddError] = useState('');
  const [batchAddError, setBatchAddError] = useState('');
  const [percentageNotice, setPercentageNotice] = useState('');
  const [showRegenerateConfirm, setShowRegenerateConfirm] = useState(false);
  const [showManualMatchModal, setShowManualMatchModal] = useState(false);
  const [manualPlayerIds, setManualPlayerIds] = useState<[string, string, string, string]>([
    '',
    '',
    '',
    '',
  ]);
  const [manualMatchError, setManualMatchError] = useState('');
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);
  const [showMatchDebug, setShowMatchDebug] = useState(false);
  const [showForceReloadConfirm, setShowForceReloadConfirm] = useState(false);
  const [forceReloadStatus, setForceReloadStatus] = useState<'idle' | 'pending' | 'success' | 'error'>('idle');
  const [voiceNotice, setVoiceNotice] = useState<{
    kind: 'listening' | 'success' | 'error';
    message: string;
  } | null>(null);
  const voiceNoticeTimeoutRef = useRef<number | null>(null);
  const [sessionToDeleteId, setSessionToDeleteId] = useState<string | null>(null);
  const [playerToDeleteId, setPlayerToDeleteId] = useState<string | null>(null);
  const [finishedSession, setFinishedSession] = useState<SessionState | null>(null);

  // New session modal state
  const [showNewSessionModal, setShowNewSessionModal] = useState(false);
  const [sessionNameInput, setSessionNameInput] = useState('Pickleball Session ' + new Date().toLocaleDateString());
  const getDefaultCourtCount = () =>
    Math.max(1, Math.floor(players.filter(p => p.active).length / 4));

  const [numCourtsInput, setNumCourtsInput] = useState<number>(() => getDefaultCourtCount());
  const [targetScoreInput, setTargetScoreInput] = useState<number>(11);

  const openNewSessionModal = () => {
    setNumCourtsInput(getDefaultCourtCount());
    setTargetScoreInput(11);
    setShowNewSessionModal(true);
  };

  const showVoiceNotice = (
    kind: 'listening' | 'success' | 'error',
    message: string,
    autoDismiss = true
  ) => {
    if (voiceNoticeTimeoutRef.current !== null) {
      window.clearTimeout(voiceNoticeTimeoutRef.current);
      voiceNoticeTimeoutRef.current = null;
    }
    setVoiceNotice({ kind, message });
    if (autoDismiss) {
      voiceNoticeTimeoutRef.current = window.setTimeout(() => {
        voiceNoticeTimeoutRef.current = null;
        setVoiceNotice(current =>
          current?.kind === kind && current.message === message ? null : current
        );
      }, 4500);
    }
  };

  const handleVoiceEnd = () => {
    setVoiceNotice(current => (current?.kind === 'listening' ? null : current));
  };

  useEffect(
    () => () => {
      if (voiceNoticeTimeoutRef.current !== null) {
        window.clearTimeout(voiceNoticeTimeoutRef.current);
        voiceNoticeTimeoutRef.current = null;
      }
    },
    []
  );

  // Add single player
  const handleAddPlayer = (e: React.FormEvent) => {
    e.preventDefault();
    const name = newPlayerName.trim();
    if (!name) return;
    if (players.some(p => normalizePlayerName(p.name) === normalizePlayerName(name))) {
      setPlayerAddError(`${name} is already in the list.`);
      return;
    }
    const archivedPlayer = archivedPlayers.find(
      player => normalizePlayerName(player.name) === normalizePlayerName(name)
    );
    const newPlayer: Player = archivedPlayer
      ? { ...archivedPlayer, active: true }
      : {
          id: 'p_' + Date.now() + Math.random().toString(36).substring(2, 6),
          name,
          active: true,
          playPercentage: 100,
          createdAt: Date.now(),
        };
    setPlayers(prev => [...prev, newPlayer]);
    if (archivedPlayer) {
      setArchivedPlayers(prev => prev.filter(player => player.id !== archivedPlayer.id));
    }
    const normalizedName = normalizePlayerName(name);
    setDeletedPlayerNames(prev => prev.filter(deletedName => deletedName !== normalizedName));
    setNewPlayerName('');
    setPlayerAddError('');
    setPercentageNotice('');
    playSound('beep', settings.soundEnabled);
  };

  // Add batch players (one per line), skipping duplicates already in the list or repeated in the batch
  const handleBatchAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!batchNames.trim()) return;
    const lines = batchNames.split('\n').map(l => l.trim()).filter(Boolean);
    if (lines.length === 0) return;

    const existingNames = new Set(players.map(p => normalizePlayerName(p.name)));
    const uniqueNames = lines.filter(name => {
      const key = normalizePlayerName(name);
      if (existingNames.has(key)) return false;
      existingNames.add(key);
      return true;
    });

    if (uniqueNames.length === 0) {
      setBatchAddError('All entered players are already in the list.');
      return;
    }

    const archivedByName = new Map(
      archivedPlayers.map(player => [normalizePlayerName(player.name), player])
    );
    const restoredIds = new Set<string>();
    const added: Player[] = uniqueNames.map((name, i) => {
      const archivedPlayer = archivedByName.get(normalizePlayerName(name));
      if (archivedPlayer) {
        restoredIds.add(archivedPlayer.id);
        return { ...archivedPlayer, active: true };
      }
      return {
        id: 'p_' + Date.now() + '_' + i,
        name,
        active: true,
        playPercentage: 100,
        createdAt: Date.now() + i,
      };
    });

    setPlayers(prev => [...prev, ...added]);
    if (restoredIds.size > 0) {
      setArchivedPlayers(prev => prev.filter(player => !restoredIds.has(player.id)));
    }
    const addedNames = new Set(uniqueNames.map(normalizePlayerName));
    setDeletedPlayerNames(prev => prev.filter(name => !addedNames.has(name)));
    setBatchNames('');
    setBatchAddError('');
    setShowBatchModal(false);
    setPercentageNotice('');
    playSound('success', settings.soundEnabled);
  };

  const togglePlayerActive = (id: string) => {
    setPercentageNotice('');
    setPlayers(prev => prev.map(p => p.id === id ? { ...p, active: !p.active } : p));
  };

  const setAllPlayersActive = (active: boolean) => {
    setPercentageNotice('');
    setPlayers(prev => prev.map(p => ({ ...p, active })));
  };

  const deletePlayer = (id: string) => {
    const player = players.find(p => p.id === id);
    setPercentageNotice('');
    setPlayers(prev => prev.filter(p => p.id !== id));
    if (player) {
      const normalizedName = normalizePlayerName(player.name);
      setArchivedPlayers(prev => [
        ...prev.filter(
          archived =>
            archived.id !== player.id &&
            normalizePlayerName(archived.name) !== normalizedName
        ),
        { ...player, active: false },
      ]);
      setDeletedPlayerNames(prev =>
        prev.includes(normalizedName) ? prev : [...prev, normalizedName]
      );
    }
  };

  const handleSetPlayPercentage = (id: string, value: string): boolean => {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return false;
    const pct = clampPlayPercentage(parsed);
    const activeCount = players.filter(p => p.active).length;
    const player = players.find(p => p.id === id);
    if (isPlayPercentageOverridden(activeCount) && pct < 100) {
      setPercentageNotice(
        `With ${activeCount} active players (a multiple of 4), ${player?.name ?? 'this player'} must play 100%. The ${pct}% setting will be overridden to 100%.`
      );
      return false;
    }
    setPercentageNotice('');
    setPlayers(prev => prev.map(p => p.id === id ? { ...p, playPercentage: pct } : p));
    return true;
  };

  const handleRegenerateUpcoming = () => {
    if (!activeSession) return;
    if (players.filter(p => p.active).length < 4) return;

    const regeneratedAt = Date.now();
    const currentConfig = buildScheduleConfiguration(players, activeSession.numCourts);
    const plan = getRegenerationPlan(activeSession.rounds);

    // Keep all history through the last completed match, including TBD gaps;
    // replace only unplayed matches after it and reset matching history.
    const rounds = [...plan.rounds];
    let upcomingCount = 0;
    let nextRoundNumber = plan.firstRoundNumber;
    const percentageStartRound = nextRoundNumber;
    let safety = 0;
    while (upcomingCount < 5 && safety < 50) {
      const round = generateSocialRound(players, activeSession.numCourts, rounds, nextRoundNumber, {
        percentageBaselineRound: percentageStartRound,
        matchupHistoryStartRound: percentageStartRound,
      });
      if (round.matches.length === 0) break;
      rounds.push(round);
      upcomingCount += round.matches.length;
      nextRoundNumber++;
      safety++;
    }

    const regeneration = {
      id: `regen_${regeneratedAt}_${Math.random().toString(36).slice(2, 7)}`,
      timestamp: regeneratedAt,
      firstRoundNumber: percentageStartRound,
      replacedMatches: plan.replacedMatches,
      generatedMatches: upcomingCount,
      changes: [
        ...describeScheduleChanges(activeSession.lastGeneratedConfig, currentConfig),
        'Matchup history and skipped matchup bans reset for the regenerated schedule.',
      ],
    };
    const updatedSession: SessionState = {
      ...activeSession,
      rounds,
      lastGeneratedConfig: currentConfig,
      playPercentageStartRound: percentageStartRound,
      matchupHistoryStartRound: percentageStartRound,
      regenerationHistory: [...(activeSession.regenerationHistory ?? []), regeneration],
    };
    setActiveSession(updatedSession);
    setSessions(prev => prev.map(s => s.id === updatedSession.id ? updatedSession : s));
    setShowRegenerateConfirm(false);
    setActiveTab('session');
    playSound('whistle', settings.soundEnabled);
  };

  const openManualMatchModal = () => {
    setManualPlayerIds(['', '', '', '']);
    setManualMatchError('');
    setShowManualMatchModal(true);
  };

  const setManualPlayer = (index: 0 | 1 | 2 | 3, playerId: string) => {
    setManualPlayerIds(prev => {
      const next: [string, string, string, string] = [...prev] as [string, string, string, string];
      next[index] = playerId;
      return next;
    });
    if (manualMatchError) setManualMatchError('');
  };

  const handleInsertManualMatch = (regenerateUpcoming: boolean) => {
    if (!activeSession) return;
    const activePlayers = players.filter(player => player.active);
    if (activePlayers.length < 4) {
      setManualMatchError('Select at least 4 active players first.');
      return;
    }
    if (manualPlayerIds.some(id => id === '') || new Set(manualPlayerIds).size !== 4) {
      setManualMatchError('Choose four different active players.');
      return;
    }
    const activeIds = new Set(activePlayers.map(player => player.id));
    if (!manualPlayerIds.every(id => activeIds.has(id))) {
      setManualMatchError('All four players must be active for this session.');
      return;
    }

    const insertedAt = Date.now();
    const token = Math.random().toString(36).slice(2, 7);
    const nameOf = (id: string) => players.find(player => player.id === id)?.name ?? id;
    const manualMatch: Match = {
      id: `manual_${insertedAt}_${token}`,
      courtNumber: 1,
      team1: [manualPlayerIds[0], manualPlayerIds[1]],
      team2: [manualPlayerIds[2], manualPlayerIds[3]],
      score: { completed: false },
      manual: true,
    };
    const sittingOut = activePlayers
      .filter(player => !manualPlayerIds.includes(player.id))
      .map(player => player.id);
    const manualLabel = `${nameOf(manualPlayerIds[0])} & ${nameOf(manualPlayerIds[1])} vs ${nameOf(manualPlayerIds[2])} & ${nameOf(manualPlayerIds[3])}`;
    const manualRoundBase = {
      id: `manual_round_${insertedAt}_${token}`,
      matches: [manualMatch],
      sittingOut,
      timestamp: insertedAt,
    };

    let updatedSession: SessionState;

    if (!regenerateUpcoming) {
      const ordered = orderRounds(activeSession.rounds);
      const firstUpcomingRound = ordered.find(round =>
        round.matches.some(match => !isMatchSkipped(match) && !isMatchCompleted(match))
      );
      const existingUpcomingCount = ordered.reduce(
        (count, round) =>
          count + round.matches.filter(match => !isMatchSkipped(match) && !isMatchCompleted(match)).length,
        0
      );
      const insertionRoundNumber =
        firstUpcomingRound?.roundNumber ??
        ordered.reduce((max, round) => Math.max(max, round.roundNumber), 0) + 1;
      const shiftStartRound = (value: number | undefined) =>
        value !== undefined && value > insertionRoundNumber ? value + 1 : value;
      const shiftedRounds = ordered.map(round =>
        round.roundNumber >= insertionRoundNumber
          ? { ...round, roundNumber: round.roundNumber + 1 }
          : round
      );
      const manualRound: Round = {
        ...manualRoundBase,
        roundNumber: insertionRoundNumber,
      };
      updatedSession = {
        ...activeSession,
        rounds: orderRounds([...shiftedRounds, manualRound]),
        playPercentageStartRound: shiftStartRound(activeSession.playPercentageStartRound),
        matchupHistoryStartRound: shiftStartRound(activeSession.matchupHistoryStartRound),
        regenerationHistory: activeSession.regenerationHistory?.map(regeneration =>
          regeneration.firstRoundNumber !== undefined &&
          regeneration.firstRoundNumber >= insertionRoundNumber
            ? { ...regeneration, firstRoundNumber: regeneration.firstRoundNumber + 1 }
            : regeneration
        ),
      };
      setUpcomingVisibleCount(prev =>
        Math.min(existingUpcomingCount + 1, Math.max(5, prev + 1))
      );
    } else {
      const plan = getRegenerationPlan(activeSession.rounds);
      const insertionRoundNumber = plan.firstRoundNumber;
      const manualRound: Round = {
        ...manualRoundBase,
        roundNumber: insertionRoundNumber,
      };
      const rounds: Round[] = [...plan.rounds, manualRound];
      const countUpcoming = (list: Round[]) =>
        list.reduce(
          (count, round) =>
            count + round.matches.filter(match => !isMatchSkipped(match) && !isMatchCompleted(match)).length,
          0
        );
      let upcomingCount = countUpcoming(rounds);
      let nextRoundNumber = insertionRoundNumber + 1;
      let generatedMatches = 0;
      let safety = 0;
      while (upcomingCount < 5 && safety < 50) {
        const round = generateSocialRound(players, activeSession.numCourts, rounds, nextRoundNumber, {
          percentageBaselineRound: insertionRoundNumber,
          matchupHistoryStartRound: insertionRoundNumber,
        });
        if (round.matches.length === 0) break;
        rounds.push(round);
        upcomingCount += round.matches.length;
        generatedMatches += round.matches.length;
        nextRoundNumber++;
        safety++;
      }
      const currentConfig = buildScheduleConfiguration(players, activeSession.numCourts);
      const regeneration: ScheduleRegeneration = {
        id: `manual_regen_${insertedAt}_${token}`,
        timestamp: insertedAt,
        firstRoundNumber: insertionRoundNumber,
        replacedMatches: plan.replacedMatches,
        generatedMatches,
        changes: [
          `Manual match inserted as Round ${insertionRoundNumber}, Court 1: ${manualLabel}.`,
          ...describeScheduleChanges(activeSession.lastGeneratedConfig, currentConfig),
          'Matchup history and skipped matchup bans reset for the regenerated schedule.',
        ],
      };
      updatedSession = {
        ...activeSession,
        rounds: orderRounds(rounds),
        lastGeneratedConfig: currentConfig,
        playPercentageStartRound: insertionRoundNumber,
        matchupHistoryStartRound: insertionRoundNumber,
        regenerationHistory: [...(activeSession.regenerationHistory ?? []), regeneration],
      };
      setUpcomingVisibleCount(5);
    }

    setActiveSession(updatedSession);
    setSessions(prev => prev.map(s => s.id === updatedSession.id ? updatedSession : s));
    setShowManualMatchModal(false);
    setManualPlayerIds(['', '', '', '']);
    setManualMatchError('');
    setActiveTab('session');
    playSound('success', settings.soundEnabled);
  };

  const handleForceReloadAllDevices = async () => {
    setForceReloadStatus('pending');
    const ok = await forceReloadAllDevices();
    setForceReloadStatus(ok ? 'success' : 'error');
    setShowForceReloadConfirm(false);
    if (ok) playSound('success', settings.soundEnabled);
  };

  const handleShowMoreUpcoming = () => {
    if (!activeSession) return;
    if (players.filter(p => p.active).length < 4) return;
    if (
      activeSession.lastGeneratedConfig &&
      !scheduleConfigurationsMatch(
        activeSession.lastGeneratedConfig,
        buildScheduleConfiguration(players, activeSession.numCourts)
      )
    ) return;

    const targetVisible = upcomingVisibleCount + 5;
    const currentUpcoming = activeSession.rounds.reduce(
      (count, round) =>
        count + round.matches.filter(match => !isMatchSkipped(match) && !isMatchCompleted(match)).length,
      0
    );

    if (currentUpcoming >= targetVisible) {
      setUpcomingVisibleCount(targetVisible);
      return;
    }

    const rounds = [...activeSession.rounds];
    let upcomingCount = currentUpcoming;
    let nextRoundNumber = rounds.reduce((max, round) => Math.max(max, round.roundNumber), 0) + 1;
    let safety = 0;
    while (upcomingCount < targetVisible && safety < 50) {
      const round = generateSocialRound(players, activeSession.numCourts, rounds, nextRoundNumber, {
        percentageBaselineRound: activeSession.playPercentageStartRound,
        matchupHistoryStartRound: activeSession.matchupHistoryStartRound,
      });
      if (round.matches.length === 0) break;
      rounds.push(round);
      upcomingCount += round.matches.length;
      nextRoundNumber++;
      safety++;
    }

    if (rounds.length !== activeSession.rounds.length) {
      const updatedSession: SessionState = { ...activeSession, rounds };
      setActiveSession(updatedSession);
      setSessions(prev => prev.map(s => s.id === updatedSession.id ? updatedSession : s));
    }
    setUpcomingVisibleCount(targetVisible);
  };

  // Start new session
  const handleCreateSession = (e: React.FormEvent) => {
    e.preventDefault();
    const newSession: SessionState = {
      id: 'sess_' + Date.now(),
      createdAt: Date.now(),
      name: sessionNameInput.trim() || 'Pickleball Session',
      numCourts: numCourtsInput,
      targetScore: targetScoreInput,
      rounds: [],
      lastGeneratedConfig: buildScheduleConfiguration(players, numCourtsInput),
      playPercentageStartRound: 1,
      matchupHistoryStartRound: 1,
    };

    // Generate enough rounds to keep the next 5 matches queued
    const active = players.filter(p => p.active);
    if (active.length >= 4) {
      const currentRounds: Round[] = [];
      let totalMatches = 0;
      let rNum = 1;
      while (totalMatches < 5) {
        const round = generateSocialRound(players, numCourtsInput, currentRounds, rNum);
        if (round.matches.length === 0) break;
        currentRounds.push(round);
        totalMatches += round.matches.length;
        rNum++;
      }
      newSession.rounds = currentRounds;
    }

    setSessions(prev => [newSession, ...prev]);
    setActiveSession(newSession);
    setShowNewSessionModal(false);
    setActiveTab('session');
    playSound('whistle', settings.soundEnabled);
  };

  // Direct score input update (blank = TBD)
  const updateMatchScore = (
    roundId: string,
    matchId: string,
    resolveScores: (current: {
      team1Score?: number;
      team2Score?: number;
    }) => { team1Score?: number; team2Score?: number }
  ) => {
    if (!activeSession) return;
    const updatedRounds = activeSession.rounds.map(r => {
      if (r.id !== roundId) return r;
      const matches = r.matches.map(m => {
        if (m.id !== matchId || isMatchSkipped(m)) return m;
        const currentScore = m.score || { team1Score: undefined, team2Score: undefined, completed: false };
        const { team1Score: t1, team2Score: t2 } = resolveScores({
          team1Score: currentScore.team1Score,
          team2Score: currentScore.team2Score,
        });
        const completed = t1 !== undefined && t2 !== undefined && !(t1 === 0 && t2 === 0);
        return {
          ...m,
          score: { team1Score: t1, team2Score: t2, completed },
        };
      });
      return { ...r, matches };
    });

    const updatedSession = { ...activeSession, rounds: updatedRounds };
    setActiveSession(updatedSession);
    setSessions(prev => prev.map(s => s.id === updatedSession.id ? updatedSession : s));
  };

  const handleScoreChange = (roundId: string, matchId: string, teamNum: 1 | 2, value: string) => {
    let score: number | undefined;
    if (value !== '') {
      const parsed = Math.floor(Number(value));
      score = Number.isFinite(parsed) ? Math.max(0, Math.min(99, parsed)) : undefined;
    }
    updateMatchScore(roundId, matchId, current => ({
      team1Score: teamNum === 1 ? score : current.team1Score,
      team2Score: teamNum === 2 ? score : current.team2Score,
    }));
  };

  const handleVoiceMatchScore = (
    roundId: string,
    matchId: string,
    transcript: string,
    team1Names: [string, string],
    team2Names: [string, string]
  ) => {
    const parsed = parseSpokenMatchScore(transcript, team1Names, team2Names);
    if (!parsed) {
      showVoiceNotice(
        'error',
        `Could not read a score from "${transcript}". Try "11 to 9", "${team1Names[0]} and ${team1Names[1]} 11, ${team2Names[0]} and ${team2Names[1]} 9", or "11-9 ${team1Names[0]}".`
      );
      return;
    }
    const [team1Score, team2Score] = parsed;
    updateMatchScore(roundId, matchId, () => ({ team1Score, team2Score }));
    showVoiceNotice('success', `Score set: ${team1Score}–${team2Score}`);
  };

  const handleGenerateTestScores = () => {
    if (!settings.debugMode || !activeSession) return;

    const matchesToScore = activeSession.rounds
      .flatMap(round =>
        round.matches
          .filter(match => !isMatchSkipped(match) && !isMatchCompleted(match))
          .map(match => ({ roundId: round.id, matchId: match.id }))
      )
      .slice(0, 5);
    if (matchesToScore.length === 0) return;

    const targetScore = activeSession.targetScore ?? 11;
    const generatedScores = new Map(
      matchesToScore.map(({ roundId, matchId }) => [
        `${roundId}:${matchId}`,
        generateTestScore(targetScore),
      ])
    );
    const updatedRounds = activeSession.rounds.map(round => ({
      ...round,
      matches: round.matches.map(match => {
        const score = generatedScores.get(`${round.id}:${match.id}`);
        return score ? { ...match, score } : match;
      }),
    }));

    const updatedSession = { ...activeSession, rounds: updatedRounds };
    setActiveSession(updatedSession);
    setSessions(prev => prev.map(session => session.id === updatedSession.id ? updatedSession : session));
  };

  const handleToggleSkipMatch = (roundId: string, matchId: string) => {
    if (!activeSession) return;
    const targetMatch = activeSession.rounds
      .find(r => r.id === roundId)
      ?.matches.find(m => m.id === matchId);
    if (!targetMatch) return;

    const willSkip = !targetMatch.skipped;
    const skippedKey = willSkip ? getMatchKey(targetMatch) : null;

    let targetReached = false;
    const updatedRounds = orderRounds(activeSession.rounds)
      .map(round => {
        const matches = round.matches
          .map(match => {
            if (round.id === roundId && match.id === matchId) {
              targetReached = true;
              return {
                ...match,
                skipped: !match.skipped,
              };
            }
            // Only remove duplicate upcoming matchups after the skipped match.
            if (
              willSkip &&
              targetReached &&
              skippedKey &&
              getMatchKey(match) === skippedKey &&
              !isMatchSkipped(match) &&
              !isMatchCompleted(match)
            ) {
              return null;
            }
            return match;
          })
          .filter((match): match is Match => match !== null);
        return { ...round, matches };
      })
      .filter(r => r.matches.length > 0);

    const updatedSession = { ...activeSession, rounds: updatedRounds };
    setActiveSession(updatedSession);
    setSessions(prev => prev.map(s => s.id === updatedSession.id ? updatedSession : s));
  };

  const handleFinishSession = () => {
    if (!activeSession) return;
    const updatedSession: SessionState = {
      ...activeSession,
      completed: true,
    };
    setActiveSession(null);
    setSessions(prev => prev.map(s => s.id === updatedSession.id ? updatedSession : s));
    setFinishedSession(updatedSession);
    playSound('success', settings.soundEnabled);
  };

  const handleDeleteSession = (id: string) => {
    const remaining = sessions.filter(s => s.id !== id);
    setSessions(remaining);
    setDeletedSessionIds(prev => prev.includes(id) ? prev : [...prev, id]);
    if (activeSession?.id === id) {
      setActiveSession(remaining.find(s => !isSessionFinished(s)) ?? null);
    }
    setExpandedHistoryId(prev => (prev === id ? null : prev));
    setSessionToDeleteId(null);
  };

  // Keep at least 5 upcoming matches queued as scores are logged
  useEffect(() => {
    if (!activeSession || activeSession.completed) return;
    if (players.filter(p => p.active).length < 4) return;
    if (
      activeSession.lastGeneratedConfig &&
      !scheduleConfigurationsMatch(
        activeSession.lastGeneratedConfig,
        buildScheduleConfiguration(players, activeSession.numCourts)
      )
    ) return;

    const remaining = activeSession.rounds.reduce(
      (count, r) =>
        count + r.matches.filter(m => !isMatchSkipped(m) && !isMatchCompleted(m)).length,
      0
    );
    if (remaining >= 5) return;

    let rounds = [...activeSession.rounds];
    let upcoming = remaining;
    let nextRoundNumber = rounds.reduce((max, r) => Math.max(max, r.roundNumber), 0) + 1;

    while (upcoming < 5) {
      const newRound = generateSocialRound(players, activeSession.numCourts, rounds, nextRoundNumber, {
        percentageBaselineRound: activeSession.playPercentageStartRound,
        matchupHistoryStartRound: activeSession.matchupHistoryStartRound,
      });
      if (newRound.matches.length === 0) break;
      rounds = [...rounds, newRound];
      upcoming += newRound.matches.length;
      nextRoundNumber++;
    }

    if (rounds.length === activeSession.rounds.length) return;

    const updatedSession: SessionState = { ...activeSession, rounds };
    setActiveSession(updatedSession);
    setSessions(prev => prev.map(s => s.id === updatedSession.id ? updatedSession : s));
  }, [activeSession, players, setActiveSession, setSessions]);

  const activePlayerNames = new Set(players.map(player => normalizePlayerName(player.name)));
  const knownPlayers = [
    ...players,
    ...archivedPlayers.filter(
      player => !activePlayerNames.has(normalizePlayerName(player.name))
    ),
  ];
  const activePlayerIds = new Set(players.map(player => player.id));
  const getPlayerName = (id: string) => {
    const found = knownPlayers.find(p => p.id === id);
    return found ? found.name : 'Unknown';
  };

  const activePlayersList = players.filter(p => p.active);
  const activePlayersSorted = [...activePlayersList].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
  );
  const manualVoiceExample =
    activePlayersSorted.length >= 4
      ? `${activePlayersSorted[0].name} and ${activePlayersSorted[1].name} versus ${activePlayersSorted[2].name} and ${activePlayersSorted[3].name}`
      : '';

  const handleManualVoiceTranscript = (transcript: string) => {
    const names = parseSpokenManualMatch(
      transcript,
      activePlayersSorted.map(player => player.name)
    );
    if (!names) {
      const message = `Could not find four different active players in "${transcript}". Say "${manualVoiceExample || 'Alice and Bob versus Cara and Drew'}".`;
      setManualMatchError(message);
      showVoiceNotice('error', message);
      return;
    }
    const ids = names.map(
      name => activePlayersSorted.find(player => player.name === name)?.id ?? ''
    );
    if (ids.some(id => !id)) {
      const message = 'Could not match those spoken players to the active roster.';
      setManualMatchError(message);
      showVoiceNotice('error', message);
      return;
    }
    setManualPlayerIds([ids[0], ids[1], ids[2], ids[3]]);
    setManualMatchError('');
    showVoiceNotice(
      'success',
      `Players set: ${names[0]} & ${names[1]} vs ${names[2]} & ${names[3]}`
    );
  };
  const scheduleNeedsRegeneration = Boolean(
    activeSession?.lastGeneratedConfig &&
    !scheduleConfigurationsMatch(
      activeSession.lastGeneratedConfig,
      buildScheduleConfiguration(players, activeSession.numCourts)
    )
  );
  const playerStats = computePlayerStats(knownPlayers, activeSession?.rounds || [])
    .filter(stats => activePlayerIds.has(stats.playerId) || stats.gamesPlayed > 0);

  // Active session is an unfinished session
  const hasActiveSession = !!activeSession && !isSessionFinished(activeSession);
  const visibleTab = activeTab === 'standings' && !hasActiveSession ? 'session' : activeTab;

  // History only includes past (completed) sessions, never the in-progress active session
  const historySessions = sessions.filter(isSessionFinished);
  const debugSessionEntries = [
    ...(activeSession ? [{ session: activeSession, label: 'ACTIVE SESSION' }] : []),
    ...[...historySessions]
      .sort((a, b) => b.createdAt - a.createdAt)
      .map(session => ({ session, label: 'FINISHED SESSION' })),
  ];
  const allSessionsForDebug = activeSession && !sessions.some(s => s.id === activeSession.id)
    ? [activeSession, ...sessions]
    : sessions;
  const matchupDebugDump = debugSessionEntries.length
    ? debugSessionEntries
        .map(entry => buildSessionMatchupDebug(knownPlayers, entry.session, entry.label, allSessionsForDebug))
        .join('\n\n' + '='.repeat(70) + '\n\n')
    : 'No sessions to debug.';
  const sessionPendingDelete = sessionToDeleteId
    ? sessions.find(s => s.id === sessionToDeleteId) ?? null
    : null;
  const playerPendingDelete = playerToDeleteId
    ? players.find(player => player.id === playerToDeleteId) ?? null
    : null;

  const getSessionHistorySummary = (sess: SessionState) => {
    const completedRounds = sess.rounds
      .map(round => ({
        ...round,
        matches: round.matches.filter(match => isMatchCompleted(match)),
      }))
      .filter(round => round.matches.length > 0);
    const sortedStats = [...computePlayerStats(knownPlayers, completedRounds)].sort(comparePlayerStats);
    const playedStats = sortedStats.filter(s => s.gamesPlayed > 0);
    const winner = playedStats[0] ? playedStats[0].name : '—';

    const playerIds = new Set<string>();
    const currentPlayerIds = new Set(knownPlayers.map(player => player.id));
    const addCurrentPlayer = (id: string) => {
      if (currentPlayerIds.has(id)) playerIds.add(id);
    };
    let games = 0;
    sess.rounds.forEach(round => {
      round.sittingOut.forEach(addCurrentPlayer);
      round.matches.forEach(match => {
        if (isMatchCompleted(match)) games += 1;
        match.team1.forEach(addCurrentPlayer);
        match.team2.forEach(addCurrentPlayer);
      });
    });

    return { winner, people: playerIds.size, games, stats: playedStats };
  };

  const finishedSessionSummary = finishedSession
    ? getSessionHistorySummary(finishedSession)
    : null;

  const orderedRounds = activeSession ? orderRounds(activeSession.rounds) : [];
  const loggedRounds = activeSession
    ? orderedRounds
        .map(round => ({
          round,
          matches: round.matches.filter(m => isMatchCompleted(m) || isMatchSkipped(m)),
        }))
        .filter(group => group.matches.length > 0)
    : [];
  const loggedMatchesCount = activeSession
    ? activeSession.rounds.reduce(
        (count, round) => count + round.matches.filter(match => isMatchCompleted(match)).length,
        0
      )
    : 0;
  const skippedMatchesCount = activeSession
    ? activeSession.rounds.reduce(
        (count, round) => count + round.matches.filter(match => isMatchSkipped(match)).length,
        0
      )
    : 0;

  const upcomingMatches = activeSession
    ? orderedRounds.flatMap(round =>
        round.matches
          .filter(m => !isMatchSkipped(m) && !isMatchCompleted(m))
          .map(match => ({ round, match }))
      )
    : [];
  const nextUpcomingMatches = upcomingMatches.slice(0, upcomingVisibleCount);
  const upcomingRoundGroups = nextUpcomingMatches.reduce<{ round: Round; matches: Match[] }[]>(
    (groups, { round, match }) => {
      const existing = groups.find(group => group.round.id === round.id);
      if (existing) {
        existing.matches.push(match);
      } else {
        groups.push({ round, matches: [match] });
      }
      return groups;
    },
    []
  );
  const regenerationHistory = [...(activeSession?.regenerationHistory ?? [])].reverse();
  const unanchoredRegenerations = regenerationHistory.filter(
    regeneration =>
      regeneration.firstRoundNumber === undefined ||
      !orderedRounds.some(round => round.roundNumber === regeneration.firstRoundNumber)
  );
  const renderRegenerationMessage = (regeneration: ScheduleRegeneration) => (
    <div
      key={regeneration.id}
      className="rounded-2xl border border-sky-200 bg-sky-50 p-4 space-y-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-bold text-sky-950">
          <RefreshCw className="h-4 w-4" />
          <span>Upcoming matches regenerated</span>
        </div>
        <time
          className="text-xs text-sky-800"
          dateTime={new Date(regeneration.timestamp).toISOString()}
        >
          {new Date(regeneration.timestamp).toLocaleString()}
        </time>
      </div>
      <p className="text-xs text-sky-900">
        Replaced {regeneration.replacedMatches} upcoming games with {regeneration.generatedMatches} new games.
      </p>
      <ul className="space-y-1 text-xs text-sky-900">
        {regeneration.changes.map((change, index) => (
          <li key={`${regeneration.id}-change-${index}`}>{change}</li>
        ))}
      </ul>
    </div>
  );

  const renderSittingOut = (round: Round) => {
    if (round.sittingOut.length === 0) return null;
    return (
      <div className="mt-3 bg-amber-50/80 border border-amber-200 rounded-xl p-3">
        <h4 className="text-[11px] font-bold uppercase tracking-wider text-amber-800 mb-1.5 flex items-center space-x-1">
          <span>☕ Resting This Round ({round.sittingOut.length})</span>
        </h4>
        <div className="flex flex-wrap gap-1.5">
          {round.sittingOut.map(pid => (
            <span
              key={pid}
              className="px-2 py-0.5 bg-white border border-amber-300 text-amber-900 rounded-full text-xs font-semibold shadow-2xs"
            >
              {getPlayerName(pid)}
            </span>
          ))}
        </div>
      </div>
    );
  };

  const renderMatchCard = (round: Round, match: Match) => {
    const t1s = match.score?.team1Score;
    const t2s = match.score?.team2Score;
    const isSkipped = isMatchSkipped(match);
    const isComplete = isMatchCompleted(match);
    const team1Names: [string, string] = [
      getPlayerName(match.team1[0]),
      getPlayerName(match.team1[1]),
    ];
    const team2Names: [string, string] = [
      getPlayerName(match.team2[0]),
      getPlayerName(match.team2[1]),
    ];

    const renderScoreInput = (teamNum: 1 | 2, score: number | undefined) => (
      <ScoreInput
        key={`${match.id}-${teamNum}-${score === undefined ? 'tbd' : score}`}
        value={score}
        onCommit={value => handleScoreChange(round.id, match.id, teamNum, value)}
      />
    );

    const renderScore = (teamNum: 1 | 2, score: number | undefined) =>
      isSkipped ? (
        <span className="w-14 h-8 flex items-center justify-center text-base font-black text-slate-400">
          {score === undefined ? 'TBD' : score}
        </span>
      ) : (
        renderScoreInput(teamNum, score)
      );

    return (
      <div
        key={match.id}
        className={`card-contrast rounded-2xl p-3 shadow-2xs border ${
          isSkipped
            ? 'border-slate-300 bg-slate-50'
            : isComplete
            ? 'border-emerald-300 bg-emerald-50/20'
            : 'bg-white border-slate-200'
        }`}
      >
        <div className="flex justify-between items-center mb-3 gap-2 pr-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-bold text-xs uppercase tracking-wider text-emerald-800 bg-slate-100 px-2 py-0.5 rounded">
              Round {round.roundNumber} • Court {match.courtNumber}
            </span>
            {match.manual && (
              <span className="text-[10px] bg-indigo-100 text-indigo-800 font-bold px-2 py-0.5 rounded">
                Manual
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            {isSkipped ? (
              <span className="text-[10px] bg-slate-500 text-white font-bold px-2 py-0.5 rounded">
                Skipped
              </span>
            ) : (
              isComplete && (
                <span className="text-[10px] bg-emerald-600 text-white font-bold px-2 py-0.5 rounded flex items-center space-x-1">
                  <Check className="w-3 h-3" />
                  <span>Final</span>
                </span>
              )
            )}
            {!isSkipped && (
              <VoiceInputButton
                ariaLabel="Voice input for match score"
                title={`Voice score (say "11 to 9", "${team1Names[0]} and ${team1Names[1]} 11, ${team2Names[0]} and ${team2Names[1]} 9", or "11-9 ${team1Names[0]}")`}
                onStart={() =>
                  showVoiceNotice(
                    'listening',
                    `Listening — try "11-9 ${team1Names[0]}" or "${team1Names[0]} and ${team1Names[1]} 11, ${team2Names[0]} and ${team2Names[1]} 9".`,
                    false
                  )
                }
                onEnd={handleVoiceEnd}
                onError={message => showVoiceNotice('error', message)}
                onTranscript={transcript =>
                  handleVoiceMatchScore(
                    round.id,
                    match.id,
                    transcript,
                    team1Names,
                    team2Names
                  )
                }
              />
            )}
            <button
              type="button"
              onClick={() => handleToggleSkipMatch(round.id, match.id)}
              title={isSkipped ? 'Restore this match' : 'Skip this match (does not count toward games played)'}
              aria-label={isSkipped ? 'Unskip match' : 'Skip match'}
              className={`w-14 h-8 px-1 rounded-lg text-[10px] font-bold border transition flex items-center justify-center gap-1 whitespace-nowrap shrink-0 ${
                isSkipped
                  ? 'bg-white text-emerald-700 border-emerald-300 hover:bg-emerald-50'
                  : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
              }`}
            >
              {isSkipped ? <Undo2 className="w-3 h-3 shrink-0" /> : <SkipForward className="w-3 h-3 shrink-0" />}
              <span>{isSkipped ? 'Unskip' : 'Skip'}</span>
            </button>
          </div>
        </div>

        {/* Team 1 vs Team 2 Scoreboard */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between bg-slate-50/50 p-2 rounded-xl border border-slate-100">
            <div className="flex-1 pr-2">
              <div className="text-sm font-bold text-slate-900 truncate">
                {getPlayerName(match.team1[0])} & {getPlayerName(match.team1[1])}
              </div>
            </div>
            {renderScore(1, t1s)}
          </div>

          <div className="flex items-center justify-between bg-slate-50/50 p-2 rounded-xl border border-slate-100">
            <div className="flex-1 pr-2">
              <div className="text-sm font-bold text-slate-900 truncate">
                {getPlayerName(match.team2[0])} & {getPlayerName(match.team2[1])}
              </div>
            </div>
            {renderScore(2, t2s)}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className={`min-h-screen flex flex-col ${settings.sunlightMode ? 'sunlight-mode' : 'bg-slate-100 text-slate-900'}`}>
      {/* Top Header */}
      <header className="bg-emerald-800 text-white shadow-md sticky top-0 z-30">
        <div className="max-w-4xl mx-auto px-3 py-2 flex items-center">
          <div className="flex items-center space-x-2">
            <div className="w-9 h-9 rounded-full bg-lime-400 flex items-center justify-center shadow">
              <img src="/pickleball-mascot.svg" alt="" className="w-full h-full object-contain" />
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight leading-none">PicklePro Matchup</h1>
              <p className="text-xs text-emerald-200">Doubles Rotation & Matchup Engine</p>
            </div>
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="flex-1 max-w-4xl w-full mx-auto px-3 py-3 pb-20">
        {/* TAB 1: ACTIVE SESSION & COURTS */}
        {visibleTab === 'session' && (
          <div className="space-y-4">
            {!hasActiveSession ? (
              <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 sm:p-8 text-center space-y-4">
                <img
                  src="/pickleball-friends.png"
                  alt="Two cartoon pickleball friends playing on a court"
                  className="w-full max-w-md mx-auto h-44 sm:h-52 object-cover rounded-xl shadow-sm border border-slate-200"
                />
                <h2 className="text-xl font-bold text-slate-900">No Active Pickleball Session</h2>
                <p className="text-slate-600 max-w-md mx-auto text-sm">
                  Set up courts and start a new session with your {activePlayersList.length} active players.
                </p>
                <button
                  onClick={openNewSessionModal}
                  className="px-6 py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-xl shadow transition flex items-center space-x-2 mx-auto"
                >
                  <Play className="w-5 h-5 fill-current" />
                  <span>Start New Session</span>
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                {/* Session Header Card */}
                <div className="sticky top-[52px] z-20 bg-gradient-to-r from-emerald-900 to-teal-900 text-white rounded-2xl p-4 shadow-md flex flex-col md:flex-row justify-between items-start md:items-center gap-3">
                  <div>
                    <div className="flex items-center space-x-2">
                      <span className="px-2 py-0.5 rounded-full text-xs font-bold uppercase tracking-wide bg-lime-400 text-emerald-950">
                        Session
                      </span>
                      <span className="text-emerald-300 text-sm">
                        Courts: {activeSession.numCourts} • Play to {activeSession.targetScore ?? 11}
                      </span>
                    </div>
                    <h2 className="text-xl font-black mt-0.5 text-white">{activeSession.name}</h2>
                    <p className="text-emerald-200 text-xs mt-0.5">
                      {`${loggedMatchesCount} games logged • ${skippedMatchesCount} matches skipped • ${upcomingMatches.length} matches upcoming • ${activePlayersList.length} Active Players`}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
                    <button
                      type="button"
                      onClick={() => setShowRegenerateConfirm(true)}
                      disabled={activePlayersList.length < 4}
                      title="Regenerate upcoming matches using current active players and play percentages"
                      className="px-3 py-2 bg-emerald-700/80 hover:bg-emerald-700 disabled:opacity-40 text-white rounded-xl text-xs font-bold border border-emerald-500/70 flex items-center gap-1.5"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Regenerate Upcoming</span>
                    </button>
                    <button
                      onClick={handleFinishSession}
                      className="px-4 py-2 bg-lime-400 hover:bg-lime-300 text-emerald-950 rounded-xl text-xs font-bold"
                    >
                      Finish Session
                    </button>
                  </div>
                </div>

                <div className="space-y-4">
                  {/* Logged Scores */}
                  <div className="space-y-2.5">
                    <div className="flex justify-between items-center gap-3">
                      <div className="flex items-center gap-2">
                        <h3 className="text-lg font-bold text-slate-900">Games Logged</h3>
                        <span className="text-xs text-slate-500 font-medium">{loggedMatchesCount} games logged</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setLoggedMatchesExpanded(expanded => !expanded)}
                        aria-expanded={loggedMatchesExpanded}
                        aria-controls="logged-matches-content"
                        aria-label={`${loggedMatchesExpanded ? 'Collapse' : 'Expand'} logged matches`}
                        className="flex items-center gap-1 px-2 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-200 rounded-lg"
                      >
                        {loggedMatchesExpanded ? 'Hide' : 'Show'}
                        <ChevronDown className={`w-4 h-4 transition-transform ${loggedMatchesExpanded ? 'rotate-180' : ''}`} />
                      </button>
                    </div>
                    <div id="logged-matches-content" hidden={!loggedMatchesExpanded} className="space-y-2.5">
                    {loggedRounds.length === 0 ? (
                      <div className="bg-white rounded-2xl border border-slate-200 p-4 text-center text-sm text-slate-500">
                        No games logged yet. Enter scores for the upcoming matches below.
                      </div>
                    ) : (
                      loggedRounds.map(({ round, matches }) => {
                        const hasCompleted = matches.some(match => isMatchCompleted(match));
                        const hasSkipped = matches.some(match => isMatchSkipped(match));
                        const hasUpcomingMatch = upcomingMatches.some(
                          ({ round: upcomingRound }) => upcomingRound.roundNumber === round.roundNumber
                        );
                        return (
                        <div key={round.id} className="space-y-2">
                          {!hasUpcomingMatch && regenerationHistory
                            .filter(regeneration => regeneration.firstRoundNumber === round.roundNumber)
                            .map(renderRegenerationMessage)}
                          <div className="bg-white rounded-2xl p-4 border border-slate-200">
                            <div className="flex justify-between items-center mb-3 pb-2 border-b border-slate-100">
                              <span className="font-black text-sm uppercase tracking-wider text-emerald-900 bg-emerald-100 px-3 py-1 rounded-lg">
                                Round {round.roundNumber}
                              </span>
                              <span className="text-xs text-slate-500 font-medium">
                                {hasCompleted && hasSkipped
                                  ? '✅ Completed • Skipped'
                                  : hasCompleted
                                  ? '✅ Completed'
                                  : 'Skipped'}
                              </span>
                            </div>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                              {matches.map(match => renderMatchCard(round, match))}
                            </div>
                            {renderSittingOut(round)}
                          </div>
                        </div>
                        );
                      })
                    )}
                    </div>
                  </div>

                  {/* Upcoming Matches */}
                  <div className="space-y-2.5">
                    <div className="flex justify-between items-center gap-3">
                      <div className="flex items-center gap-2">
                        <h3 className="text-lg font-bold text-slate-900">Upcoming Matches</h3>
                        <span className="text-xs text-slate-500 font-medium">
                          Next {nextUpcomingMatches.length} of {upcomingMatches.length}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={openManualMatchModal}
                          disabled={activePlayersList.length < 4}
                          title="Insert a manual match as the next upcoming match"
                          className="flex items-center gap-1 px-2.5 py-1 text-xs font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-40 border border-emerald-200 rounded-lg"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Manual Match</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setUpcomingMatchesExpanded(expanded => !expanded)}
                          aria-expanded={upcomingMatchesExpanded}
                          aria-controls="upcoming-matches-content"
                          aria-label={`${upcomingMatchesExpanded ? 'Collapse' : 'Expand'} upcoming matches`}
                          className="flex items-center gap-1 px-2 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-200 rounded-lg"
                        >
                          {upcomingMatchesExpanded ? 'Hide' : 'Show'}
                          <ChevronDown className={`w-4 h-4 transition-transform ${upcomingMatchesExpanded ? 'rotate-180' : ''}`} />
                        </button>
                      </div>
                    </div>
                    <div id="upcoming-matches-content" hidden={!upcomingMatchesExpanded} className="space-y-2.5">
                    {unanchoredRegenerations.map(renderRegenerationMessage)}
                    {nextUpcomingMatches.length === 0 ? (
                      <div className="bg-white rounded-2xl border border-slate-200 p-4 text-center text-sm text-slate-500">
                        No upcoming matches. Finish the session to see the summary.
                      </div>
                    ) : (
                      <>
                        <div className="space-y-4">
                          {upcomingRoundGroups.map(({ round, matches }) => (
                            <div key={round.id} className="space-y-2">
                              {regenerationHistory
                                .filter(regeneration => regeneration.firstRoundNumber === round.roundNumber)
                                .map(renderRegenerationMessage)}
                              <div className="bg-white rounded-2xl p-4 border border-slate-200">
                                <div className="flex justify-between items-center mb-3 pb-2 border-b border-slate-100">
                                  <span className="font-black text-sm uppercase tracking-wider text-emerald-900 bg-emerald-100 px-3 py-1 rounded-lg">
                                    Round {round.roundNumber}
                                  </span>
                                  <span className="text-xs text-slate-500 font-medium">⏳ Upcoming</span>
                                </div>
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                  {matches.map(match => renderMatchCard(round, match))}
                                </div>
                                {renderSittingOut(round)}
                              </div>
                            </div>
                          ))}
                        </div>
                        <div className="flex justify-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={handleShowMoreUpcoming}
                            disabled={activePlayersList.length < 4 || scheduleNeedsRegeneration}
                            title={scheduleNeedsRegeneration ? 'Regenerate upcoming matches to apply player changes' : undefined}
                            className="px-4 py-2 bg-white hover:bg-slate-50 disabled:opacity-40 text-emerald-700 border border-emerald-300 rounded-xl text-sm font-bold shadow-2xs transition"
                          >
                            Show More Upcoming Matches
                          </button>
                          {upcomingVisibleCount > 5 && (
                            <button
                              type="button"
                              onClick={() => setUpcomingVisibleCount(5)}
                              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 rounded-xl text-sm font-bold transition"
                            >
                              Show Less
                            </button>
                          )}
                        </div>
                      </>
                    )}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* PLAYERS MANAGEMENT */}
        {visibleTab === 'players' && (() => {
          const sortedPlayers = [...players].sort((a, b) =>
            a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
          );
          const nextSessionPlayers = sortedPlayers.filter(p => p.active);
          const activeCount = players.filter(p => p.active).length;
          const percentageOverridden = isPlayPercentageOverridden(activeCount);
          const overriddenMessage =
            percentageNotice ||
            (percentageOverridden
              ? `With ${activeCount} active players (a multiple of 4), everyone plays 100%. Any percentage below 100% is overridden to 100%.`
              : '');
          return (
            <div className="space-y-4">
              {activeSession && (
                <div className="bg-emerald-50 rounded-2xl border border-emerald-200 p-4 space-y-2">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <h3 className="font-bold text-slate-900">Mid-Session Adjustments</h3>
                      <p className="text-xs text-slate-600">
                        Change active players or play percentages, then regenerate upcoming matches. Logged scores are kept.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowRegenerateConfirm(true)}
                      disabled={activeCount < 4}
                      className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white font-semibold rounded-xl text-sm transition flex items-center justify-center gap-1.5"
                    >
                      <RefreshCw className="w-4 h-4" />
                      <span>Regenerate Upcoming</span>
                    </button>
                  </div>
                  {activeCount < 4 && (
                    <p className="text-xs font-semibold text-rose-600">
                      Select at least 4 active players to regenerate upcoming matches.
                    </p>
                  )}
                </div>
              )}

              {overriddenMessage && (
                <div
                  role="alert"
                  className="rounded-xl bg-amber-50 border border-amber-300 p-3 text-xs font-semibold text-amber-900"
                >
                  {overriddenMessage}
                </div>
              )}

              {/* Choose players for next session */}
              <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h3 className="text-lg font-bold text-slate-900">
                      {activeSession ? 'Players for Current Session' : 'Choose Players for Next Session'}
                    </h3>
                    <p className="text-xs text-slate-500">
                      {nextSessionPlayers.length} of {players.length} selected • Play % = share of games played
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setAllPlayersActive(true)}
                      disabled={players.length === 0}
                      className="px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-40 text-emerald-700 border border-emerald-200 rounded-xl text-xs font-bold transition"
                    >
                      Select All
                    </button>
                    <button
                      type="button"
                      onClick={() => setAllPlayersActive(false)}
                      disabled={players.length === 0}
                      className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 disabled:opacity-40 text-slate-700 border border-slate-200 rounded-xl text-xs font-bold transition"
                    >
                      Clear
                    </button>
                  </div>
                </div>

                <form onSubmit={handleAddPlayer} className="space-y-1.5">
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={newPlayerName}
                      onChange={e => {
                        setNewPlayerName(e.target.value);
                        if (playerAddError) setPlayerAddError('');
                      }}
                      placeholder="Add a player to the next session"
                      aria-label="New player name"
                      className="flex-1 bg-white border border-slate-300 rounded-xl px-4 py-3 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500 shadow-2xs"
                    />
                    <button
                      type="submit"
                      className="px-6 py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-xl shadow transition flex items-center space-x-1"
                    >
                      <Plus className="w-5 h-5" />
                      <span className="hidden sm:inline">Add Player</span>
                    </button>
                  </div>
                  {playerAddError && (
                    <p className="text-xs font-semibold text-rose-600">{playerAddError}</p>
                  )}
                </form>

                {nextSessionPlayers.length === 0 ? (
                  <p className="text-sm text-slate-500 text-center py-4">
                    {players.length === 0
                      ? 'Add players above to choose who\'s playing next.'
                      : 'No players selected yet. Add a new player above or select existing players below.'}
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
                    {nextSessionPlayers.map(player => {
                      const stats = activeSession ? playerStats.find(s => s.playerId === player.id) : undefined;
                      const effectivePct = getEffectivePlayPercentage(player, activeCount);
                      return (
                        <div
                          key={player.id}
                          className="card-contrast p-3 rounded-2xl border text-left transition flex items-center justify-between gap-2 bg-emerald-50 border-emerald-500 shadow-2xs"
                        >
                          <button
                            type="button"
                            onClick={() => togglePlayerActive(player.id)}
                            aria-pressed="true"
                            title={`Remove ${player.name} from next session`}
                            className="min-w-0 flex-1 text-left"
                          >
                            <h4 className="font-bold text-slate-900 text-sm truncate">{player.name}</h4>
                            {stats && (
                              <p className="text-xs text-slate-500 mt-0.5">
                                {`${stats.gamesPlayed} games • ${stats.wins}W-${stats.losses}L`}
                              </p>
                            )}
                          </button>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <PercentInput
                              key={`${player.id}-${effectivePct}`}
                              value={effectivePct}
                              onCommit={value => handleSetPlayPercentage(player.id, value)}
                            />
                            <button
                              type="button"
                              onClick={() => togglePlayerActive(player.id)}
                              aria-label={`Remove ${player.name} from next session`}
                              title={`Remove ${player.name} from next session`}
                              className="w-7 h-7 rounded-full flex items-center justify-center bg-emerald-600 text-white"
                            >
                              <Check className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* All Players: running list */}
              <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-4 space-y-3">
                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
                  <div>
                    <h2 className="text-xl font-bold text-slate-900">All Players ({players.length})</h2>
                    <p className="text-slate-500 text-xs">
                      Running list of everyone you've added, saved for future sessions.
                    </p>
                  </div>

                  <div className="flex items-center space-x-2 w-full sm:w-auto">
                    <button
                      onClick={() => {
                        setBatchAddError('');
                        setShowBatchModal(true);
                      }}
                      className="flex-1 sm:flex-none px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold rounded-xl text-sm transition"
                    >
                      Batch Add
                    </button>
                  </div>
                </div>

                {sortedPlayers.length === 0 ? (
                  <p className="text-sm text-slate-500 text-center py-3">
                    Add players to build your running list.
                  </p>
                ) : (
                  <ul className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                    {sortedPlayers.map(player => (
                      <li
                        key={player.id}
                        className="flex items-center justify-between gap-2 px-3 py-2.5 bg-white"
                      >
                        <span className="card-contrast font-semibold text-slate-900 text-sm truncate flex-1">
                          {player.name}
                        </span>
                        {player.active && (
                          <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-full px-2 py-0.5">
                            {getEffectivePlayPercentage(player, activeCount)}%
                          </span>
                        )}
                        {!player.active && (
                          <button
                            type="button"
                            onClick={() => togglePlayerActive(player.id)}
                            className="p-1.5 text-emerald-600 hover:text-emerald-700 rounded-lg transition"
                            title={`Add ${player.name} to next session`}
                            aria-label={`Add ${player.name} to next session`}
                          >
                            <Plus className="w-4 h-4" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setPlayerToDeleteId(player.id)}
                          className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg transition"
                          title={`Remove ${player.name}`}
                          aria-label={`Remove ${player.name}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          );
        })()}

        {/* TAB 3: STANDINGS & LEADERBOARD */}
        {visibleTab === 'standings' && (
          <div className="space-y-4">
            <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-4">
              <div className="flex justify-between items-center mb-4">
                <h2 className="text-xl font-bold text-slate-900 flex items-center space-x-2">
                  <Trophy className="w-5 h-5 text-amber-500" />
                  <span>Session Standings & Leaderboard</span>
                </h2>
                <span className="text-xs text-slate-500">
                  {activeSession ? `${loggedMatchesCount} games logged` : 'No active session'}
                </span>
              </div>
              <p className="text-xs text-slate-500 mb-3">{PLACING_RULE_DESCRIPTION}</p>

              {!hasActiveSession ? (
                <p className="text-center py-8 text-slate-500">
                  Start a session to view standings and stats.
                </p>
              ) : playerStats.length === 0 ? (
                <p className="text-center py-8 text-slate-500">No match data recorded yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs font-bold text-slate-500 uppercase">
                        <th className="py-2 px-2">Rank & Player</th>
                        <th className="py-2 px-2 text-center">Played</th>
                        <th className="py-2 px-2 text-center">Record (W-L)</th>
                        <th className="py-2 px-2 text-center">Avg Point Diff</th>
                        <th className="py-2 px-2 text-center">Win %</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-sm">
                      {[...playerStats]
                        .sort(comparePlayerStats)
                        .map((row, idx) => (
                          <tr key={row.playerId} className="hover:bg-slate-50/80">
                            <td className="py-2 px-2 font-semibold text-slate-900 flex items-center space-x-2">
                              <span
                                className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold ${
                                  idx === 0
                                    ? 'bg-amber-400 text-amber-950'
                                    : idx === 1
                                    ? 'bg-slate-300 text-slate-800'
                                    : idx === 2
                                    ? 'bg-amber-700/30 text-amber-900'
                                    : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                {idx + 1}
                              </span>
                              <span>{row.name}</span>
                            </td>
                            <td className="py-2 px-2 text-center text-slate-600">{row.gamesPlayed}</td>
                            <td className="py-2 px-2 text-center font-bold text-emerald-700">
                              {row.wins} - {row.losses}
                            </td>
                            <td
                              className={`py-2 px-2 text-center font-bold ${
                                averagePointDiff(row) > 0
                                  ? 'text-emerald-600'
                                  : averagePointDiff(row) < 0
                                  ? 'text-rose-600'
                                  : 'text-slate-500'
                              }`}
                            >
                              {formatAveragePointDiff(row)}
                            </td>
                            <td className="py-2 px-2 text-center text-slate-700 font-semibold">
                              {formatWinRate(row)}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 4: HISTORY */}
        {visibleTab === 'history' && (
          <div className="space-y-4">
            <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-4">
              <h2 className="text-xl font-bold text-slate-900 mb-4 flex items-center space-x-2">
                <HistoryIcon className="w-5 h-5 text-emerald-600" />
                <span>Session & Round History</span>
              </h2>

              {historySessions.length === 0 ? (
                <p className="text-center py-8 text-slate-500">No past sessions recorded in localStorage.</p>
              ) : (
                <div className="space-y-4">
                  {historySessions.map(sess => {
                    const { winner, people, games, stats } = getSessionHistorySummary(sess);
                    const isExpanded = expandedHistoryId === sess.id;
                    const playedRounds = sess.rounds
                      .map(round => ({
                        round,
                        matches: round.matches.filter(match => isMatchCompleted(match)),
                      }))
                      .filter(group => group.matches.length > 0);

                    return (
                      <div key={sess.id} className="border border-slate-200 rounded-2xl p-3 bg-slate-50/50">
                        <div className="flex justify-between items-start gap-3">
                          <div className="space-y-1">
                            <div className="flex items-center space-x-2">
                              <span className="text-xs bg-emerald-100 text-emerald-800 font-bold px-2 py-0.5 rounded-full uppercase">
                                Completed
                              </span>
                              <span className="text-xs text-slate-500">
                                {new Date(sess.createdAt).toLocaleDateString()}
                              </span>
                            </div>
                            <h4 className="font-bold text-slate-900 text-base">{sess.name}</h4>
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                              <span className="font-semibold text-amber-700">🏆 {winner}</span>
                              <span>{people} people</span>
                              <span>{sess.numCourts} court{sess.numCourts > 1 ? 's' : ''}</span>
                              <span>{games} game{games !== 1 ? 's' : ''}</span>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              onClick={() => setSessionToDeleteId(sess.id)}
                              className="p-1.5 bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 rounded-xl transition"
                              title="Delete Session"
                              aria-label={`Delete session ${sess.name}`}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                            <button
                              onClick={() => setExpandedHistoryId(isExpanded ? null : sess.id)}
                              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-semibold shadow"
                            >
                              {isExpanded ? 'Show Less' : 'Show More'}
                            </button>
                          </div>
                        </div>

                        {isExpanded && (
                          <div className="mt-3 pt-3 border-t border-slate-200 space-y-3">
                            {/* Session Stats */}
                            <div className="bg-white rounded-xl border border-slate-200 p-3">
                              <h5 className="font-bold text-slate-900 text-sm mb-2">Session Stats</h5>
                              <p className="text-[11px] text-slate-500 mb-2">{PLACING_RULE_DESCRIPTION}</p>
                              {stats.length === 0 ? (
                                <p className="text-xs text-slate-500">No played games recorded for this session.</p>
                              ) : (
                                <div className="overflow-x-auto">
                                  <table className="w-full text-left border-collapse">
                                    <thead>
                                      <tr className="border-b border-slate-200 text-[11px] font-bold text-slate-500 uppercase">
                                        <th className="py-2 px-2">Rank & Player</th>
                                        <th className="py-2 px-2 text-center">Played</th>
                                        <th className="py-2 px-2 text-center">Record (W-L)</th>
                                        <th className="py-2 px-2 text-center">Avg Point Diff</th>
                                        <th className="py-2 px-2 text-center">Win %</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100 text-xs">
                                      {stats.map((row, idx) => (
                                        <tr key={row.playerId} className="hover:bg-slate-50/80">
                                          <td className="py-1.5 px-2 font-semibold text-slate-900">
                                            <div className="flex items-center space-x-1.5">
                                              <span
                                                className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold ${
                                                  idx === 0
                                                    ? 'bg-amber-400 text-amber-950'
                                                    : idx === 1
                                                    ? 'bg-slate-300 text-slate-800'
                                                    : idx === 2
                                                    ? 'bg-amber-700/30 text-amber-900'
                                                    : 'bg-slate-100 text-slate-600'
                                                }`}
                                              >
                                                {idx + 1}
                                              </span>
                                              <span className="truncate">{row.name}</span>
                                            </div>
                                          </td>
                                          <td className="py-1.5 px-2 text-center text-slate-600">{row.gamesPlayed}</td>
                                          <td className="py-1.5 px-2 text-center font-bold text-emerald-700">
                                            {row.wins}-{row.losses}
                                          </td>
                                          <td
                                            className={`py-1.5 px-2 text-center font-bold ${
                                              averagePointDiff(row) > 0
                                                ? 'text-emerald-600'
                                                : averagePointDiff(row) < 0
                                                ? 'text-rose-600'
                                                : 'text-slate-500'
                                            }`}
                                          >
                                            {formatAveragePointDiff(row)}
                                          </td>
                                          <td className="py-1.5 px-2 text-center text-slate-700 font-semibold">
                                            {formatWinRate(row)}
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              )}
                            </div>

                            {/* Played Games Breakdown */}
                            {playedRounds.length === 0 ? (
                              <p className="text-sm text-slate-500">No played games recorded for this session.</p>
                            ) : (
                              playedRounds.map(({ round, matches }) => (
                                <div key={round.id} className="bg-white rounded-xl border border-slate-200 p-3 space-y-2">
                                  <div className="flex items-center space-x-2">
                                    <span className="font-black text-xs uppercase tracking-wider text-emerald-900 bg-emerald-100 px-2 py-0.5 rounded-md">
                                      Round {round.roundNumber}
                                    </span>
                                  </div>
                                  <div className="space-y-2">
                                    {matches.map(match => {
                                      const t1 = match.score?.team1Score ?? 0;
                                      const t2 = match.score?.team2Score ?? 0;
                                      const team1Won = t1 > t2;
                                      const team2Won = t2 > t1;
                                      return (
                                        <div
                                          key={match.id}
                                          className="border border-slate-100 rounded-lg p-2 bg-slate-50/50 space-y-1"
                                        >
                                          <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-800 bg-slate-100 px-2 py-0.5 rounded">
                                            Court {match.courtNumber}
                                          </span>
                                          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 text-sm">
                                            <span
                                              className={`text-right truncate ${
                                                team1Won ? 'font-bold text-slate-900' : 'text-slate-600'
                                              }`}
                                            >
                                              {getPlayerName(match.team1[0])} & {getPlayerName(match.team1[1])}
                                            </span>
                                            <span className="px-2 font-black text-slate-900">
                                              {t1} - {t2}
                                            </span>
                                            <span
                                              className={`truncate ${
                                                team2Won ? 'font-bold text-slate-900' : 'text-slate-600'
                                              }`}
                                            >
                                              {getPlayerName(match.team2[0])} & {getPlayerName(match.team2[1])}
                                            </span>
                                          </div>
                                        </div>
                                      );
                                    })}
                                  </div>
                                </div>
                              ))
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 5: SETTINGS */}
        {visibleTab === 'settings' && (
          <div className="space-y-4">
            <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 space-y-5">
              <h2 className="text-xl font-bold text-slate-900">App Preferences</h2>

              <div className="flex items-center justify-between py-3 border-b border-slate-100">
                <div>
                  <h4 className="font-bold text-slate-900 text-sm">Sunlight Outdoor Mode</h4>
                  <p className="text-xs text-slate-500">Maximize contrast with high-visibility borders and fonts</p>
                </div>
                <button
                  onClick={() => setSettings(s => ({ ...s, sunlightMode: !s.sunlightMode }))}
                  className={`w-12 h-6 flex items-center rounded-full p-1 transition ${
                    settings.sunlightMode ? 'bg-emerald-600 justify-end' : 'bg-slate-300 justify-start'
                  }`}
                >
                  <div className="w-4 h-4 rounded-full bg-white shadow-md"></div>
                </button>
              </div>

              <div className="flex items-center justify-between py-3 border-b border-slate-100">
                <div>
                  <h4 className="font-bold text-slate-900 text-sm">Audio Cues & Whistle</h4>
                  <p className="text-xs text-slate-500">Play confirmation and round-start audio feedback</p>
                </div>
                <button
                  onClick={() => setSettings(s => ({ ...s, soundEnabled: !s.soundEnabled }))}
                  className={`w-12 h-6 flex items-center rounded-full p-1 transition ${
                    settings.soundEnabled ? 'bg-emerald-600 justify-end' : 'bg-slate-300 justify-start'
                  }`}
                >
                  <div className="w-4 h-4 rounded-full bg-white shadow-md"></div>
                </button>
              </div>

              <div className="flex items-center justify-between py-3">
                <div>
                  <h4 className="font-bold text-slate-900 text-sm">Developer Tools</h4>
                  <p className="text-xs text-slate-500">
                    Enable test-score generation, matchup diagnostics, and device reset controls
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.debugMode}
                  aria-label="Developer Tools"
                  onClick={() => {
                    const debugMode = !settings.debugMode;
                    setSettings(current => ({ ...current, debugMode }));
                    if (!debugMode) setShowMatchDebug(false);
                  }}
                  className={`w-12 h-6 flex items-center rounded-full p-1 transition ${
                    settings.debugMode ? 'bg-emerald-600 justify-end' : 'bg-slate-300 justify-start'
                  }`}
                >
                  <div className="w-4 h-4 rounded-full bg-white shadow-md"></div>
                </button>
              </div>
            </div>

            {settings.debugMode && (
              <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-4 space-y-4">
                <div>
                  <h2 className="text-lg font-bold text-slate-900">Developer Tools</h2>
                  <p className="text-xs text-slate-500">
                    Test scores, matchup diagnostics, and device reset controls
                  </p>
                </div>

                <div className="border-t border-slate-100 pt-3 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <h3 className="font-bold text-slate-900 text-sm">Matchup Algorithm Debug</h3>
                      <p className="text-xs text-slate-500">Match order, skip status, scheduling state, and future matchup adjustments</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowMatchDebug(show => !show)}
                      aria-expanded={showMatchDebug}
                      aria-controls="matchup-debug-dump"
                      className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold transition"
                    >
                      {showMatchDebug ? 'Show Less' : 'Show More'}
                    </button>
                  </div>
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <p className="text-xs text-slate-500">
                      {activeSession
                        ? 'Generate random final scores for up to 5 upcoming matches.'
                        : 'Start an active session to generate test scores.'}
                    </p>
                    <button
                      type="button"
                      onClick={handleGenerateTestScores}
                      disabled={!activeSession || upcomingMatches.length === 0}
                      className="px-3 py-2 bg-amber-100 hover:bg-amber-200 disabled:opacity-40 text-amber-900 rounded-xl text-xs font-bold transition"
                    >
                      Generate Test Scores
                    </button>
                  </div>
                  {showMatchDebug && (
                    <textarea
                      id="matchup-debug-dump"
                      readOnly
                      value={matchupDebugDump}
                      rows={16}
                      className="w-full rounded-xl border border-slate-300 bg-slate-50 p-3 font-mono text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      aria-label="Matchup algorithm debug dump"
                    />
                  )}
                </div>

                <div className="border-t border-slate-100 pt-3">
                  <div className="rounded-xl border border-rose-200 bg-rose-50/40 p-3 space-y-3">
                    <div>
                      <h3 className="font-bold text-slate-900 text-sm">Kick Everyone Out</h3>
                      <p className="text-xs text-slate-500">
                        Force every connected tab and device to clear its local app data and reload the latest
                        cloud state. Stale devices will no longer be able to overwrite shared data.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setForceReloadStatus('idle');
                        setShowForceReloadConfirm(true);
                      }}
                      disabled={!cloudSyncReady || forceReloadStatus === 'pending'}
                      className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-rose-600 hover:bg-rose-700 disabled:opacity-40 text-white font-semibold rounded-xl shadow transition"
                    >
                      <RefreshCw className={`w-4 h-4 ${forceReloadStatus === 'pending' ? 'animate-spin' : ''}`} />
                      <span>{forceReloadStatus === 'pending' ? 'Kicking Everyone Out...' : 'Kick Everyone Out'}</span>
                    </button>
                    {!cloudSyncReady && (
                      <p className="text-xs text-slate-500">Cloud sync is not connected.</p>
                    )}
                    {forceReloadStatus === 'success' && (
                      <p role="status" className="text-xs font-semibold text-emerald-700">
                        All connected devices will clear local app data and reload the cloud state within a few seconds.
                      </p>
                    )}
                    {forceReloadStatus === 'error' && (
                      <p role="alert" className="text-xs font-semibold text-rose-700">
                        Could not reach cloud sync. No devices were kicked.
                      </p>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </main>

      {/* Bottom Navigation Bar */}
      <nav className="bg-white border-t border-slate-200 fixed bottom-0 left-0 right-0 z-30 shadow-lg">
        <div className="max-w-4xl mx-auto flex justify-around py-1.5 px-1">
          <button
            onClick={() => setActiveTab('players')}
            className={`flex flex-col items-center py-1 px-2 rounded-xl transition ${
              visibleTab === 'players' ? 'text-emerald-700 font-bold bg-emerald-50' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <Users className="w-4 h-4 mb-0.5" />
            <span className="text-[11px]">Players</span>
          </button>

          <button
            onClick={() => setActiveTab('session')}
            className={`flex flex-col items-center py-1 px-2 rounded-xl transition ${
              visibleTab === 'session' ? 'text-emerald-700 font-bold bg-emerald-50' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <Play className="w-4 h-4 mb-0.5" />
            <span className="text-[11px]">Matches</span>
          </button>

          {hasActiveSession && (
            <button
              onClick={() => setActiveTab('standings')}
              className={`flex flex-col items-center py-1 px-2 rounded-xl transition ${
                visibleTab === 'standings' ? 'text-emerald-700 font-bold bg-emerald-50' : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <Trophy className="w-4 h-4 mb-0.5" />
              <span className="text-[11px]">Standings</span>
            </button>
          )}

          <button
            onClick={() => setActiveTab('history')}
            className={`flex flex-col items-center py-1 px-2 rounded-xl transition ${
              visibleTab === 'history' ? 'text-emerald-700 font-bold bg-emerald-50' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <HistoryIcon className="w-4 h-4 mb-0.5" />
            <span className="text-[11px]">History</span>
          </button>

          <button
            onClick={() => setActiveTab('settings')}
            className={`flex flex-col items-center py-1 px-2 rounded-xl transition ${
              visibleTab === 'settings' ? 'text-emerald-700 font-bold bg-emerald-50' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <SettingsIcon className="w-4 h-4 mb-0.5" />
            <span className="text-[11px]">Settings</span>
          </button>
        </div>
      </nav>

      {/* MODAL: SESSION SUMMARY */}
      {finishedSession && finishedSessionSummary && (
        <div
          className="fixed inset-0 bg-slate-950/60 z-50 flex items-center justify-center p-3 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="session-summary-title"
        >
          <div className="bg-white rounded-2xl max-w-lg w-full p-5 shadow-xl space-y-4 max-h-[90vh] overflow-y-auto animate-in fade-in zoom-in-95">
            <div className="flex justify-between items-start gap-3">
              <div>
                <h3
                  id="session-summary-title"
                  className="text-xl font-black text-slate-900 flex items-center gap-2"
                >
                  <Trophy className="w-5 h-5 text-amber-500" />
                  <span>Session Summary</span>
                </h3>
                <p className="text-sm font-semibold text-slate-700 mt-1">{finishedSession.name}</p>
              </div>
              <button
                onClick={() => setFinishedSession(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600"
                aria-label="Close summary"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-2">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Players</p>
                <p className="text-lg font-black text-slate-900">{finishedSessionSummary.people}</p>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-2">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Games</p>
                <p className="text-lg font-black text-slate-900">{finishedSessionSummary.games}</p>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-2">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Play To</p>
                <p className="text-lg font-black text-slate-900">{finishedSession.targetScore ?? 11}</p>
              </div>
            </div>

            {finishedSessionSummary.stats.length === 0 ? (
              <p className="text-center py-6 text-slate-500 text-sm">
                No completed games in this session.
              </p>
            ) : (
              <>
                <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-center">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">Winner</p>
                  <p className="text-lg font-black text-emerald-950">{finishedSessionSummary.winner}</p>
                </div>
                <p className="text-[11px] text-slate-500">{PLACING_RULE_DESCRIPTION}</p>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 text-[11px] font-bold text-slate-500 uppercase">
                        <th className="py-2 px-2">Rank &amp; Player</th>
                        <th className="py-2 px-2 text-center">Played</th>
                        <th className="py-2 px-2 text-center">W-L</th>
                        <th className="py-2 px-2 text-center">Avg Point Diff</th>
                        <th className="py-2 px-2 text-center">Win %</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-sm">
                      {finishedSessionSummary.stats.map((row, idx) => (
                        <tr key={row.playerId} className="hover:bg-slate-50/80">
                          <td className="py-2 px-2 font-semibold text-slate-900">
                            <div className="flex items-center space-x-2">
                              <span
                                className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold ${
                                  idx === 0
                                    ? 'bg-amber-400 text-amber-950'
                                    : idx === 1
                                    ? 'bg-slate-300 text-slate-800'
                                    : idx === 2
                                    ? 'bg-amber-700/30 text-amber-900'
                                    : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                {idx + 1}
                              </span>
                              <span>{row.name}</span>
                            </div>
                          </td>
                          <td className="py-2 px-2 text-center text-slate-600">{row.gamesPlayed}</td>
                          <td className="py-2 px-2 text-center font-bold text-emerald-700">
                            {row.wins}-{row.losses}
                          </td>
                          <td
                            className={`py-2 px-2 text-center font-bold ${
                              averagePointDiff(row) > 0
                                ? 'text-emerald-600'
                                : averagePointDiff(row) < 0
                                ? 'text-rose-600'
                                : 'text-slate-500'
                            }`}
                          >
                            {formatAveragePointDiff(row)}
                          </td>
                          <td className="py-2 px-2 text-center text-slate-700 font-semibold">
                            {formatWinRate(row)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            <button
              type="button"
              onClick={() => setFinishedSession(null)}
              className="w-full px-4 py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-xl shadow transition"
            >
              Close
            </button>
          </div>
        </div>
      )}

      {/* MODAL: START NEW SESSION */}
      {showNewSessionModal && (
        <div className="fixed inset-0 bg-slate-950/60 z-50 flex items-center justify-center p-3 backdrop-blur-xs">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 shadow-xl space-y-5 animate-in fade-in zoom-in-95">
            <div className="flex justify-between items-center">
              <h3 className="text-xl font-bold text-slate-900">Start New Pickleball Session</h3>
              <button onClick={() => setShowNewSessionModal(false)} className="p-1 rounded-lg text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateSession} className="space-y-4">
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1">Session Name</label>
                <input
                  type="text"
                  value={sessionNameInput}
                  onChange={e => setSessionNameInput(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-4 py-3 text-slate-900 font-medium focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1">Number of Courts</label>
                  <select
                    value={numCourtsInput}
                    onChange={e => setNumCourtsInput(Number(e.target.value))}
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-3 text-slate-900 font-medium focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  >
                    {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(n => (
                      <option key={n} value={n}>{n} Court{n > 1 ? 's' : ''}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1">Play To</label>
                  <select
                    value={targetScoreInput}
                    onChange={e => setTargetScoreInput(Number(e.target.value))}
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-3 text-slate-900 font-medium focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  >
                    {[11, 15, 21].map(n => (
                      <option key={n} value={n}>First to {n}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="pt-2 flex space-x-3">
                <button
                  type="button"
                  onClick={() => setShowNewSessionModal(false)}
                  className="flex-1 px-4 py-3 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold rounded-xl transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="flex-1 px-4 py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-xl shadow transition"
                >
                  Start Session
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: INSERT MANUAL MATCH */}
      {showManualMatchModal && activeSession && (
        <div
          className="fixed inset-0 bg-slate-950/60 z-50 flex items-center justify-center p-3 backdrop-blur-xs overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="manual-match-title"
        >
          <div className="bg-white rounded-2xl max-w-md w-full p-5 shadow-xl space-y-4 animate-in fade-in zoom-in-95">
            <div className="flex justify-between items-start gap-3">
              <div>
                <h3 id="manual-match-title" className="text-lg font-bold text-slate-900">
                  Manual Match
                </h3>
                <p className="text-sm text-slate-600 mt-1">
                  Choose four active players. The match will be inserted as the next match, before the existing upcoming matches.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowManualMatchModal(false);
                  setManualMatchError('');
                }}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600"
                aria-label="Cancel"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {activePlayersList.length < 4 ? (
              <p className="text-sm font-semibold text-rose-600">
                Select at least 4 active players before inserting a manual match.
              </p>
            ) : (
              <>
                <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-3 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-bold text-slate-900">Voice pick players</p>
                    <p className="text-[11px] text-slate-600">
                      Say &ldquo;{manualVoiceExample}&rdquo;.
                    </p>
                  </div>
                  <VoiceInputButton
                    label="Speak"
                    ariaLabel="Voice select four players"
                    title='Say "Alice and Bob versus Cara and Drew"'
                    onStart={() => {
                      setManualMatchError('');
                      showVoiceNotice(
                        'listening',
                        `Listening for four players — e.g. "${manualVoiceExample}".`,
                        false
                      );
                    }}
                    onEnd={handleVoiceEnd}
                    onError={message => {
                      setManualMatchError(message);
                      showVoiceNotice('error', message);
                    }}
                    onTranscript={handleManualVoiceTranscript}
                  />
                </div>

                <div className="space-y-2">
                  {[1, 2].map(team => (
                    <div key={team} className="space-y-1.5">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                        Team {team}
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        {MANUAL_MATCH_SLOTS.filter(slot => slot.team === team).map(slot => (
                          <label key={slot.index} className="space-y-1">
                            <span className="sr-only">{slot.label}</span>
                            <select
                              aria-label={slot.label}
                              value={manualPlayerIds[slot.index]}
                              onChange={e => setManualPlayer(slot.index, e.target.value)}
                              className="w-full bg-slate-50 border border-slate-300 rounded-xl px-2.5 py-2 text-sm text-slate-900 font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-500"
                            >
                              <option value="">Select player</option>
                              {activePlayersSorted.map(player => (
                                <option
                                  key={player.id}
                                  value={player.id}
                                  disabled={manualPlayerIds.some(
                                    (id, index) => index !== slot.index && id === player.id
                                  )}
                                >
                                  {player.name}
                                </option>
                              ))}
                            </select>
                          </label>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>

                {manualMatchError && (
                  <p role="alert" className="text-xs font-semibold text-rose-600">
                    {manualMatchError}
                  </p>
                )}

                <div className="space-y-3 pt-1">
                  <div className="space-y-1">
                    <button
                      type="button"
                      onClick={() => handleInsertManualMatch(false)}
                      className="w-full px-4 py-2.5 bg-white hover:bg-slate-50 text-emerald-700 border border-emerald-300 rounded-xl text-sm font-bold transition"
                    >
                      Insert Without Regenerating
                    </button>
                    <p className="text-[11px] text-slate-500 text-center">
                      Adds this next match and keeps existing upcoming matches as-is.
                    </p>
                  </div>
                  <div className="space-y-1">
                    <button
                      type="button"
                      onClick={() => handleInsertManualMatch(true)}
                      className="w-full px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-sm font-bold shadow transition"
                    >
                      Insert &amp; Regenerate Upcoming
                    </button>
                    <p className="text-[11px] text-slate-500 text-center">
                      Adds this next match and rebuilds the upcoming matches after it using current players and play percentages.
                    </p>
                  </div>
                </div>
              </>
            )}

            <button
              type="button"
              onClick={() => {
                setShowManualMatchModal(false);
                setManualMatchError('');
              }}
              className="w-full px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold rounded-xl transition"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* MODAL: CONFIRM REGENERATE UPCOMING MATCHES */}
      {showRegenerateConfirm && activeSession && (
        <div
          className="fixed inset-0 bg-slate-950/60 z-50 flex items-center justify-center p-3 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="regenerate-matches-title"
        >
          <div className="bg-white rounded-2xl max-w-sm w-full p-5 shadow-xl space-y-4 animate-in fade-in zoom-in-95">
            <div className="flex justify-between items-start gap-3">
              <div>
                <h3 id="regenerate-matches-title" className="text-lg font-bold text-slate-900">
                  Regenerate Upcoming Matches?
                </h3>
                <p className="text-sm text-slate-600 mt-1">
                  This replaces unplayed matches after the latest completed match with new matchups
                  using your current players and play percentages. Earlier TBD gaps, completed scores,
                  and skipped matches stay in place.
                </p>
                <p className="text-sm font-semibold text-emerald-800 mt-2">
                  Regenerating from Round {getRegenerationPlan(activeSession.rounds).firstRoundNumber}, Court 1.
                </p>
                {activePlayersList.length < 4 && (
                  <p className="text-xs font-semibold text-rose-600 mt-2">
                    Select at least 4 active players first.
                  </p>
                )}
              </div>
              <button
                onClick={() => setShowRegenerateConfirm(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600"
                aria-label="Cancel"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex space-x-3">
              <button
                type="button"
                onClick={() => setShowRegenerateConfirm(false)}
                className="flex-1 px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold rounded-xl transition"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleRegenerateUpcoming}
                disabled={activePlayersList.length < 4}
                className="flex-1 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white font-semibold rounded-xl shadow transition"
              >
                Regenerate
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: CONFIRM KICK EVERYONE OUT */}
      {showForceReloadConfirm && (
        <div
          className="fixed inset-0 bg-slate-950/60 z-50 flex items-center justify-center p-3 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="force-reload-title"
        >
          <div className="bg-white rounded-2xl max-w-sm w-full p-5 shadow-xl space-y-4 animate-in fade-in zoom-in-95">
            <div className="flex justify-between items-start gap-3">
              <div>
                <h3 id="force-reload-title" className="text-lg font-bold text-slate-900">
                  Kick Everyone Out?
                </h3>
                <p className="text-sm text-slate-600 mt-1">
                  Every connected device and tab will clear its local app data and reload the latest
                  cloud state. Any unsaved local-only changes on those devices will be lost.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowForceReloadConfirm(false)}
                disabled={forceReloadStatus === 'pending'}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 disabled:opacity-40"
                aria-label="Cancel"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {forceReloadStatus === 'error' && (
              <p role="alert" className="text-xs font-semibold text-rose-700">
                Could not reach cloud sync. No devices were kicked.
              </p>
            )}

            <div className="flex space-x-3">
              <button
                type="button"
                onClick={() => setShowForceReloadConfirm(false)}
                disabled={forceReloadStatus === 'pending'}
                className="flex-1 px-4 py-2.5 bg-slate-100 hover:bg-slate-200 disabled:opacity-40 text-slate-700 font-semibold rounded-xl transition"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleForceReloadAllDevices()}
                disabled={forceReloadStatus === 'pending'}
                className="flex-1 px-4 py-2.5 bg-rose-600 hover:bg-rose-700 disabled:opacity-40 text-white font-semibold rounded-xl shadow transition"
              >
                {forceReloadStatus === 'pending' ? 'Kicking...' : 'Kick Everyone Out'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: CONFIRM REMOVE PLAYER */}
      {playerPendingDelete && (
        <div
          className="fixed inset-0 bg-slate-950/60 z-50 flex items-center justify-center p-3 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-player-title"
        >
          <div className="bg-white rounded-2xl max-w-sm w-full p-5 shadow-xl space-y-4 animate-in fade-in zoom-in-95">
            <div className="flex justify-between items-start gap-3">
              <div>
                <h3 id="delete-player-title" className="text-lg font-bold text-slate-900">
                  Remove Player?
                </h3>
                <p className="text-sm text-slate-600 mt-1">
                  <span className="font-semibold text-slate-900">{playerPendingDelete.name}</span> will be
                  removed from All Players and won't be included in new sessions. Their saved match records
                  and historical stats will remain.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPlayerToDeleteId(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600"
                aria-label="Cancel"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex space-x-3">
              <button
                type="button"
                onClick={() => setPlayerToDeleteId(null)}
                className="flex-1 px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold rounded-xl transition"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  deletePlayer(playerPendingDelete.id);
                  setPlayerToDeleteId(null);
                }}
                className="flex-1 px-4 py-2.5 bg-rose-600 hover:bg-rose-700 text-white font-semibold rounded-xl shadow transition"
              >
                Remove Player
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: CONFIRM DELETE SESSION */}
      {sessionPendingDelete && (
        <div
          className="fixed inset-0 bg-slate-950/60 z-50 flex items-center justify-center p-3 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-session-title"
        >
          <div className="bg-white rounded-2xl max-w-sm w-full p-5 shadow-xl space-y-4 animate-in fade-in zoom-in-95">
            <div className="flex justify-between items-start gap-3">
              <div>
                <h3 id="delete-session-title" className="text-lg font-bold text-slate-900">
                  Delete Session?
                </h3>
                <p className="text-sm text-slate-600 mt-1">
                  <span className="font-semibold text-slate-900">{sessionPendingDelete.name}</span> and its
                  game history and stats will be permanently removed.
                </p>
              </div>
              <button
                onClick={() => setSessionToDeleteId(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600"
                aria-label="Cancel"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex space-x-3">
              <button
                type="button"
                onClick={() => setSessionToDeleteId(null)}
                className="flex-1 px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold rounded-xl transition"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handleDeleteSession(sessionPendingDelete.id)}
                className="flex-1 px-4 py-2.5 bg-rose-600 hover:bg-rose-700 text-white font-semibold rounded-xl shadow transition"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: BATCH ADD PLAYERS */}
      {showBatchModal && (
        <div className="fixed inset-0 bg-slate-950/60 z-50 flex items-center justify-center p-3 backdrop-blur-xs">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 shadow-xl space-y-4 animate-in fade-in zoom-in-95">
            <div className="flex justify-between items-center">
              <h3 className="text-xl font-bold text-slate-900">Batch Add Players</h3>
              <button
                onClick={() => {
                  setBatchAddError('');
                  setShowBatchModal(false);
                }}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleBatchAdd} className="space-y-4">
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1">
                  Enter player names (one per line)
                </label>
                <textarea
                  value={batchNames}
                  onChange={e => {
                    setBatchNames(e.target.value);
                    if (batchAddError) setBatchAddError('');
                  }}
                  placeholder="Player One&#10;Player Two&#10;Player Three"
                  rows={6}
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl p-3 text-slate-900 font-medium focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  required
                />
                {batchAddError && (
                  <p className="text-xs font-semibold text-rose-600 mt-1.5">{batchAddError}</p>
                )}
              </div>

              <div className="flex space-x-3">
                <button
                  type="button"
                  onClick={() => {
                    setBatchAddError('');
                    setShowBatchModal(false);
                  }}
                  className="flex-1 px-4 py-3 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold rounded-xl transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="flex-1 px-4 py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-xl shadow transition"
                >
                  Add All Players
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {voiceNotice && (
        <div
          role={voiceNotice.kind === 'error' ? 'alert' : 'status'}
          className={`fixed bottom-20 left-1/2 -translate-x-1/2 z-[60] w-[calc(100%-1.5rem)] max-w-sm rounded-xl px-3.5 py-2.5 text-xs font-semibold shadow-xl border flex items-center gap-2 ${
            voiceNotice.kind === 'error'
              ? 'bg-rose-700 text-white border-rose-800'
              : voiceNotice.kind === 'success'
                ? 'bg-emerald-700 text-white border-emerald-800'
                : 'bg-slate-900 text-white border-slate-700'
          }`}
        >
          {voiceNotice.kind === 'listening' && (
            <span className="w-2 h-2 rounded-full bg-rose-400 animate-pulse shrink-0" />
          )}
          <span className="flex-1">{voiceNotice.message}</span>
          {voiceNotice.kind !== 'listening' && (
            <button
              type="button"
              onClick={() => setVoiceNotice(null)}
              aria-label="Dismiss voice message"
              className="p-0.5 rounded-lg text-white/80 hover:bg-white/20 hover:text-white"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

    </div>
  );
}
