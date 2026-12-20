import { useState } from 'react';
import { Play, Trophy, Users, History as HistoryIcon, Settings as SettingsIcon, Sun, Volume2, VolumeX, Plus, Trash2, Check, UserCheck, UserX, RefreshCw, X, Edit2 } from 'lucide-react';
import type { Player, PlayMode, Round, SessionState, AppSettings } from '../types';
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

  // New session modal state
  const [showNewSessionModal, setShowNewSessionModal] = useState(false);
  const [sessionNameInput, setSessionNameInput] = useState('Pickleball Session ' + new Date().toLocaleDateString());
  const [sessionModeInput, setSessionModeInput] = useState<PlayMode>('social');
  const [numCourtsInput, setNumCourtsInput] = useState<number>(settings.defaultCourts);
  const [targetScoreInput, setTargetScoreInput] = useState<number>(settings.defaultTargetScore);
  const [seedingRoundsInput, setSeedingRoundsInput] = useState<number>(3);

  // Score editing modal state
  const [editingMatch, setEditingMatch] = useState<{ roundId: string; matchId: string; courtNum: number; t1Name: string; t2Name: string; t1Score: number; t2Score: number } | null>(null);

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

    // Generate Round 1 automatically
    const active = players.filter(p => p.active);
    if (active.length >= 4) {
      if (sessionModeInput === 'social') {
        const r1 = generateSocialRound(players, numCourtsInput, [], 1);
        newSession.rounds.push(r1);
      } else {
        const r1 = generateTournamentSeedingRound(players, numCourtsInput, [], 1);
        r1.stageName = 'Seeding Round 1 of ' + seedingRoundsInput;
        newSession.rounds.push(r1);
      }
    }

    setSessions(prev => [newSession, ...prev]);
    setActiveSession(newSession);
    setShowNewSessionModal(false);
    setActiveTab('session');
    playSound('whistle', settings.soundEnabled);
  };

  // Generate Next Round for active session
  const handleGenerateNextRound = () => {
    if (!activeSession) return;
    const nextRNum = activeSession.rounds.length + 1;
    const activePlayers = players;

    let newRound: Round;

    if (activeSession.mode === 'social') {
      newRound = generateSocialRound(activePlayers, activeSession.numCourts, activeSession.rounds, nextRNum);
    } else {
      // Tournament mode
      if (activeSession.tournamentPhase === 'seeding') {
        const targetSeeding = activeSession.tournamentSettings.seedingRoundsTarget;
        if (nextRNum < targetSeeding) {
          newRound = generateTournamentSeedingRound(activePlayers, activeSession.numCourts, activeSession.rounds, nextRNum);
          newRound.stageName = `Seeding Round ${nextRNum} of ${targetSeeding}`;
        } else {
          // Final seeding round reached! Transition to bracket phase
          const standings = computeTournamentStandings(activePlayers, activeSession.rounds);
          const bracketRounds = generateBracketRounds(standings, activeSession.numCourts, nextRNum, activeSession.tournamentSettings);
          
          if (bracketRounds.length > 0) {
            const updatedRounds = [...activeSession.rounds, ...bracketRounds];
            const updatedSession: SessionState = {
              ...activeSession,
              tournamentPhase: 'bracket',
              rounds: updatedRounds,
            };
            setActiveSession(updatedSession);
            setSessions(prev => prev.map(s => s.id === updatedSession.id ? updatedSession : s));
            playSound('whistle', settings.soundEnabled);
            return;
          } else {
            newRound = generateTournamentSeedingRound(activePlayers, activeSession.numCourts, activeSession.rounds, nextRNum);
            newRound.stageName = `Seeding Round ${nextRNum}`;
          }
        }
      } else if (activeSession.tournamentPhase === 'bracket') {
        // If bracket round is completed, finish tournament
        const updatedSession: SessionState = {
          ...activeSession,
          tournamentPhase: 'completed',
        };
        setActiveSession(updatedSession);
        setSessions(prev => prev.map(s => s.id === updatedSession.id ? updatedSession : s));
        playSound('success', settings.soundEnabled);
        return;
      } else {
        newRound = generateSocialRound(activePlayers, activeSession.numCourts, activeSession.rounds, nextRNum);
      }
    }

    const updatedRounds = [...activeSession.rounds, newRound];
    const updatedSession: SessionState = {
      ...activeSession,
      rounds: updatedRounds,
    };
    setActiveSession(updatedSession);
    setSessions(prev => prev.map(s => s.id === updatedSession.id ? updatedSession : s));
    playSound('whistle', settings.soundEnabled);
  };

  // Quick score update (+1 point or save score)
  const handleQuickScoreUpdate = (roundId: string, matchId: string, teamNum: 1 | 2, delta: number) => {
    if (!activeSession) return;
    const updatedRounds = activeSession.rounds.map(r => {
      if (r.id !== roundId) return r;
      const matches = r.matches.map(m => {
        if (m.id !== matchId) return m;
        const currentScore = m.score || { team1Score: 0, team2Score: 0, completed: false };
        const t1 = teamNum === 1 ? Math.max(0, currentScore.team1Score + delta) : currentScore.team1Score;
        const t2 = teamNum === 2 ? Math.max(0, currentScore.team2Score + delta) : currentScore.team2Score;
        const target = activeSession.tournamentSettings.targetScore || 11;
        const completed = t1 >= target || t2 >= target;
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
    playSound('beep', settings.soundEnabled);
  };

  // Save manual score modal edit
  const handleSaveModalScore = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingMatch || !activeSession) return;
    const { roundId, matchId, t1Score, t2Score } = editingMatch;
    const target = activeSession.tournamentSettings.targetScore || 11;
    const completed = t1Score >= target || t2Score >= target || (t1Score > 0 || t2Score > 0);

    const updatedRounds = activeSession.rounds.map(r => {
      if (r.id !== roundId) return r;
      const matches = r.matches.map(m => {
        if (m.id !== matchId) return m;
        return {
          ...m,
          score: { team1Score: t1Score, team2Score: t2Score, completed },
        };
      });
      return { ...r, matches };
    });

    const updatedSession = { ...activeSession, rounds: updatedRounds };
    setActiveSession(updatedSession);
    setSessions(prev => prev.map(s => s.id === updatedSession.id ? updatedSession : s));
    setEditingMatch(null);
    playSound('success', settings.soundEnabled);
  };

  const getPlayerName = (id: string) => {
    const found = players.find(p => p.id === id);
    return found ? found.name : 'Unknown';
  };

  const activePlayersList = players.filter(p => p.active);
  const playerStats = computePlayerStats(players, activeSession?.rounds || []);

  return (
    <div className={`min-h-screen flex flex-col ${settings.sunlightMode ? 'sunlight-mode' : 'bg-slate-100 text-slate-900'}`}>
      {/* Top Header */}
      <header className="bg-emerald-800 text-white shadow-md sticky top-0 z-30">
        <div className="max-w-4xl mx-auto px-4 py-3 flex items-center justify-between">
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
      <main className="flex-1 max-w-4xl w-full mx-auto px-4 py-5 pb-24">
        {/* TAB 1: ACTIVE SESSION & COURTS */}
        {activeTab === 'session' && (
          <div className="space-y-6">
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
                  onClick={() => setShowNewSessionModal(true)}
                  className="px-6 py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-xl shadow transition flex items-center space-x-2 mx-auto"
                >
                  <Play className="w-5 h-5 fill-current" />
                  <span>Start New Session</span>
                </button>
              </div>
            ) : (
              <div className="space-y-6">
                {/* Session Header Card */}
                <div className="bg-gradient-to-r from-emerald-900 to-teal-900 text-white rounded-2xl p-5 shadow-md flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                  <div>
                    <div className="flex items-center space-x-2">
                      <span className="px-2.5 py-0.5 rounded-full text-xs font-bold uppercase tracking-wide bg-lime-400 text-emerald-950">
                        {activeSession.mode} {activeSession.tournamentPhase ? `(${activeSession.tournamentPhase})` : ''}
                      </span>
                      <span className="text-emerald-300 text-sm">Courts: {activeSession.numCourts}</span>
                    </div>
                    <h2 className="text-2xl font-black mt-1 text-white">{activeSession.name}</h2>
                    <p className="text-emerald-200 text-xs mt-0.5">
                      Round {activeSession.rounds.length} • {activePlayersList.length} Active Players
                    </p>
                  </div>

                  <div className="flex items-center space-x-3 w-full md:w-auto">
                    <button
                      onClick={handleGenerateNextRound}
                      className="flex-1 md:flex-none px-5 py-3 bg-lime-400 hover:bg-lime-300 text-emerald-950 font-bold rounded-xl shadow-md transition flex items-center justify-center space-x-2 text-sm"
                    >
                      <RefreshCw className="w-4 h-4" />
                      <span>Generate Next Round</span>
                    </button>
                    <button
                      onClick={() => setActiveSession(null)}
                      className="px-3 py-3 bg-emerald-800/80 hover:bg-emerald-700 text-emerald-200 rounded-xl text-xs font-semibold"
                      title="End Session"
                    >
                      End
                    </button>
                  </div>
                </div>

                {/* Latest Round Matches */}
                {activeSession.rounds.length > 0 && (() => {
                  const latestRound = activeSession.rounds[activeSession.rounds.length - 1];
                  return (
                    <div className="space-y-4">
                      <div className="flex items-center justify-between">
                        <div>
                          <h3 className="text-lg font-bold text-slate-800 flex items-center space-x-2">
                            <span>Round {latestRound.roundNumber} Matches</span>
                            {latestRound.stageName && (
                              <span className="text-xs bg-teal-100 text-teal-800 px-2 py-0.5 rounded-md font-semibold">
                                {latestRound.stageName}
                              </span>
                            )}
                          </h3>
                        </div>
                        <span className="text-xs text-slate-500">
                          {new Date(latestRound.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </div>

                      {/* Matches Grid */}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {latestRound.matches.map(match => {
                          const t1s = match.score?.team1Score || 0;
                          const t2s = match.score?.team2Score || 0;
                          const isComplete = match.score?.completed;

                          return (
                            <div
                              key={match.id}
                              className={`card-contrast bg-white rounded-2xl p-4 shadow-sm border ${
                                isComplete ? 'border-emerald-300 bg-emerald-50/30' : 'border-slate-200'
                              }`}
                            >
                              <div className="flex justify-between items-center mb-3 pb-2 border-b border-slate-100">
                                <span className="font-bold text-xs uppercase tracking-wider text-emerald-800 bg-emerald-100 px-2.5 py-1 rounded-lg">
                                  Court {match.courtNumber}
                                </span>
                                <div className="flex items-center space-x-2">
                                  {isComplete && (
                                    <span className="text-xs bg-emerald-600 text-white font-bold px-2 py-0.5 rounded flex items-center space-x-1">
                                      <Check className="w-3 h-3" />
                                      <span>Final</span>
                                    </span>
                                  )}
                                  <button
                                    onClick={() => setEditingMatch({
                                      roundId: latestRound.id,
                                      matchId: match.id,
                                      courtNum: match.courtNumber,
                                      t1Name: `${getPlayerName(match.team1[0])} & ${getPlayerName(match.team1[1])}`,
                                      t2Name: `${getPlayerName(match.team2[0])} & ${getPlayerName(match.team2[1])}`,
                                      t1Score: t1s,
                                      t2Score: t2s,
                                    })}
                                    className="p-1.5 text-slate-500 hover:text-emerald-700 hover:bg-slate-100 rounded-lg"
                                    title="Edit Score Manually"
                                  >
                                    <Edit2 className="w-4 h-4" />
                                  </button>
                                </div>
                              </div>

                              {/* Team 1 vs Team 2 Scoreboard */}
                              <div className="space-y-3">
                                {/* Team 1 */}
                                <div className="flex items-center justify-between bg-white p-2.5 rounded-xl border border-slate-100 shadow-2xs">
                                  <div className="flex-1 pr-2">
                                    <div className="text-sm font-bold text-slate-900 truncate">
                                      {getPlayerName(match.team1[0])} & {getPlayerName(match.team1[1])}
                                    </div>
                                    <span className="text-[10px] text-slate-400 font-semibold uppercase">Team 1</span>
                                  </div>
                                  <div className="flex items-center space-x-2">
                                    <button
                                      onClick={() => handleQuickScoreUpdate(latestRound.id, match.id, 1, -1)}
                                      className="w-9 h-9 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold rounded-lg flex items-center justify-center text-lg active:scale-95"
                                    >
                                      -
                                    </button>
                                    <span className="w-10 text-center text-xl font-black text-slate-900">
                                      {t1s}
                                    </span>
                                    <button
                                      onClick={() => handleQuickScoreUpdate(latestRound.id, match.id, 1, 1)}
                                      className="w-10 h-10 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg flex items-center justify-center text-lg shadow active:scale-95"
                                    >
                                      +
                                    </button>
                                  </div>
                                </div>

                                {/* Team 2 */}
                                <div className="flex items-center justify-between bg-white p-2.5 rounded-xl border border-slate-100 shadow-2xs">
                                  <div className="flex-1 pr-2">
                                    <div className="text-sm font-bold text-slate-900 truncate">
                                      {getPlayerName(match.team2[0])} & {getPlayerName(match.team2[1])}
                                    </div>
                                    <span className="text-[10px] text-slate-400 font-semibold uppercase">Team 2</span>
                                  </div>
                                  <div className="flex items-center space-x-2">
                                    <button
                                      onClick={() => handleQuickScoreUpdate(latestRound.id, match.id, 2, -1)}
                                      className="w-9 h-9 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold rounded-lg flex items-center justify-center text-lg active:scale-95"
                                    >
                                      -
                                    </button>
                                    <span className="w-10 text-center text-xl font-black text-slate-900">
                                      {t2s}
                                    </span>
                                    <button
                                      onClick={() => handleQuickScoreUpdate(latestRound.id, match.id, 2, 1)}
                                      className="w-10 h-10 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg flex items-center justify-center text-lg shadow active:scale-95"
                                    >
                                      +
                                    </button>
                                  </div>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {/* Sitting Out Players Box */}
                      {latestRound.sittingOut.length > 0 && (
                        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4">
                          <h4 className="text-xs font-bold uppercase tracking-wider text-amber-800 mb-2 flex items-center space-x-1">
                            <span>☕ Resting This Round ({latestRound.sittingOut.length})</span>
                          </h4>
                          <div className="flex flex-wrap gap-2">
                            {latestRound.sittingOut.map(pid => (
                              <span
                                key={pid}
                                className="px-3 py-1 bg-white border border-amber-300 text-amber-900 rounded-full text-xs font-semibold shadow-2xs"
                              >
                                {getPlayerName(pid)}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
            )}
          </div>
        )}

        {/* TAB 2: PLAYERS MANAGEMENT */}
        {activeTab === 'players' && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-white p-5 rounded-2xl shadow-sm border border-slate-200">
              <div>
                <h2 className="text-xl font-bold text-slate-900">Player Roster ({players.length})</h2>
                <p className="text-slate-500 text-xs">
                  {activePlayersList.length} available for upcoming round rotation
                </p>
              </div>

              <div className="flex items-center space-x-2 w-full sm:w-auto">
                <button
                  onClick={() => setShowBatchModal(true)}
                  className="flex-1 sm:flex-none px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold rounded-xl text-sm transition"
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
                    className={`card-contrast p-4 rounded-2xl border transition flex items-center justify-between ${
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
          <div className="space-y-6">
            <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5">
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
                        <th className="py-3 px-3">Rank & Player</th>
                        <th className="py-3 px-3 text-center">Played</th>
                        <th className="py-3 px-3 text-center">Record</th>
                        <th className="py-3 px-3 text-center">Win %</th>
                        <th className="py-3 px-3 text-center">Pt Diff</th>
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
                            <td className="py-3 px-3 font-semibold text-slate-900 flex items-center space-x-2">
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
                            <td className="py-3 px-3 text-center text-slate-600">{row.gamesPlayed}</td>
                            <td className="py-3 px-3 text-center font-bold text-emerald-700">
                              {row.wins}W - {row.losses}L
                            </td>
                            <td className="py-3 px-3 text-center text-slate-700 font-semibold">{row.winRate}%</td>
                            <td
                              className={`py-3 px-3 text-center font-bold ${
                                row.pointDiff > 0
                                  ? 'text-emerald-600'
                                  : row.pointDiff < 0
                                  ? 'text-rose-600'
                                  : 'text-slate-500'
                              }`}
                            >
                              {row.pointDiff > 0 ? `+${row.pointDiff}` : row.pointDiff}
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
        {activeTab === 'history' && (
          <div className="space-y-6">
            <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5">
              <h2 className="text-xl font-bold text-slate-900 mb-4 flex items-center space-x-2">
                <HistoryIcon className="w-5 h-5 text-emerald-600" />
                <span>Session & Round History</span>
              </h2>

              {sessions.length === 0 ? (
                <p className="text-center py-8 text-slate-500">No past sessions recorded in localStorage.</p>
              ) : (
                <div className="space-y-4">
                  {sessions.map(sess => (
                    <div key={sess.id} className="border border-slate-200 rounded-2xl p-4 bg-slate-50/50">
                      <div className="flex justify-between items-start mb-2">
                        <div>
                          <span className="text-xs bg-emerald-100 text-emerald-800 font-bold px-2.5 py-0.5 rounded-full uppercase">
                            {sess.mode}
                          </span>
                          <h4 className="font-bold text-slate-900 text-base mt-1">{sess.name}</h4>
                          <span className="text-xs text-slate-500">
                            {new Date(sess.createdAt).toLocaleDateString()} • {sess.rounds.length} Rounds • {sess.numCourts} Courts
                          </span>
                        </div>
                        <button
                          onClick={() => {
                            setActiveSession(sess);
                            setActiveTab('session');
                          }}
                          className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-semibold shadow"
                        >
                          View Session
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 5: SETTINGS */}
        {activeTab === 'settings' && (
          <div className="space-y-6">
            <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-6 space-y-5">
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
        <div className="max-w-4xl mx-auto flex justify-around py-2 px-1">
          <button
            onClick={() => setActiveTab('session')}
            className={`flex flex-col items-center py-1 px-3 rounded-xl transition ${
              activeTab === 'session' ? 'text-emerald-700 font-bold bg-emerald-50' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <Play className="w-5 h-5 mb-1" />
            <span className="text-[11px]">Courts</span>
          </button>

          <button
            onClick={() => setActiveTab('players')}
            className={`flex flex-col items-center py-1 px-3 rounded-xl transition ${
              activeTab === 'players' ? 'text-emerald-700 font-bold bg-emerald-50' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <Users className="w-5 h-5 mb-1" />
            <span className="text-[11px]">Players</span>
          </button>

          <button
            onClick={() => setActiveTab('standings')}
            className={`flex flex-col items-center py-1 px-3 rounded-xl transition ${
              activeTab === 'standings' ? 'text-emerald-700 font-bold bg-emerald-50' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <Trophy className="w-5 h-5 mb-1" />
            <span className="text-[11px]">Standings</span>
          </button>

          <button
            onClick={() => setActiveTab('history')}
            className={`flex flex-col items-center py-1 px-3 rounded-xl transition ${
              activeTab === 'history' ? 'text-emerald-700 font-bold bg-emerald-50' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <HistoryIcon className="w-5 h-5 mb-1" />
            <span className="text-[11px]">History</span>
          </button>

          <button
            onClick={() => setActiveTab('settings')}
            className={`flex flex-col items-center py-1 px-3 rounded-xl transition ${
              activeTab === 'settings' ? 'text-emerald-700 font-bold bg-emerald-50' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <SettingsIcon className="w-5 h-5 mb-1" />
            <span className="text-[11px]">Settings</span>
          </button>
        </div>
      </nav>

      {/* MODAL: START NEW SESSION */}
      {showNewSessionModal && (
        <div className="fixed inset-0 bg-slate-950/60 z-50 flex items-center justify-center p-4 backdrop-blur-xs">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-xl space-y-5 animate-in fade-in zoom-in-95">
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

      {/* MODAL: BATCH ADD PLAYERS */}
      {showBatchModal && (
        <div className="fixed inset-0 bg-slate-950/60 z-50 flex items-center justify-center p-4 backdrop-blur-xs">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-xl space-y-4 animate-in fade-in zoom-in-95">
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

      {/* MODAL: MANUAL EDIT SCORE */}
      {editingMatch && (
        <div className="fixed inset-0 bg-slate-950/60 z-50 flex items-center justify-center p-4 backdrop-blur-xs">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-xl space-y-5 animate-in fade-in zoom-in-95">
            <div className="flex justify-between items-center">
              <h3 className="text-xl font-bold text-slate-900">Edit Court {editingMatch.courtNum} Score</h3>
              <button onClick={() => setEditingMatch(null)} className="p-1 rounded-lg text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveModalScore} className="space-y-4">
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-emerald-800 mb-1">
                  Team 1: {editingMatch.t1Name}
                </label>
                <input
                  type="number"
                  min="0"
                  max="99"
                  value={editingMatch.t1Score}
                  onChange={e => setEditingMatch({ ...editingMatch, t1Score: Number(e.target.value) })}
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-4 py-3 text-slate-900 text-xl font-bold focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-emerald-800 mb-1">
                  Team 2: {editingMatch.t2Name}
                </label>
                <input
                  type="number"
                  min="0"
                  max="99"
                  value={editingMatch.t2Score}
                  onChange={e => setEditingMatch({ ...editingMatch, t2Score: Number(e.target.value) })}
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-4 py-3 text-slate-900 text-xl font-bold focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  required
                />
              </div>

              <div className="flex space-x-3 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingMatch(null)}
                  className="flex-1 px-4 py-3 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold rounded-xl transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="flex-1 px-4 py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-xl shadow transition"
                >
                  Save Score
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
