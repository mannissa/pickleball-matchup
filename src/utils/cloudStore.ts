import type { AppSettings, Match, Player, Round, SessionState } from '../types';
import { isMatchCompleted } from './rotations';

export interface AppSnapshot {
  syncEpoch: number;
  players: Player[];
  archivedPlayers: Player[];
  settings: AppSettings;
  sessions: SessionState[];
  deletedSessionIds: string[];
  deletedPlayerNames: string[];
}

function formatMatchResult(
  session: SessionState,
  round: Round,
  match: Match,
  nameOf: (id: string) => string,
  previousScore?: { team1Score?: number; team2Score?: number },
  includeCurrentScore = true
): string {
  const team1 = `${nameOf(match.team1[0])} & ${nameOf(match.team1[1])}`;
  const team2 = `${nameOf(match.team2[0])} & ${nameOf(match.team2[1])}`;
  const scoreText = includeCurrentScore
    ? ` ${match.score?.team1Score ?? 0}-${match.score?.team2Score ?? 0}`
    : '';
  const detail = `${session.name} | Round ${round.roundNumber} Court ${match.courtNumber} | ${team1} vs ${team2}${scoreText}`;
  if (previousScore) {
    const old1 = previousScore.team1Score ?? 0;
    const old2 = previousScore.team2Score ?? 0;
    return `${detail} (was ${old1}-${old2})`;
  }
  return detail;
}

/**
 * Build a descriptive GitHub commit message focused on final/changed match
 * results so a specific result commit is easy to identify and revert.
 */
export function buildSyncCommitMessage(
  snapshot: AppSnapshot,
  previous: AppSnapshot | null
): string {
  const timestamp = new Date().toISOString();
  const fallback = `Update pickleball-matchup stats (${timestamp})`;
  if (!previous) return fallback;

  const nameById = new Map<string, string>();
  const rememberNames = (players: Player[]) => {
    players.forEach(player => nameById.set(player.id, player.name));
  };
  rememberNames(previous.players);
  rememberNames(previous.archivedPlayers);
  rememberNames(snapshot.players);
  rememberNames(snapshot.archivedPlayers);
  const nameOf = (id: string) => nameById.get(id) ?? 'Unknown';

  const previousMatches = new Map<string, { round: Round; match: Match }>();
  previous.sessions.forEach(session => {
    session.rounds.forEach(round => {
      round.matches.forEach(match => {
        previousMatches.set(`${session.id}::${match.id}`, { round, match });
      });
    });
  });

  const events: Array<{ kind: 'final' | 'updated' | 'reopened'; detail: string }> = [];
  snapshot.sessions.forEach(session => {
    session.rounds.forEach(round => {
      round.matches.forEach(match => {
        const previousEntry = previousMatches.get(`${session.id}::${match.id}`);
        const wasCompleted = previousEntry ? isMatchCompleted(previousEntry.match) : false;
        const isCompleted = isMatchCompleted(match);

        if (!wasCompleted && isCompleted) {
          events.push({
            kind: 'final',
            detail: formatMatchResult(session, round, match, nameOf),
          });
          return;
        }

        if (wasCompleted && isCompleted && previousEntry) {
          const previousScore = previousEntry.match.score;
          const sameScore =
            previousScore?.team1Score === match.score?.team1Score &&
            previousScore?.team2Score === match.score?.team2Score;
          if (!sameScore) {
            events.push({
              kind: 'updated',
              detail: formatMatchResult(session, round, match, nameOf, previousScore),
            });
          }
          return;
        }

        if (wasCompleted && !isCompleted && !match.skipped) {
          events.push({
            kind: 'reopened',
            detail: formatMatchResult(
              session,
              round,
              match,
              nameOf,
              previousEntry?.match.score,
              false
            ),
          });
        }
      });
    });
  });

  if (events.length === 0) return fallback;

  if (events.length === 1) {
    const event = events[0];
    const label =
      event.kind === 'final'
        ? 'Match final'
        : event.kind === 'updated'
          ? 'Score updated'
          : 'Match reopened';
    return `${label}: ${event.detail} [${timestamp}]`;
  }

  const allFinals = events.every(event => event.kind === 'final');
  const label = allFinals ? 'Match finals' : 'Match results updated';
  const details = events.map(event => {
    if (allFinals) return event.detail;
    const prefix =
      event.kind === 'final'
        ? 'final'
        : event.kind === 'updated'
          ? 'score updated'
          : 'reopened';
    return `${prefix}: ${event.detail}`;
  });
  return `${label} (${events.length}): ${details.join('; ')} [${timestamp}]`;
}

