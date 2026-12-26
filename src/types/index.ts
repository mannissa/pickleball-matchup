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
  manual?: boolean; // true when the match was manually inserted
}

export interface Round {
  id: string;
  roundNumber: number;
  matches: Match[];
  sittingOut: string[]; // player IDs
  timestamp: number;
}

export interface SessionScheduleConfiguration {
  numCourts: number;
  players: Array<{
    id: string;
    name: string;
    playPercentage: number;
  }>;
}

export interface ScheduleRegeneration {
  id: string;
  timestamp: number;
  firstRoundNumber?: number;
  replacedMatches: number;
  generatedMatches: number;
  changes: string[];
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

export interface SessionState {
  id: string;
  createdAt: number;
  name: string;
  numCourts: number;
  targetScore?: number; // 11, 15, or 21; defaults to 11 for older sessions
  rounds: Round[];
  completed?: boolean; // true once the user finishes the session
  lastGeneratedConfig?: SessionScheduleConfiguration;
  playPercentageStartRound?: number;
  matchupHistoryStartRound?: number;
  regenerationHistory?: ScheduleRegeneration[];
}

export interface AppSettings {
  sunlightMode: boolean; // Ultra high-contrast outdoor mode
  soundEnabled: boolean;
  defaultCourts: number;
  debugMode: boolean;
}
