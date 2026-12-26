import { useState, useEffect, useRef } from 'react';
import type { Player, AppSettings, SessionState } from './types';
import {
  clearLocalAppData,
  loadDeletedSessionIds,
  loadDeletedPlayerNames,
  loadPlayers,
  loadArchivedPlayers,
  loadSessions,
  loadSettings,
  loadSyncEpoch,
  saveDeletedSessionIds,
  saveDeletedPlayerNames,
  savePlayers,
  saveArchivedPlayers,
  saveSessions,
  saveSettings,
  saveSyncEpoch,
} from './utils/storage';
import {
  buildSyncCommitMessage,
  fetchCloudSnapshot,
  isCloudSyncAvailable,
  mergeSnapshots,
  pushCloudSnapshot,
} from './utils/cloudStore';
import type { AppSnapshot } from './utils/cloudStore';
import { isSessionFinished } from './utils/rotations';
import { AppContent } from './components/AppContent';

function snapshotJson(snapshot: AppSnapshot): string {
  return JSON.stringify(snapshot);
}

function findActiveSession(sessions: SessionState[]): SessionState | null {
  return sessions.find(sess => !isSessionFinished(sess)) ?? null;
}

const LEGACY_REMOVED_PLAYER_NAMES = new Set(['alex m.', 'taylor s.']);

function withoutLegacyRemovedPlayers(players: Player[]): Player[] {
  return players.filter(
    player => !LEGACY_REMOVED_PLAYER_NAMES.has(player.name.trim().toLowerCase())
  );
}

function withoutLegacyDeletedPlayerNames(names: string[]): string[] {
  return names.filter(name => !LEGACY_REMOVED_PLAYER_NAMES.has(name.trim().toLowerCase()));
}