interface CloudDocument {
  syncEpoch?: unknown;
  players?: unknown;
  archivedPlayers?: unknown;
  settings?: unknown;
  sessions?: unknown;
  deletedSessionIds?: unknown;
  deletedPlayerNames?: unknown;
}

const STORE_PATH = String(import.meta.env.VITE_STORE_PATH || 'pickleball-matchup/state.json');
const STORE_KEY = String(import.meta.env.VITE_STORE_KEY || '');
// In local dev, use localStorage by default. Set VITE_ENABLE_CLOUD_SYNC=true in
// .env.local to test against the GitHub store through the local API middleware.
const CLOUD_SYNC_ENABLED =
  !import.meta.env.DEV || String(import.meta.env.VITE_ENABLE_CLOUD_SYNC || '') === 'true';

export function isCloudSyncAvailable(): boolean {
  return CLOUD_SYNC_ENABLED;
}

function storeHeaders(): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (STORE_KEY) headers['x-store-key'] = STORE_KEY;
  return headers;
}

export async function fetchCloudSnapshot(): Promise<{
  available: boolean;
  snapshot: AppSnapshot | null;
}> {
  if (!CLOUD_SYNC_ENABLED) return { available: false, snapshot: null };
  try {
    const response = await fetch(
      `/api/store?path=${encodeURIComponent(STORE_PATH)}&_=${Date.now()}`,
      { cache: 'no-store' }
    );
    if (response.status === 404) return { available: true, snapshot: null };
    if (!response.ok) return { available: false, snapshot: null };

    const body: unknown = await response.json();
    if (!body || typeof body !== 'object' || !('content' in body)) {
      return { available: false, snapshot: null };
    }
    const rawContent = (body as { content?: unknown }).content;
    if (typeof rawContent !== 'string' || rawContent.trim() === '') {
      return { available: true, snapshot: null };
    }

    const parsed: unknown = JSON.parse(rawContent);
    if (!parsed || typeof parsed !== 'object') {
      return { available: true, snapshot: null };
    }
    const doc = parsed as CloudDocument;
    if (!Array.isArray(doc.players) || !Array.isArray(doc.sessions) || !doc.settings) {
      return { available: true, snapshot: null };
    }
    const rawSyncEpoch = doc.syncEpoch;
    return {
      available: true,
      snapshot: {
        syncEpoch:
          typeof rawSyncEpoch === 'number' && Number.isFinite(rawSyncEpoch) && rawSyncEpoch > 0
            ? Math.floor(rawSyncEpoch)
            : 0,
        players: doc.players as Player[],
        archivedPlayers: Array.isArray(doc.archivedPlayers)
          ? doc.archivedPlayers as Player[]
          : [],
        settings: doc.settings as AppSettings,
        sessions: doc.sessions as SessionState[],
        deletedSessionIds: Array.isArray(doc.deletedSessionIds)
          ? doc.deletedSessionIds.filter((id): id is string => typeof id === 'string')
          : [],
        deletedPlayerNames: Array.isArray(doc.deletedPlayerNames)
          ? doc.deletedPlayerNames.filter((name): name is string => typeof name === 'string')
          : [],
      },
    };
  } catch {
    return { available: false, snapshot: null };
  }
}

