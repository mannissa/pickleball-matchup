export interface Player {
  id: string;
  name: string;
  active: boolean; // whether available to be scheduled in the next round
  createdAt: number;
}

export interface MatchScore {
  team1Score?: number; // undefined = TBD
  team2Score?: number; // undefined = TBD
  completed: boolean;
}

export interface Match {
  id: string;
  courtNumber: number;
  team1: [string, string]; // [player1Id, player2Id]
  team2: [string, string]; // [player3Id, player4Id]
  score?: MatchScore;
}

export type PlayMode = 'social' | 'tournament';

export type TournamentPhase = 'seeding' | 'bracket' | 'completed';

export interface Round {
  id: string;
  roundNumber: number;
  matches: Match[];
  sittingOut: string[]; // player IDs
  timestamp: number;
  mode: PlayMode;
  stageName?: string; // e.g. "Seeding Round 1", "Championship Semifinal", "Finals"
}

export interface PlayerStats {
  playerId: string;
  name: string;
  active: boolean;
  gamesPlayed: number;
  wins: number;
  losses: number;
  winRate: number; // 0 to 100%
  pointsFor: number;
  pointsAgainst: number;
  pointDiff: number;
  sitsCount: number;
  seedRank?: number;
}

export interface HistoricalPlayerRecord {
  id: string;
  name: string;
  totalGames: number;
  totalWins: number;
  totalLosses: number;
  totalPointsFor: number;
  totalPointsAgainst: number;
  sessionsPlayed: number;
  lastPlayed: number;
}

export interface TournamentSettings {
  seedingRoundsTarget: number; // e.g. 3 rounds
  useHistoricalSeeding: boolean;
  targetScore: number; // e.g. 11
  winByTwo: boolean;
  bracketFormat: 'balanced_pairs' | 'top_vs_top'; // balanced (1&4 vs 2&3) or top pair (1&2 vs 3&4)
}

export interface SessionState {
  id: string;
  createdAt: number;
  name: string;
  mode: PlayMode;
  numCourts: number;
  rounds: Round[];
  tournamentPhase?: TournamentPhase;
  tournamentSettings: TournamentSettings;
  completed?: boolean; // true once the user/tournament finishes the session
}

export interface AppSettings {
  sunlightMode: boolean; // Ultra high-contrast outdoor mode
  soundEnabled: boolean;
  defaultCourts: number;
  defaultTargetScore: number;
}
