import { useState, useEffect, useRef } from 'react';
import type { Player, AppSettings, SessionState } from './types';
import { loadPlayers, savePlayers, loadSettings, saveSettings, loadSessions, saveSessions } from './utils/storage';
import { fetchCloudSnapshot, mergeSnapshots, pushCloudSnapshot } from './utils/cloudStore';
import type { AppSnapshot } from './utils/cloudStore';
import { AppContent } from './components/AppContent';

export function App() {
  const [players, setPlayers] = useState<Player[]>(() => loadPlayers());
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [sessions, setSessions] = useState<SessionState[]>(() => loadSessions());
  const [activeSession, setActiveSession] = useState<SessionState | null>(() => {
    const list = loadSessions();
    return list.length > 0 ? list[0] : null;
  });
  const [cloudSyncEnabled, setCloudSyncEnabled] = useState(false);

  const initialSnapshotRef = useRef<AppSnapshot>({ players, settings, sessions });
  const hadLocalPlayersRef = useRef(
    typeof localStorage !== 'undefined' && localStorage.getItem('pb_players_v1') !== null
  );

  // Pull remote history once on load, merge with local data, then enable syncing
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const result = await fetchCloudSnapshot();
      if (cancelled || !result.available) return;

      if (result.snapshot) {
        const merged = mergeSnapshots(
          initialSnapshotRef.current,
          result.snapshot,
          hadLocalPlayersRef.current
        );
        setPlayers(merged.players);
        setSettings(merged.settings);
        setSessions(merged.sessions);
        setActiveSession(prev => {
          if (prev) {
            const match = merged.sessions.find(sess => sess.id === prev.id);
            if (match) return match;
          }
          return merged.sessions.length > 0 ? merged.sessions[0] : null;
        });
      }
      setCloudSyncEnabled(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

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

  // Debounced push to GitHub-backed store when available
  useEffect(() => {
    if (!cloudSyncEnabled) return;
    const snapshot: AppSnapshot = { players, settings, sessions };
    const timer = setTimeout(() => {
      void pushCloudSnapshot(snapshot);
    }, 800);
    return () => clearTimeout(timer);
  }, [players, settings, sessions, cloudSyncEnabled]);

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
