import type { Player, AppSettings, SessionState } from '../types';

const STORAGE_KEYS = {
  PLAYERS: 'pb_players_v1',
  ARCHIVED_PLAYERS: 'pb_archived_players_v1',
  SETTINGS: 'pb_settings_v1',
  SESSIONS: 'pb_sessions_v1',
  DELETED_SESSIONS: 'pb_deleted_sessions_v1',
  DELETED_PLAYER_NAMES: 'pb_deleted_player_names_v1',
  RESTORE_JASON_TOMBSTONE: 'pb_migration_restore_jason_tombstone_v1',
  ACTIVE_SESSION: 'pb_active_session_v1',
  SYNC_EPOCH: 'pb_sync_epoch_v1',
};

export const DEFAULT_PLAYERS: Player[] = [
  { id: 'p1', name: 'Mannissa', active: true, createdAt: Date.now() - 10000 },
  { id: 'p2', name: 'Jason', active: true, createdAt: Date.now() - 9000 },
  { id: 'p3', name: 'Yorick', active: true, createdAt: Date.now() - 8000 },
  { id: 'p4', name: 'Sankeerth', active: true, createdAt: Date.now() - 7000 },
  { id: 'p5', name: 'Randy', active: true, createdAt: Date.now() - 6000 },
];

export const DEFAULT_SETTINGS: AppSettings = {
  sunlightMode: false,
  soundEnabled: true,
  defaultCourts: 3,
  debugMode: false,
};

export function loadPlayers(): Player[] {
  try {
    const data = localStorage.getItem(STORAGE_KEYS.PLAYERS);
    if (!data) return DEFAULT_PLAYERS;
    const parsed = JSON.parse(data);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : DEFAULT_PLAYERS;
  } catch {
    return DEFAULT_PLAYERS;
  }
}

export function savePlayers(players: Player[]): void {
  try {
    localStorage.setItem(STORAGE_KEYS.PLAYERS, JSON.stringify(players));
  } catch (e) {
    console.error('Failed to save players to localStorage', e);
  }
}

export function loadArchivedPlayers(): Player[] {
  try {
    const data = localStorage.getItem(STORAGE_KEYS.ARCHIVED_PLAYERS);
    if (!data) return [];
    const parsed: unknown = JSON.parse(data);
    return Array.isArray(parsed) ? parsed as Player[] : [];
  } catch {
    return [];
  }
}

export function saveArchivedPlayers(players: Player[]): void {
  try {
    localStorage.setItem(STORAGE_KEYS.ARCHIVED_PLAYERS, JSON.stringify(players));
  } catch (e) {
    console.error('Failed to save archived players to localStorage', e);
  }
}

export function loadSettings(): AppSettings {
  try {
    const data = localStorage.getItem(STORAGE_KEYS.SETTINGS);
    if (!data) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(data);
    if (parsed && typeof parsed === 'object') delete parsed.rankingMethod;
    return { ...DEFAULT_SETTINGS, ...parsed };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(settings));
  } catch (e) {
    console.error('Failed to save settings', e);
  }
}

export function loadSessions(): SessionState[] {
  try {
    const data = localStorage.getItem(STORAGE_KEYS.SESSIONS);
    if (!data) return [];
    const sessions: SessionState[] = JSON.parse(data);
    // Normalize legacy/current 0-0 scores to incomplete (0-0 is treated as upcoming)
    return sessions.map(sess => ({
      ...sess,
      rounds: sess.rounds.map(round => ({
        ...round,
        matches: round.matches.map(match => {
          if (match.score?.team1Score === 0 && match.score?.team2Score === 0) {
            return { ...match, score: { completed: false } };
          }
          return match;
        }),
      })),
    }));
  } catch {
    return [];
  }
}

export function saveSessions(sessions: SessionState[]): void {
  try {
    localStorage.setItem(STORAGE_KEYS.SESSIONS, JSON.stringify(sessions));
  } catch (e) {
    console.error('Failed to save sessions', e);
  }
}

export function loadDeletedSessionIds(): string[] {
  try {
    const data = localStorage.getItem(STORAGE_KEYS.DELETED_SESSIONS);
    if (!data) return [];
    const parsed: unknown = JSON.parse(data);
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

export function saveDeletedSessionIds(ids: string[]): void {
  try {
    localStorage.setItem(STORAGE_KEYS.DELETED_SESSIONS, JSON.stringify(ids));
  } catch (e) {
    console.error('Failed to save deleted session IDs', e);
  }
}

export function loadDeletedPlayerNames(): string[] {
  try {
    const data = localStorage.getItem(STORAGE_KEYS.DELETED_PLAYER_NAMES);
    const parsed: unknown = data ? JSON.parse(data) : [];
    const names = Array.isArray(parsed)
      ? parsed.filter((name): name is string => typeof name === 'string')
      : [];
    if (localStorage.getItem(STORAGE_KEYS.RESTORE_JASON_TOMBSTONE) === '1') return names;

    localStorage.setItem(STORAGE_KEYS.RESTORE_JASON_TOMBSTONE, '1');
    return names.filter(name => name.trim().toLowerCase() !== 'jason');
  } catch {
    return [];
  }
}

export function saveDeletedPlayerNames(names: string[]): void {
  try {
    localStorage.setItem(STORAGE_KEYS.DELETED_PLAYER_NAMES, JSON.stringify(names));
  } catch (e) {
    console.error('Failed to save deleted player names', e);
  }
}

export function loadSyncEpoch(): number {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.SYNC_EPOCH);
    const parsed = raw ? Number(raw) : 0;
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
  } catch {
    return 0;
  }
}

export function saveSyncEpoch(epoch: number): void {
  try {
    localStorage.setItem(STORAGE_KEYS.SYNC_EPOCH, String(Math.max(0, Math.floor(epoch))));
  } catch (e) {
    console.error('Failed to save sync epoch to localStorage', e);
  }
}

/**
 * Remove every app-owned localStorage entry so the next state applied is
 * treated as the sole source of truth (used when the cloud sync epoch advances).
 */
export function clearLocalAppData(): void {
  try {
    const keys: string[] = [];
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index);
      if (key && key.startsWith('pb_')) keys.push(key);
    }
    keys.forEach(key => localStorage.removeItem(key));
  } catch (e) {
    console.error('Failed to clear local app data', e);
  }
}

// Simple Web Audio API sound generator for app feedback (whistle / point beep)
export function playSound(type: 'beep' | 'whistle' | 'success', enabled: boolean = true) {
  if (!enabled) return;
  try {
    const AudioContext = window.AudioContext || (window as unknown as { webkitAudioContext: typeof window.AudioContext }).webkitAudioContext;
    if (!AudioContext) return;
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    const now = ctx.currentTime;

    if (type === 'beep') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(587.33, now); // D5
      gain.gain.setValueAtTime(0.15, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
      osc.start(now);
      osc.stop(now + 0.15);
    } else if (type === 'whistle') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(1046.5, now); // C6
      osc.frequency.setValueAtTime(1318.5, now + 0.1); // E6
      gain.gain.setValueAtTime(0.2, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
      osc.start(now);
      osc.stop(now + 0.35);
    } else if (type === 'success') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(523.25, now); // C5
      osc.frequency.setValueAtTime(659.25, now + 0.1); // E5
      osc.frequency.setValueAtTime(783.99, now + 0.2); // G5
      osc.frequency.setValueAtTime(1046.5, now + 0.3); // C6
      gain.gain.setValueAtTime(0.2, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.6);
      osc.start(now);
      osc.stop(now + 0.6);
    }
  } catch (e) {
    console.warn('Audio playback failed', e);
  }
}