export async function pushCloudSnapshot(
  snapshot: AppSnapshot,
  commitMessage?: string
): Promise<boolean> {
  if (!CLOUD_SYNC_ENABLED) return false;
  try {
    const content = `${JSON.stringify(
      {
        version: 1,
        updatedAt: Date.now(),
        syncEpoch: snapshot.syncEpoch,
        players: snapshot.players,
        archivedPlayers: snapshot.archivedPlayers,
        settings: snapshot.settings,
        sessions: snapshot.sessions,
        deletedSessionIds: snapshot.deletedSessionIds,
        deletedPlayerNames: snapshot.deletedPlayerNames,
      },
      null,
      2
    )}\n`;
    const response = await fetch('/api/store', {
      method: 'PUT',
      cache: 'no-store',
      headers: storeHeaders(),
      body: JSON.stringify({
        path: STORE_PATH,
        content,
        message:
          commitMessage?.trim() ||
          `Update pickleball-matchup stats (${new Date().toISOString()})`,
      }),
    });
    if (!response.ok) {
      console.warn('Cloud sync failed', response.status);
      return false;
    }
    return true;
  } catch (error) {
    console.warn('Cloud sync failed', error);
    return false;
  }
}

function sessionProgress(sess: SessionState) {
  let completed = 0;
  let entered = 0;
  let matches = 0;
  sess.rounds.forEach(round => {
    round.matches.forEach(match => {
      matches += 1;
      if (isMatchCompleted(match)) completed += 1;
      if (match.score?.team1Score !== undefined) entered += 1;
      if (match.score?.team2Score !== undefined) entered += 1;
    });
  });
  return {
    finished: sess.completed === true ? 1 : 0,
    completed,
    entered,
    matches,
    rounds: sess.rounds.length,
  };
}

function isMoreProgressed(candidate: SessionState, existing: SessionState): boolean {
  const a = sessionProgress(candidate);
  const b = sessionProgress(existing);
  if (a.finished !== b.finished) return a.finished > b.finished;
  if (a.completed !== b.completed) return a.completed > b.completed;
  if (a.entered !== b.entered) return a.entered > b.entered;
  return a.rounds > b.rounds;
}

function normalizePlayerName(name: string): string {
  return name.trim().toLowerCase();
}

function remapSessionPlayers(
  session: SessionState,
  playerIds: Map<string, string>
): SessionState {
  const mapId = (id: string) => playerIds.get(id) ?? id;
  return {
    ...session,
    lastGeneratedConfig: session.lastGeneratedConfig
      ? {
          ...session.lastGeneratedConfig,
          players: session.lastGeneratedConfig.players.map(player => ({
            ...player,
            id: mapId(player.id),
          })),
        }
      : undefined,
    rounds: session.rounds.map(round => ({
      ...round,
      sittingOut: round.sittingOut.map(mapId),
      matches: round.matches.map(match => ({
        ...match,
        team1: [mapId(match.team1[0]), mapId(match.team1[1])],
        team2: [mapId(match.team2[0]), mapId(match.team2[1])],
      })),
    })),
  };
}

function normalizeKnownPlayerIds(snapshot: AppSnapshot): AppSnapshot {
  const canonicalIds = new Map([
    ['mannissa', 'p1'],
    ['jason', 'p2'],
  ]);
  const playerIds = new Map<string, string>();
  [...snapshot.players, ...snapshot.archivedPlayers].forEach(player => {
    const canonicalId = canonicalIds.get(normalizePlayerName(player.name));
    if (canonicalId && player.id !== canonicalId) playerIds.set(player.id, canonicalId);
  });
  if (playerIds.size === 0) return snapshot;

  const normalizePlayerIds = (players: Player[]) => players.map(player => {
    const id = playerIds.get(player.id);
    return id ? { ...player, id } : player;
  });
  return {
    ...snapshot,
    players: normalizePlayerIds(snapshot.players),
    archivedPlayers: normalizePlayerIds(snapshot.archivedPlayers),
    sessions: snapshot.sessions.map(session => remapSessionPlayers(session, playerIds)),
  };
}

