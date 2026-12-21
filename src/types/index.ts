export interface Player {
  id: string;
  name: string;
  active: boolean; // whether available to be scheduled in the next round
  playPercentage?: number; // desired share of games played (1-100, default 100)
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
  skipped?: boolean; // true when the match was skipped/cancelled and should not count
}

export interface Round {
  id: string;
  roundNumber: number;
  matches: Match[];
  sittingOut: string[]; // player IDs
  timestamp: number;
  mode?: 'social' | 'tournament';
  stageName?: string;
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

export interface SessionState {
  id: string;
  createdAt: number;
  name: string;
  numCourts: number;
  targetScore?: number; // 11, 15, or 21; defaults to 11 for older sessions
  rounds: Round[];
  completed?: boolean; // true once the user finishes the session
}

export interface AppSettings {
  sunlightMode: boolean; // Ultra high-contrast outdoor mode
  soundEnabled: boolean;
  defaultCourts: number;
}

export interface TournamentSettings {
  bracketFormat: 'balanced_pairs' | 'standard';
}