export function App() {
  const [initialSnapshot] = useState<AppSnapshot>(() => {
    const sessions = loadSessions();
    const loadedPlayers = withoutLegacyRemovedPlayers(loadPlayers());
    const snapshot: AppSnapshot = {
      syncEpoch: loadSyncEpoch(),
      players: findActiveSession(sessions)
        ? loadedPlayers
        : loadedPlayers.map(player => ({ ...player, active: false })),
      archivedPlayers: loadArchivedPlayers(),
      settings: loadSettings(),
      sessions,
      deletedSessionIds: loadDeletedSessionIds(),
      deletedPlayerNames: withoutLegacyDeletedPlayerNames(loadDeletedPlayerNames()),
    };
    return mergeSnapshots(snapshot, snapshot, true);
  });
  const [players, setPlayers] = useState<Player[]>(() => initialSnapshot.players);
  const [archivedPlayers, setArchivedPlayers] = useState<Player[]>(
    () => initialSnapshot.archivedPlayers
  );
  const [settings, setSettings] = useState<AppSettings>(() => initialSnapshot.settings);
  const [sessions, setSessions] = useState<SessionState[]>(() => initialSnapshot.sessions);
  const [deletedSessionIds, setDeletedSessionIds] = useState<string[]>(
    () => initialSnapshot.deletedSessionIds
  );
  const [deletedPlayerNames, setDeletedPlayerNames] = useState<string[]>(
    () => initialSnapshot.deletedPlayerNames
  );
  const [syncEpoch, setSyncEpoch] = useState<number>(() => initialSnapshot.syncEpoch);
  const [activeSession, setActiveSession] = useState<SessionState | null>(() =>
    findActiveSession(initialSnapshot.sessions)
  );
  const [cloudSyncEnabled, setCloudSyncEnabled] = useState(false);

  const stateRef = useRef<AppSnapshot>({
    syncEpoch,
    players,
    archivedPlayers,
    settings,
    sessions,
    deletedSessionIds,
    deletedPlayerNames,
  });

  useEffect(() => {
    stateRef.current = {
      syncEpoch,
      players,
      archivedPlayers,
      settings,
      sessions,
      deletedSessionIds,
      deletedPlayerNames,
    };
  }, [syncEpoch, players, archivedPlayers, settings, sessions, deletedSessionIds, deletedPlayerNames]);

  const persistSnapshotLocally = (snapshot: AppSnapshot) => {
    savePlayers(snapshot.players);
    saveArchivedPlayers(snapshot.archivedPlayers);
    saveSettings(snapshot.settings);
    saveSessions(snapshot.sessions);
    saveDeletedSessionIds(snapshot.deletedSessionIds);
    saveDeletedPlayerNames(snapshot.deletedPlayerNames);
    saveSyncEpoch(snapshot.syncEpoch);
  };

  const hadLocalPlayersRef = useRef(
    typeof localStorage !== 'undefined' && localStorage.getItem('pb_players_v1') !== null
  );
  const initialCloudSyncResolvedRef = useRef(false);
  const cloudSyncEnabledRef = useRef(false);
  const lastSyncedJsonRef = useRef<string | null>(null);
  const lastSyncedSnapshotRef = useRef<AppSnapshot | null>(null);

  // Pull remote history on load and keep it fresh across devices/tabs.
  useEffect(() => {
    if (!isCloudSyncAvailable()) return;
    let cancelled = false;

    const applySnapshot = (merged: AppSnapshot) => {
      const current = stateRef.current;
      if (merged.syncEpoch !== current.syncEpoch) {
        setSyncEpoch(merged.syncEpoch);
      }
      if (JSON.stringify(merged.players) !== JSON.stringify(current.players)) {
        setPlayers(merged.players);
      }
      if (JSON.stringify(merged.archivedPlayers) !== JSON.stringify(current.archivedPlayers)) {
        setArchivedPlayers(merged.archivedPlayers);
      }
      if (JSON.stringify(merged.settings) !== JSON.stringify(current.settings)) {
        setSettings(merged.settings);
      }
      if (JSON.stringify(merged.sessions) !== JSON.stringify(current.sessions)) {
        setSessions(merged.sessions);
      }
      if (JSON.stringify(merged.deletedSessionIds) !== JSON.stringify(current.deletedSessionIds)) {
        setDeletedSessionIds(merged.deletedSessionIds);
      }
      if (JSON.stringify(merged.deletedPlayerNames) !== JSON.stringify(current.deletedPlayerNames)) {
        setDeletedPlayerNames(merged.deletedPlayerNames);
      }
      setActiveSession(prev => {
        if (prev) {
          const match = merged.sessions.find(sess => sess.id === prev.id);
          if (match) return match;
        }
        return findActiveSession(merged.sessions);
      });
    };

    const syncFromRemote = async () => {
      if (cancelled) return;
      const result = await fetchCloudSnapshot();
      if (cancelled || !result.available) return;
      const isInitialSync = !initialCloudSyncResolvedRef.current;
      initialCloudSyncResolvedRef.current = true;

      if (!cloudSyncEnabledRef.current) {
        cloudSyncEnabledRef.current = true;
        setCloudSyncEnabled(true);
      }

      const local = stateRef.current;
      const remote = result.snapshot;

      if (!remote) {
        const localJson = snapshotJson(local);
        if (lastSyncedJsonRef.current !== localJson) {
          lastSyncedJsonRef.current = localJson;
          lastSyncedSnapshotRef.current = local;
          await pushCloudSnapshot(local, buildSyncCommitMessage(local, null));
        }
        return;
      }

      // A newer cloud sync epoch is a global reset: discard stale local data
      // and adopt the cloud snapshot as the sole source of truth.
      if (remote.syncEpoch > local.syncEpoch) {
        clearLocalAppData();
        persistSnapshotLocally(remote);
        lastSyncedJsonRef.current = snapshotJson(remote);
        lastSyncedSnapshotRef.current = remote;
        applySnapshot(remote);
        return;
      }

      let merged = mergeSnapshots(local, remote, hadLocalPlayersRef.current);
      if (isInitialSync) {
        const localHasActiveSession = !!findActiveSession(local.sessions);
        const mergedHasActiveSession = !!findActiveSession(merged.sessions);
        if (!mergedHasActiveSession) {
          merged = {
            ...merged,
            players: merged.players.map(player => ({ ...player, active: false })),
          };
        } else if (!localHasActiveSession) {
          const remotePlayersByName = new Map(
            remote.players.map(player => [player.name.trim().toLowerCase(), player])
          );
          merged = {
            ...merged,
            players: merged.players.map(player => {
              const remotePlayer = remotePlayersByName.get(player.name.trim().toLowerCase());
              return { ...player, active: remotePlayer?.active ?? false };
            }),
          };
        }
      }
      const localJson = snapshotJson(local);
      const remoteJson = snapshotJson(remote);
      const mergedJson = snapshotJson(merged);

      if (mergedJson === remoteJson) {
        lastSyncedJsonRef.current = remoteJson;
        lastSyncedSnapshotRef.current = remote;
        if (mergedJson !== localJson) {
          applySnapshot(merged);
        }
        return;
      }

      // Local has data that is missing from or ahead of the remote store.
      lastSyncedJsonRef.current = mergedJson;
      lastSyncedSnapshotRef.current = merged;
      if (mergedJson !== localJson) {
        applySnapshot(merged);
      }
      await pushCloudSnapshot(merged, buildSyncCommitMessage(merged, remote));
    };

    void syncFromRemote();
    const interval = window.setInterval(() => {
      void syncFromRemote();
    }, 5000);
    const handleFocus = () => {
      void syncFromRemote();
    };
    const handleOnline = () => {
      void syncFromRemote();
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void syncFromRemote();
      }
    };

    window.addEventListener('focus', handleFocus);
    window.addEventListener('online', handleOnline);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  // Save to localStorage whenever players change
  useEffect(() => {
    savePlayers(players);
  }, [players]);

  useEffect(() => {
    saveArchivedPlayers(archivedPlayers);
  }, [archivedPlayers]);

  // Save settings
  useEffect(() => {
    saveSettings(settings);
  }, [settings]);

  // Save sessions
  useEffect(() => {
    saveSessions(sessions);
  }, [sessions]);

  useEffect(() => {
    saveDeletedSessionIds(deletedSessionIds);
  }, [deletedSessionIds]);

  useEffect(() => {
    saveDeletedPlayerNames(deletedPlayerNames);
  }, [deletedPlayerNames]);

  useEffect(() => {
    saveSyncEpoch(syncEpoch);
  }, [syncEpoch]);

  // Debounced push to GitHub-backed store when local state changes
  useEffect(() => {
    if (!cloudSyncEnabled) return;
    const snapshot: AppSnapshot = {
      syncEpoch,
      players,
      archivedPlayers,
      settings,
      sessions,
      deletedSessionIds,
      deletedPlayerNames,
    };
    const json = snapshotJson(snapshot);
    if (json === lastSyncedJsonRef.current) return;
    const timer = setTimeout(() => {
      const commitMessage = buildSyncCommitMessage(snapshot, lastSyncedSnapshotRef.current);
      lastSyncedJsonRef.current = json;
      lastSyncedSnapshotRef.current = snapshot;
      void pushCloudSnapshot(snapshot, commitMessage);
    }, 800);
    return () => clearTimeout(timer);
  }, [syncEpoch, players, archivedPlayers, settings, sessions, deletedSessionIds, deletedPlayerNames, cloudSyncEnabled]);

  const handleForceReloadAllDevices = async (): Promise<boolean> => {
    const current = stateRef.current;
    const nextSnapshot: AppSnapshot = {
      ...current,
      syncEpoch: current.syncEpoch + 1,
    };
    const pushed = await pushCloudSnapshot(
      nextSnapshot,
      `Kick everyone out: syncEpoch ${nextSnapshot.syncEpoch} (${new Date().toISOString()})`
    );
    if (!pushed) return false;
    lastSyncedJsonRef.current = snapshotJson(nextSnapshot);
    lastSyncedSnapshotRef.current = nextSnapshot;
    stateRef.current = nextSnapshot;
    clearLocalAppData();
    persistSnapshotLocally(nextSnapshot);
    setSyncEpoch(nextSnapshot.syncEpoch);
    return true;
  };

  return (
    <AppContent
      players={players}
      setPlayers={setPlayers}
      archivedPlayers={archivedPlayers}
      setArchivedPlayers={setArchivedPlayers}
      settings={settings}
      setSettings={setSettings}
      sessions={sessions}
      setSessions={setSessions}
      setDeletedSessionIds={setDeletedSessionIds}
      setDeletedPlayerNames={setDeletedPlayerNames}
      activeSession={activeSession}
      setActiveSession={setActiveSession}
      cloudSyncReady={cloudSyncEnabled}
      forceReloadAllDevices={handleForceReloadAllDevices}
    />
  );
}

export default App;
