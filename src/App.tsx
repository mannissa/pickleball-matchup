import { useState, useEffect } from 'react';
import type { Player, AppSettings, SessionState } from './types';
import { loadPlayers, savePlayers, loadSettings, saveSettings, loadSessions, saveSessions } from './utils/storage';
import { AppContent } from './components/AppContent';

export function App() {
  const [players, setPlayers] = useState<Player[]>(() => loadPlayers());
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [sessions, setSessions] = useState<SessionState[]>(() => loadSessions());
  const [activeSession, setActiveSession] = useState<SessionState | null>(() => {
    const list = loadSessions();
    return list.length > 0 ? list[0] : null;
  });

  // Save to localStorage whenever players change
  useEffect(() => {
    savePlayers(players);
  }, [players]);

  // Save settings
  useEffect(() => {
    saveSettings(settings);
  }, [settings]);

  // Save sessions
  useEffect(() => {
    saveSessions(sessions);
  }, [sessions]);

  return (
    <AppContent
      players={players}
      setPlayers={setPlayers}
      settings={settings}
      setSettings={setSettings}
      sessions={sessions}
      setSessions={setSessions}
      activeSession={activeSession}
      setActiveSession={setActiveSession}
    />
  );
}

export default App;
