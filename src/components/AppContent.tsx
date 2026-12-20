import { useState, useEffect } from 'react';
import { Play, Trophy, Users, History as HistoryIcon, Settings as SettingsIcon, Sun, Volume2, VolumeX, Plus, Trash2, Check, UserCheck, UserX, X } from 'lucide-react';
import type { Player, PlayMode, Match, Round, SessionState, AppSettings } from '../types';
import { computePlayerStats, generateSocialRound, generateTournamentSeedingRound, computeTournamentStandings, generateBracketRounds } from '../utils/rotations';
import { playSound } from '../utils/storage';

interface AppProps {
  players: Player[];
  setPlayers: React.Dispatch<React.SetStateAction<Player[]>>;
  settings: AppSettings;
  setSettings: React.Dispatch<React.SetStateAction<AppSettings>>;
  sessions: SessionState[];
  setSessions: React.Dispatch<React.SetStateAction<SessionState[]>>;
  activeSession: SessionState | null;
  setActiveSession: React.Dispatch<React.SetStateAction<SessionState | null>>;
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

export function AppContent({
  players,
  setPlayers,
  settings,
  setSettings,
  sessions,
  setSessions,
  activeSession,
  setActiveSession,
}: AppProps) {
  const [activeTab, setActiveTab] = useState<'session' | 'players' | 'standings' | 'history' | 'settings'>(
    activeSession ? 'session' : 'players'
  );

  // New player input state
  const [newPlayerName, setNewPlayerName] = useState('');
  const [batchNames, setBatchNames] = useState('');
  const [showBatchModal, setShowBatchModal] = useState(false);
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);
  const [sessionToDeleteId, setSessionToDeleteId] = useState<string | null>(null);

  // New session modal state
  const [showNewSessionModal, setShowNewSessionModal] = useState(false);
  const [sessionNameInput, setSessionNameInput] = useState('Pickleball Session ' + new Date().toLocaleDateString());
  const [sessionModeInput, setSessionModeInput] = useState<PlayMode>('social');
  const getDefaultCourtCount = () =>
    Math.max(1, Math.floor(players.filter(p => p.active).length / 4));

  const [numCourtsInput, setNumCourtsInput] = useState<number>(() => getDefaultCourtCount());
  const [targetScoreInput, setTargetScoreInput] = useState<number>(settings.defaultTargetScore);
  const [seedingRoundsInput, setSeedingRoundsInput] = useState<number>(3);

  const openNewSessionModal = () => {
    setNumCourtsInput(getDefaultCourtCount());
    setShowNewSessionModal(true);
  };

