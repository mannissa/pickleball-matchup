# AGENTS.md

Single-page, mobile-first pickleball doubles organizer (React 19 + TypeScript 6 + Vite 8 + Tailwind v4). State persists in `localStorage` and optionally syncs to a GitHub-backed text store via `api/store.ts` (see `docs/github-store.md`). `README.md` is mostly the default Vite template; `docs/pickleball-summary.md` is the current feature/architecture summary for quick onboarding.

## Commands

- `npm run dev` — Vite dev server
- `npm run build` — runs `tsc -b` then `vite build`
- `npx tsc -b` — typecheck only (no separate typecheck script)
- `npm run lint` — ESLint over `**/*.{ts,tsx}` (no type-aware rules configured)
- `npm run preview` — serve built `dist/`
- No test framework or test script is configured; verify changes with `npx tsc -b` and `npm run lint` plus manual browser testing.

## TypeScript / styling constraints

- `verbatimModuleSyntax` is on: type-only imports must use `import type`.
- `erasableSyntaxOnly` is on: no enums, namespaces, or constructor parameter properties.
- `noUnusedLocals` / `noUnusedParameters` are on — unused helpers break `tsc -b`.
- Tailwind v4 via `@tailwindcss/vite`: there is no `tailwind.config.*`. Theme tokens and global styles live in `src/index.css` (`@import "tailwindcss"` + `@layer base`).
- "Outdoor Sunlight" mode is implemented as global `.sunlight-mode` override classes in `src/index.css` (`.card-contrast`, `.btn-contrast-primary`, `.btn-contrast-secondary`); use those classes on elements that must remain readable in that mode.

## Architecture

- `src/main.tsx` → `src/App.tsx` → `src/components/AppContent.tsx`.
- `App.tsx` owns `players`, `settings`, `sessions`, `activeSession` (plus the cloud `syncEpoch`) and persists each via `useEffect` to `localStorage`. On initial load, `activeSession` only selects an unfinished session (completed sessions stay in History). A higher remote `syncEpoch` makes the client clear local app data and adopt the cloud snapshot; Settings exposes **Kick Everyone Out** inside the Developer Tools section (`forceReloadAllDevices`) which pushes `syncEpoch + 1` with a commit message like `Kick everyone out: syncEpoch N (<timestamp>)`. `api/store.ts` rejects PUTs that omit or lag an existing positive `syncEpoch`. Cloud pushes use `buildSyncCommitMessage` in `src/utils/cloudStore.ts` so committed match results are identifiable in GitHub history (e.g. `Match final: <session> | Round N Court C | Team1 vs Team2 X-Y [timestamp]`; score edits use `Score updated`, cleared finals use `Match reopened`).
- `AppContent.tsx` (~1000 lines) is a single component holding all tabs (session, players, standings, history, settings), modals, and handlers. UI and business logic changes often touch this one file.
- `src/utils/rotations.ts` holds pure scheduling/stats logic:
  - `Match.manual` marks matches inserted through the Matches tab's Manual Match modal. Inserting without regeneration shifts later round numbers and session scheduling-window pointers; inserting with regeneration keeps completed/skipped history plus the manual round, logs a `ScheduleRegeneration`, and refills the upcoming queue to 5 using current configuration.
  - `generateSocialRound`: prioritizes players with most sits, then greedily avoids repeat partners/opponents (partially randomized on ties), respects per-player `playPercentage` targets (forced to 100% when the active player count is a multiple of 4), excludes skipped matches from scheduling history, and never regenerates a skipped teams-vs-teams matchup. Accepts optional `{ rng, ignoreSkippedMatches }` for deterministic debug/baseline simulations.
  - `isMatchCompleted` / `isMatchSkipped`: completion requires both scores entered and not 0-0; skipped matches never count as completed and are excluded from stats/history. Skipped matches stay visible inline in the Matches tab's Logged Scores list (with Unskip).
  - `computePlayerStats`: per-player games/wins/losses/points/sits from completed matches only.
  - `isSessionFinished`: returns true when a session is marked complete or all scheduled matches are completed or skipped.
- `src/utils/matchupDebug.ts` builds the Settings **Matchup Algorithm Debug** dump: match statuses, skipped-vs-not-skipped info, lifetime stats for session participants, generator scheduling state, and seeded baseline-vs-adjusted future-round simulations with reasons (no raw matchup keys in output).
- Voice input uses browser `SpeechRecognition` / `webkitSpeechRecognition` via `src/utils/voiceInput.ts` and `src/components/VoiceInputButton.tsx` (Chrome/Edge/Safari; unsupported browsers get a toast). Match cards accept spoken full scores: generic (“eleven to nine”), team-pair (“A and B 11, C and D 9”), or named-team (“11-9 A”, where the named player's team gets the first score); `parseSpokenMatchScore` takes the match's team names. The Manual Match modal accepts four player names (“Alice and Bob versus Cara and Drew”, with fuzzy name matching).
- `Player.playPercentage` stores the desired share of games played (1–100, default 100); `AppContent.tsx` exposes it in the Players tab and provides `Regenerate Upcoming` to rebuild unplayed matches after mid-session roster/percentage changes.
- `src/utils/storage.ts`: `STORAGE_KEYS` uses versioned `pb_*_v1` keys; keep keys stable or add migration logic. `loadPlayers()` returns 12 `DEFAULT_PLAYERS` when storage is missing or the stored array is empty.
- `src/utils/index.ts` is a barrel re-export, but most imports go directly to `rotations.ts` / `storage.ts`.
- `src/types/index.ts` contains all domain types (`Player`, `Round`, `SessionState`, `AppSettings`, etc.); update it alongside logic/schema changes.