export function mergeSnapshots(
  local: AppSnapshot,
  remote: AppSnapshot,
  useLocalPlayers: boolean
): AppSnapshot {
  local = normalizeKnownPlayerIds(local);
  remote = normalizeKnownPlayerIds(remote);

  const deletedSessionIds = [...new Set([
    ...remote.deletedSessionIds,
    ...local.deletedSessionIds,
  ])];
  const deletedSessions = new Set(deletedSessionIds);
  const deletedPlayerNames = [...new Set([
    ...remote.deletedPlayerNames,
    ...local.deletedPlayerNames,
  ].map(normalizePlayerName).filter(Boolean))];
  const deletedNames = new Set(deletedPlayerNames);
  const remotePlayers = remote.players.filter(
    player => !deletedNames.has(normalizePlayerName(player.name))
  );
  const localPlayers = local.players.filter(
    player => !deletedNames.has(normalizePlayerName(player.name))
  );
  let selectedPlayers: Player[];
  if (!useLocalPlayers && remotePlayers.length > 0) {
    selectedPlayers = remotePlayers;
  } else {
    const playersById = new Map<string, Player>();
    remotePlayers.forEach(player => playersById.set(player.id, player));
    localPlayers.forEach(player => playersById.set(player.id, player));
    const localPlayerIds = new Set(localPlayers.map(player => player.id));
    const mergedPlayers = [...playersById.values()];
    selectedPlayers = [
      ...localPlayers.map(player => playersById.get(player.id)!),
      ...mergedPlayers.filter(player => !localPlayerIds.has(player.id)),
    ];
  }

  const playersByName = new Map<string, Player>();
  const players: Player[] = [];
  selectedPlayers.forEach(player => {
    const key = normalizePlayerName(player.name);
    if (!key || playersByName.has(key)) return;
    playersByName.set(key, player);
    players.push(player);
  });

  const activePlayerNames = new Set(players.map(player => normalizePlayerName(player.name)));
  const archivedByName = new Map<string, Player>();
  [...remote.archivedPlayers, ...local.archivedPlayers].forEach(player => {
    const key = normalizePlayerName(player.name);
    if (!key || activePlayerNames.has(key)) return;
    archivedByName.set(key, { ...player, active: false });
  });
  const archivedPlayers = [...archivedByName.values()];

  const playerIds = new Map<string, string>();
  const addPlayerIdMappings = (sourcePlayers: Player[]) => {
    sourcePlayers.forEach(player => {
      if (deletedNames.has(normalizePlayerName(player.name))) return;
      const selectedById = players.find(candidate => candidate.id === player.id);
      const selectedByName = playersByName.get(normalizePlayerName(player.name));
      const selected = selectedById ?? selectedByName;
      if (selected) playerIds.set(player.id, selected.id);
    });
  };
  if (useLocalPlayers) {
    addPlayerIdMappings(remote.players);
    addPlayerIdMappings(local.players);
  } else {
    addPlayerIdMappings(local.players);
    addPlayerIdMappings(remote.players);
  }

  const sessionsById = new Map<string, SessionState>();
  remote.sessions.map(sess => remapSessionPlayers(sess, playerIds)).forEach(sess => {
    if (!deletedSessions.has(sess.id)) sessionsById.set(sess.id, sess);
  });
  local.sessions.map(sess => remapSessionPlayers(sess, playerIds)).forEach(sess => {
    if (deletedSessions.has(sess.id)) return;
    const existing = sessionsById.get(sess.id);
    if (!existing || isMoreProgressed(sess, existing)) {
      sessionsById.set(sess.id, sess);
    }
  });
  const sessions = [...sessionsById.values()].sort((a, b) => b.createdAt - a.createdAt);

  return {
    syncEpoch: Math.max(local.syncEpoch, remote.syncEpoch),
    players,
    archivedPlayers,
    settings: local.settings,
    sessions,
    deletedSessionIds,
    deletedPlayerNames,
  };
}