  // Add single player
  const handleAddPlayer = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPlayerName.trim()) return;
    const newPlayer: Player = {
      id: 'p_' + Date.now() + Math.random().toString(36).substring(2, 6),
      name: newPlayerName.trim(),
      active: true,
      createdAt: Date.now(),
    };
    setPlayers(prev => [...prev, newPlayer]);
    setNewPlayerName('');
    playSound('beep', settings.soundEnabled);
  };

  // Add batch players (one per line)
  const handleBatchAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!batchNames.trim()) return;
    const lines = batchNames.split('\n').map(l => l.trim()).filter(Boolean);
    if (lines.length === 0) return;

    const added: Player[] = lines.map((name, i) => ({
      id: 'p_' + Date.now() + '_' + i,
      name,
      active: true,
      createdAt: Date.now() + i,
    }));

    setPlayers(prev => [...prev, ...added]);
    setBatchNames('');
    setShowBatchModal(false);
    playSound('success', settings.soundEnabled);
  };

  const togglePlayerActive = (id: string) => {
    setPlayers(prev => prev.map(p => p.id === id ? { ...p, active: !p.active } : p));
  };

  const deletePlayer = (id: string) => {
    setPlayers(prev => prev.filter(p => p.id !== id));
  };

  // Start new session
  const handleCreateSession = (e: React.FormEvent) => {
    e.preventDefault();
    const newSession: SessionState = {
      id: 'sess_' + Date.now(),
      createdAt: Date.now(),
      name: sessionNameInput.trim() || 'Pickleball Session',
      mode: sessionModeInput,
      numCourts: numCourtsInput,
      rounds: [],
      tournamentPhase: sessionModeInput === 'tournament' ? 'seeding' : undefined,
      tournamentSettings: {
        seedingRoundsTarget: seedingRoundsInput,
        useHistoricalSeeding: false,
        targetScore: targetScoreInput,
        winByTwo: true,
        bracketFormat: 'balanced_pairs',
      },
    };

    // Generate rounds automatically (social: enough for the next 5 matches; tournament: full schedule)
    const active = players.filter(p => p.active);
    if (active.length >= 4) {
      if (sessionModeInput === 'social') {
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
      } else {
        // Tournament mode: Seeding rounds + bracket rounds
        let currentRounds: Round[] = [];
        const totalSeeding = seedingRoundsInput;
        for (let rNum = 1; rNum <= totalSeeding; rNum++) {
          const round = generateTournamentSeedingRound(players, numCourtsInput, currentRounds, rNum);          round.stageName = `Seeding Round ${rNum} of ${totalSeeding}`;
          currentRounds.push(round);
        }

        // Generate bracket rounds immediately for full tournament schedule preview
        const standings = computeTournamentStandings(players, currentRounds);
        const bracketRounds = generateBracketRounds(standings, numCourtsInput, totalSeeding + 1, newSession.tournamentSettings);
        currentRounds = [...currentRounds, ...bracketRounds];

        newSession.rounds = currentRounds;
      }
    }

    setSessions(prev => [newSession, ...prev]);
    setActiveSession(newSession);
    setShowNewSessionModal(false);
    setActiveTab('session');
    playSound('whistle', settings.soundEnabled);
  };

  // Direct score input update (blank = TBD)
  const handleScoreChange = (roundId: string, matchId: string, teamNum: 1 | 2, value: string) => {
    if (!activeSession) return;
    let score: number | undefined;
    if (value !== '') {
      const parsed = Math.floor(Number(value));
      score = Number.isFinite(parsed) ? Math.max(0, Math.min(99, parsed)) : undefined;
    }
    const updatedRounds = activeSession.rounds.map(r => {
      if (r.id !== roundId) return r;
      const matches = r.matches.map(m => {
        if (m.id !== matchId) return m;
        const currentScore = m.score || { team1Score: undefined, team2Score: undefined, completed: false };
        const t1 = teamNum === 1 ? score : currentScore.team1Score;
        const t2 = teamNum === 2 ? score : currentScore.team2Score;
        const completed = t1 !== undefined && t2 !== undefined;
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

  const handleFinishSession = () => {
    if (!activeSession) return;
    const updatedSession: SessionState = {
      ...activeSession,
      completed: true,
      tournamentPhase: activeSession.mode === 'tournament' ? 'completed' : activeSession.tournamentPhase,
    };
    setActiveSession(updatedSession);
    setSessions(prev => prev.map(s => s.id === updatedSession.id ? updatedSession : s));
    playSound('success', settings.soundEnabled);
  };

  const handleDeleteSession = (id: string) => {
    const remaining = sessions.filter(s => s.id !== id);
    setSessions(remaining);
    if (activeSession?.id === id) {
      setActiveSession(remaining.length > 0 ? remaining[0] : null);
    }
    setExpandedHistoryId(prev => (prev === id ? null : prev));
    setSessionToDeleteId(null);
  };

  // Keep at least 5 upcoming social matches queued as scores are logged
  useEffect(() => {
    if (!activeSession || activeSession.completed || activeSession.mode !== 'social') return;
    if (players.filter(p => p.active).length < 4) return;

    const remaining = activeSession.rounds.reduce(
      (count, r) => count + r.matches.filter(m => !m.score?.completed).length,
      0
    );
    if (remaining >= 5) return;

    let rounds = [...activeSession.rounds];
    let upcoming = remaining;
    let nextRoundNumber = rounds.reduce((max, r) => Math.max(max, r.roundNumber), 0) + 1;

    while (upcoming < 5) {
      const newRound = generateSocialRound(players, activeSession.numCourts, rounds, nextRoundNumber);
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

  const getPlayerName = (id: string) => {
    const found = players.find(p => p.id === id);
    return found ? found.name : 'Unknown';
  };

  const activePlayersList = players.filter(p => p.active);
  const playerStats = computePlayerStats(players, activeSession?.rounds || []);

  const isSessionFinished = (sess: SessionState) =>
    sess.completed === true ||
    (sess.rounds.length > 0 &&
      sess.rounds.every(r => r.matches.length > 0 && r.matches.every(m => m.score?.completed)));

  // Session is complete when explicitly finished or every scheduled match has a final score
  const isSessionComplete = !!activeSession && isSessionFinished(activeSession);

  // History only includes past (completed) sessions, never the in-progress active session
  const historySessions = sessions.filter(isSessionFinished);
  const sessionPendingDelete = sessionToDeleteId
    ? sessions.find(s => s.id === sessionToDeleteId) ?? null
    : null;

  const getSessionHistorySummary = (sess: SessionState) => {
    const sortedStats = [...computePlayerStats(players, sess.rounds)].sort((a, b) => {
      if (b.wins !== a.wins) return b.wins - a.wins;
      if (b.pointDiff !== a.pointDiff) return b.pointDiff - a.pointDiff;
      return b.pointsFor - a.pointsFor;
    });
    const playedStats = sortedStats.filter(s => s.gamesPlayed > 0);
    const winner = playedStats[0] ? playedStats[0].name : '—';

    const playerIds = new Set<string>();
    let games = 0;
    sess.rounds.forEach(round => {
      round.sittingOut.forEach(id => playerIds.add(id));
      round.matches.forEach(match => {
        if (match.score?.completed) games += 1;
        match.team1.forEach(id => playerIds.add(id));
        match.team2.forEach(id => playerIds.add(id));
      });
    });

    return { winner, people: playerIds.size, games, stats: playedStats };
  };

  const loggedRounds = activeSession
    ? activeSession.rounds
        .map(round => ({
          round,
          matches: round.matches.filter(m => m.score?.completed),
        }))
        .filter(group => group.matches.length > 0)
    : [];
  const loggedMatchesCount = loggedRounds.reduce((count, group) => count + group.matches.length, 0);

  const upcomingMatches = activeSession
    ? activeSession.rounds.flatMap(round =>
        round.matches
          .filter(m => !m.score?.completed)
          .map(match => ({ round, match }))
      )
    : [];
  const nextUpcomingMatches = upcomingMatches.slice(0, 5);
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
    const isComplete = t1s !== undefined && t2s !== undefined;

    const renderScoreInput = (teamNum: 1 | 2, score: number | undefined) => (
      <ScoreInput
        key={`${match.id}-${teamNum}-${score === undefined ? 'tbd' : score}`}
        value={score}
        onCommit={value => handleScoreChange(round.id, match.id, teamNum, value)}
      />
    );

    return (
      <div
        key={match.id}
        className={`card-contrast bg-white rounded-2xl p-3 shadow-2xs border ${
          isComplete ? 'border-emerald-300 bg-emerald-50/20' : 'border-slate-200'
        }`}
      >
        <div className="flex justify-between items-center mb-3">
          <span className="font-bold text-xs uppercase tracking-wider text-emerald-800 bg-slate-100 px-2 py-0.5 rounded">
            Round {round.roundNumber} • Court {match.courtNumber}
          </span>
          {isComplete && (
            <span className="text-[10px] bg-emerald-600 text-white font-bold px-2 py-0.5 rounded flex items-center space-x-1">
              <Check className="w-3 h-3" />
              <span>Final</span>
            </span>
          )}
        </div>

        {/* Team 1 vs Team 2 Scoreboard */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between bg-slate-50/50 p-2 rounded-xl border border-slate-100">
            <div className="flex-1 pr-2">
              <div className="text-sm font-bold text-slate-900 truncate">
                {getPlayerName(match.team1[0])} & {getPlayerName(match.team1[1])}
              </div>
            </div>
            {renderScoreInput(1, t1s)}
          </div>

          <div className="flex items-center justify-between bg-slate-50/50 p-2 rounded-xl border border-slate-100">
            <div className="flex-1 pr-2">
              <div className="text-sm font-bold text-slate-900 truncate">
                {getPlayerName(match.team2[0])} & {getPlayerName(match.team2[1])}
              </div>
            </div>
            {renderScoreInput(2, t2s)}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className={`min-h-screen flex flex-col ${settings.sunlightMode ? 'sunlight-mode' : 'bg-slate-100 text-slate-900'}`}>
      {/* Top Header */}
      <header className="bg-emerald-800 text-white shadow-md sticky top-0 z-30">
        <div className="max-w-4xl mx-auto px-3 py-2 flex items-center justify-between">
          <div className="flex items-center space-x-2">
            <div className="w-9 h-9 rounded-full bg-lime-400 flex items-center justify-center shadow">
              <span className="text-xl font-black text-emerald-950">🥒</span>
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight leading-none">PicklePro Matchup</h1>
              <p className="text-xs text-emerald-200">Doubles Rotation & Tournament Engine</p>
            </div>
          </div>

          <div className="flex items-center space-x-2">
            <button
              onClick={() => {
                const next = !settings.sunlightMode;
                setSettings(s => ({ ...s, sunlightMode: next }));
              }}
              className={`p-2 rounded-lg text-xs font-semibold flex items-center space-x-1 ${
                settings.sunlightMode ? 'bg-amber-300 text-slate-950 font-bold' : 'bg-emerald-700/80 hover:bg-emerald-700 text-emerald-100'
              }`}
              title="Toggle Outdoor Sunlight Contrast Mode"
            >
              <Sun className="w-4 h-4" />
              <span className="hidden sm:inline">Sunlight</span>
            </button>

            <button
              onClick={() => {
                const next = !settings.soundEnabled;
                setSettings(s => ({ ...s, soundEnabled: next }));
              }}
              className="p-2 rounded-lg bg-emerald-700/80 hover:bg-emerald-700 text-emerald-100"
              title="Toggle Audio Cues"
            >
              {settings.soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="flex-1 max-w-4xl w-full mx-auto px-3 py-3 pb-20">
        {/* TAB 1: ACTIVE SESSION & COURTS */}
        {activeTab === 'session' && (
          <div className="space-y-4">
            {!activeSession ? (
              <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-8 text-center space-y-4">
                <div className="w-16 h-16 bg-emerald-100 text-emerald-700 rounded-full flex items-center justify-center mx-auto text-2xl font-bold">
                  🏓
                </div>
                <h2 className="text-xl font-bold text-slate-900">No Active Pickleball Session</h2>
                <p className="text-slate-600 max-w-md mx-auto text-sm">
                  Set up courts and start a new social mixer or tournament session with your {activePlayersList.length} active players.
                </p>
                <button
                  onClick={openNewSessionModal}
                  className="px-6 py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-xl shadow transition flex items-center space-x-2 mx-auto"
                >
                  <Play className="w-5 h-5 fill-current" />
                  <span>Start New Session</span>
                </button>
              </div>
            ) : isSessionComplete ? (
              /* SESSION SUMMARY */
              <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 space-y-4 animate-in fade-in">
                <div className="text-center space-y-2">
                  <div className="w-16 h-16 bg-amber-100 text-amber-600 rounded-full flex items-center justify-center mx-auto text-3xl shadow">
                    🏆
                  </div>
                  <h2 className="text-xl font-black text-slate-900">Session Completed!</h2>
                  <p className="text-slate-600 text-sm">Here is the final summary and standings for {activeSession.name}</p>
                </div>

                {/* Final Standings Summary */}
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs font-bold text-slate-500 uppercase">
                        <th className="py-2 px-2">Rank</th>
                        <th className="py-2 px-2">Player</th>
                        <th className="py-2 px-2 text-center">W-L | Point Diff</th>
                        <th className="py-2 px-2 text-center">Win %</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-sm">
                      {[...playerStats]
                        .sort((a, b) => {
                          if (b.wins !== a.wins) return b.wins - a.wins;
                          if (b.pointDiff !== a.pointDiff) return b.pointDiff - a.pointDiff;
                          return b.pointsFor - a.pointsFor;
                        })
                        .map((row, idx) => (
                          <tr key={row.playerId} className="hover:bg-slate-50/80">
                            <td className="py-2 px-2">
                              <span
                                className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-black ${
                                  idx === 0
                                    ? 'bg-amber-400 text-amber-950 shadow'
                                    : idx === 1
                                    ? 'bg-slate-300 text-slate-800'
                                    : idx === 2
                                    ? 'bg-amber-700/30 text-amber-900'
                                    : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                {idx + 1}
                              </span>
                            </td>
                            <td className="py-2 px-2 font-bold text-slate-900">{row.name}</td>
                            <td className="py-2 px-2 text-center font-bold">
                              <span className="text-emerald-700">{row.wins}-{row.losses}</span>
                              <span className="text-slate-400 mx-2">|</span>
                              <span
                                className={
                                  row.pointDiff > 0
                                    ? 'text-emerald-600'
                                    : row.pointDiff < 0
                                    ? 'text-rose-600'
                                    : 'text-slate-500'
                                }
                              >
                                {row.pointDiff > 0 ? `+${row.pointDiff}` : row.pointDiff}
                              </span>
                            </td>
                            <td className="py-2 px-2 text-center text-slate-800 font-black">{row.winRate}%</td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>

                <div className="flex justify-center pt-2">
                  <button
                    onClick={() => setActiveSession(null)}
                    className="px-6 py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-xl shadow transition"
                  >
                    Start New Session
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                {/* Session Header Card */}
                <div className="bg-gradient-to-r from-emerald-900 to-teal-900 text-white rounded-2xl p-4 shadow-md flex flex-col md:flex-row justify-between items-start md:items-center gap-3">
                  <div>
                    <div className="flex items-center space-x-2">
                      <span className="px-2 py-0.5 rounded-full text-xs font-bold uppercase tracking-wide bg-lime-400 text-emerald-950">
                        {activeSession.mode} {activeSession.tournamentPhase ? `(${activeSession.tournamentPhase})` : ''}
                      </span>
                      <span className="text-emerald-300 text-sm">Courts: {activeSession.numCourts}</span>
                    </div>
                    <h2 className="text-xl font-black mt-0.5 text-white">{activeSession.name}</h2>
                    <p className="text-emerald-200 text-xs mt-0.5">
                      {activeSession.mode === 'social'
                        ? `${loggedMatchesCount} scores logged • ${upcomingMatches.length} matches upcoming • ${activePlayersList.length} Active Players`
                        : `${activeSession.rounds.length} Rounds Scheduled • ${activePlayersList.length} Active Players`}
                    </p>
                  </div>

                  <div className="flex items-center space-x-3 w-full md:w-auto">
                    <button
                      onClick={handleFinishSession}
                      className="px-4 py-2 bg-lime-400 hover:bg-lime-300 text-emerald-950 rounded-xl text-xs font-bold"
                    >
                      Finish Session
                    </button>
                  </div>
                </div>

                {activeSession.mode === 'social' ? (
                  <div className="space-y-4">
                    {/* Logged Scores */}
                    <div className="space-y-2.5">
                      <div className="flex justify-between items-center">
                        <h3 className="text-lg font-bold text-slate-900">Logged Scores</h3>
                        <span className="text-xs text-slate-500 font-medium">{loggedMatchesCount} logged</span>
                      </div>
                      {loggedRounds.length === 0 ? (
                        <div className="bg-white rounded-2xl border border-slate-200 p-4 text-center text-sm text-slate-500">
                          No scores logged yet. Enter scores for the upcoming matches below.
                        </div>
                      ) : (
                        loggedRounds.map(({ round, matches }) => (
                          <div key={round.id} className="bg-white rounded-2xl p-4 border border-slate-200">
                            <div className="flex justify-between items-center mb-3 pb-2 border-b border-slate-100">
                              <span className="font-black text-sm uppercase tracking-wider text-emerald-900 bg-emerald-100 px-3 py-1 rounded-lg">
                                Round {round.roundNumber}
                              </span>
                              <span className="text-xs text-slate-500 font-medium">✅ Completed</span>
                            </div>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                              {matches.map(match => renderMatchCard(round, match))}
                            </div>
                            {renderSittingOut(round)}
                          </div>
                        ))
                      )}
                    </div>

                    {/* Next 5 Upcoming Matches */}
                    <div className="space-y-2.5">
                      <div className="flex justify-between items-center">
                        <h3 className="text-lg font-bold text-slate-900">Upcoming Matches</h3>
                        <span className="text-xs text-slate-500 font-medium">
                          Next {nextUpcomingMatches.length} of {upcomingMatches.length}
                        </span>
                      </div>
                      {nextUpcomingMatches.length === 0 ? (
                        <div className="bg-white rounded-2xl border border-slate-200 p-4 text-center text-sm text-slate-500">
                          No upcoming matches. Finish the session to see the summary.
                        </div>
                      ) : (
                        <div className="space-y-4">
                          {upcomingRoundGroups.map(({ round, matches }) => (
                            <div key={round.id} className="bg-white rounded-2xl p-4 border border-slate-200">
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
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  /* Tournament: full schedule of all matches */
                  <div className="space-y-4">
                    {activeSession.rounds.map(round => {
                      const roundComplete = round.matches.length > 0 && round.matches.every(m => m.score?.completed);
                      const roundStarted = round.matches.some(
                        m => m.score?.completed || (m.score?.team1Score || 0) + (m.score?.team2Score || 0) > 0
                      );

                      return (
                        <div
                          key={round.id}
                          className={`rounded-2xl p-4 border transition ${
                            roundComplete
                              ? 'bg-white border-slate-200 opacity-90'
                              : roundStarted
                              ? 'bg-white border-emerald-500 shadow-md ring-2 ring-emerald-500/20'
                              : 'bg-slate-50/80 border-slate-200'
                          }`}
                        >
                          <div className="flex justify-between items-center mb-3 pb-2 border-b border-slate-100">
                            <div className="flex items-center space-x-2">
                              <span className="font-black text-sm uppercase tracking-wider text-emerald-900 bg-emerald-100 px-3 py-1 rounded-lg">
                                Round {round.roundNumber}
                              </span>
                              {round.stageName && (
                                <span className="text-xs bg-teal-100 text-teal-800 px-2 py-1 rounded-md font-semibold">
                                  {round.stageName}
                                </span>
                              )}
                            </div>
                            <span className="text-xs text-slate-500 font-medium">
                              {roundComplete ? '✅ Completed' : roundStarted ? '🟢 In Progress' : '⏳ Upcoming'}
                            </span>
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            {round.matches.map(match => renderMatchCard(round, match))}
                          </div>

                          {/* Sitting Out Players Box */}
                          {renderSittingOut(round)}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* TAB 2: PLAYERS MANAGEMENT */}
        {activeTab === 'players' && (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 bg-white p-4 rounded-2xl shadow-sm border border-slate-200">
              <div>
                <h2 className="text-xl font-bold text-slate-900">Player Roster ({players.length})</h2>
                <p className="text-slate-500 text-xs">
                  {activePlayersList.length} available for upcoming round rotation
                </p>
              </div>

              <div className="flex items-center space-x-2 w-full sm:w-auto">
                <button
                  onClick={() => setShowBatchModal(true)}
                  className="flex-1 sm:flex-none px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold rounded-xl text-sm transition"
                >
                  Batch Add
                </button>
              </div>
            </div>

            {/* Add Player Form */}
            <form onSubmit={handleAddPlayer} className="flex gap-2">
              <input
                type="text"
                value={newPlayerName}
                onChange={e => setNewPlayerName(e.target.value)}
                placeholder="Enter player name (e.g. Chris P.)"
                className="flex-1 bg-white border border-slate-300 rounded-xl px-4 py-3 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500 shadow-2xs"
              />
              <button
                type="submit"
                className="px-6 py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-xl shadow transition flex items-center space-x-1"
              >
                <Plus className="w-5 h-5" />
                <span className="hidden sm:inline">Add Player</span>
              </button>
            </form>

            {/* Players List Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
              {players.map(player => {
                const stats = playerStats.find(s => s.playerId === player.id);
                return (
                  <div
                    key={player.id}
                    className={`card-contrast p-3 rounded-2xl border transition flex items-center justify-between ${
                      player.active ? 'bg-white border-slate-200 shadow-2xs' : 'bg-slate-50 border-slate-200 opacity-60'
                    }`}
                  >
                    <div className="flex items-center space-x-3">
                      <button
                        onClick={() => togglePlayerActive(player.id)}
                        className={`w-9 h-9 rounded-xl flex items-center justify-center transition ${
                          player.active ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-500'
                        }`}
                        title={player.active ? 'Active (Click to Bench)' : 'Benched (Click to Activate)'}
                      >
                        {player.active ? <UserCheck className="w-5 h-5" /> : <UserX className="w-5 h-5" />}
                      </button>
                      <div>
                        <h4 className="font-bold text-slate-900 text-sm">{player.name}</h4>
                        <p className="text-xs text-slate-500">
                          {stats ? `${stats.gamesPlayed} games • ${stats.wins}W-${stats.losses}L` : '0 games'}
                        </p>
                      </div>
                    </div>

                    <button
                      onClick={() => deletePlayer(player.id)}
                      className="p-2 text-slate-400 hover:text-rose-600 rounded-lg transition"
                      title="Delete Player"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* TAB 3: STANDINGS & LEADERBOARD */}
        {activeTab === 'standings' && (
          <div className="space-y-4">
            <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-4">
              <div className="flex justify-between items-center mb-4">
                <h2 className="text-xl font-bold text-slate-900 flex items-center space-x-2">
                  <Trophy className="w-5 h-5 text-amber-500" />
                  <span>Session Standings & Leaderboard</span>
                </h2>
                <span className="text-xs text-slate-500">
                  {activeSession ? `${activeSession.rounds.length} rounds played` : 'No active session'}
                </span>
              </div>

              {playerStats.length === 0 ? (
                <p className="text-center py-8 text-slate-500">No match data recorded yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs font-bold text-slate-500 uppercase">
                        <th className="py-2 px-2">Rank & Player</th>
                        <th className="py-2 px-2 text-center">Played</th>
                        <th className="py-2 px-2 text-center">Record (W-L)</th>
                        <th className="py-2 px-2 text-center">Point Diff</th>
                        <th className="py-2 px-2 text-center">Win %</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-sm">
                      {playerStats
                        .sort((a, b) => {
                          if (b.wins !== a.wins) return b.wins - a.wins;
                          if (b.pointDiff !== a.pointDiff) return b.pointDiff - a.pointDiff;
                          return b.pointsFor - a.pointsFor;
                        })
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
                                row.pointDiff > 0
                                  ? 'text-emerald-600'
                                  : row.pointDiff < 0
                                  ? 'text-rose-600'
                                  : 'text-slate-500'
                              }`}
                            >
                              {row.pointDiff > 0 ? `+${row.pointDiff}` : row.pointDiff}
                            </td>
                            <td className="py-2 px-2 text-center text-slate-700 font-semibold">{row.winRate}%</td>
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
        {activeTab === 'history' && (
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
                        matches: round.matches.filter(match => match.score?.completed),
                      }))
                      .filter(group => group.matches.length > 0);

                    return (
                      <div key={sess.id} className="border border-slate-200 rounded-2xl p-3 bg-slate-50/50">
                        <div className="flex justify-between items-start gap-3">
                          <div className="space-y-1">
                            <div className="flex items-center space-x-2">
                              <span className="text-xs bg-emerald-100 text-emerald-800 font-bold px-2 py-0.5 rounded-full uppercase">
                                {sess.mode}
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
                                        <th className="py-2 px-2 text-center">Point Diff</th>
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
                                              row.pointDiff > 0
                                                ? 'text-emerald-600'
                                                : row.pointDiff < 0
                                                ? 'text-rose-600'
                                                : 'text-slate-500'
                                            }`}
                                          >
                                            {row.pointDiff > 0 ? `+${row.pointDiff}` : row.pointDiff}
                                          </td>
                                          <td className="py-1.5 px-2 text-center text-slate-700 font-semibold">
                                            {row.winRate}%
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
                                    {round.stageName && (
                                      <span className="text-xs bg-teal-100 text-teal-800 px-2 py-0.5 rounded-md font-semibold">
                                        {round.stageName}
                                      </span>
                                    )}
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
        {activeTab === 'settings' && (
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
            </div>
          </div>
        )}
      </main>

      {/* Bottom Navigation Bar */}
      <nav className="bg-white border-t border-slate-200 fixed bottom-0 left-0 right-0 z-30 shadow-lg">
        <div className="max-w-4xl mx-auto flex justify-around py-1.5 px-1">
          <button
            onClick={() => setActiveTab('session')}
            className={`flex flex-col items-center py-1 px-2 rounded-xl transition ${
              activeTab === 'session' ? 'text-emerald-700 font-bold bg-emerald-50' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <Play className="w-4 h-4 mb-0.5" />
            <span className="text-[11px]">Courts</span>
          </button>

          <button
            onClick={() => setActiveTab('players')}
            className={`flex flex-col items-center py-1 px-2 rounded-xl transition ${
              activeTab === 'players' ? 'text-emerald-700 font-bold bg-emerald-50' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <Users className="w-4 h-4 mb-0.5" />
            <span className="text-[11px]">Players</span>
          </button>

          <button
            onClick={() => setActiveTab('standings')}
            className={`flex flex-col items-center py-1 px-2 rounded-xl transition ${
              activeTab === 'standings' ? 'text-emerald-700 font-bold bg-emerald-50' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <Trophy className="w-4 h-4 mb-0.5" />
            <span className="text-[11px]">Standings</span>
          </button>

          <button
            onClick={() => setActiveTab('history')}
            className={`flex flex-col items-center py-1 px-2 rounded-xl transition ${
              activeTab === 'history' ? 'text-emerald-700 font-bold bg-emerald-50' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <HistoryIcon className="w-4 h-4 mb-0.5" />
            <span className="text-[11px]">History</span>
          </button>

          <button
            onClick={() => setActiveTab('settings')}
            className={`flex flex-col items-center py-1 px-2 rounded-xl transition ${
              activeTab === 'settings' ? 'text-emerald-700 font-bold bg-emerald-50' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <SettingsIcon className="w-4 h-4 mb-0.5" />
            <span className="text-[11px]">Settings</span>
          </button>
        </div>
      </nav>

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

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1">Play Format</label>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setSessionModeInput('social')}
                    className={`p-3 rounded-xl border text-left font-semibold text-sm transition ${
                      sessionModeInput === 'social'
                        ? 'border-emerald-600 bg-emerald-50 text-emerald-900'
                        : 'border-slate-200 bg-white text-slate-700'
                    }`}
                  >
                    <div className="font-bold">Social Mixer</div>
                    <div className="text-xs font-normal text-slate-500 mt-0.5">Unique partners & opponents, fair play time</div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSessionModeInput('tournament')}
                    className={`p-3 rounded-xl border text-left font-semibold text-sm transition ${
                      sessionModeInput === 'tournament'
                        ? 'border-emerald-600 bg-emerald-50 text-emerald-900'
                        : 'border-slate-200 bg-white text-slate-700'
                    }`}
                  >
                    <div className="font-bold">Tournament</div>
                    <div className="text-xs font-normal text-slate-500 mt-0.5">Seeding round-robin + playoffs</div>
                  </button>
                </div>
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
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1">Target Score</label>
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

              {sessionModeInput === 'tournament' && (
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1">Seeding Rounds</label>
                  <select
                    value={seedingRoundsInput}
                    onChange={e => setSeedingRoundsInput(Number(e.target.value))}
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-3 text-slate-900 font-medium focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  >
                    {[2, 3, 4, 5].map(n => (
                      <option key={n} value={n}>{n} Seeding Rounds before Brackets</option>
                    ))}
                  </select>
                </div>
              )}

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
              <button onClick={() => setShowBatchModal(false)} className="p-1 rounded-lg text-slate-400 hover:text-slate-600">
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
                  onChange={e => setBatchNames(e.target.value)}
                  placeholder="Alex M.&#10;Taylor S.&#10;Jordan K."
                  rows={6}
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl p-3 text-slate-900 font-medium focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  required
                />
              </div>

              <div className="flex space-x-3">
                <button
                  type="button"
                  onClick={() => setShowBatchModal(false)}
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

    </div>
  );
}
