# Pickleball Matchup — Project Summary

Mobile-first single-page app for organizing pickleball doubles sessions (social mixers and tournaments). React 19 + TypeScript 6 + Vite 8 + Tailwind v4. State is persisted in browser `localStorage` and optionally synced to a GitHub-backed text store via `/api/store` (see `docs/github-store.md`).

## Commands
- `npm run dev` — Vite dev server
- `npm run build` — `tsc -b && vite build`
- `npx tsc -b` — typecheck only
- `npm run lint` — ESLint
- No tests configured.

## Architecture
- `src/main.tsx` → `src/App.tsx` → `src/components/AppContent.tsx` (~1000 lines, all tabs/UI/handlers).
- `App.tsx` owns `players`, `settings`, `sessions`, `activeSession`; persists via `useEffect` to `localStorage` and syncs to `/api/store` when configured.
- `src/utils/cloudStore.ts` — GitHub cloud sync client: fetch/merge/push snapshot; `api/store.ts` — generic Vercel function for GitHub Contents API text storage (GET/PUT/DELETE, `?history=1`).
- `src/types/index.ts` — domain types. `MatchScore` scores are optional (`undefined` = TBD); `completed = both scores entered`. `SessionState.completed` marks explicitly finished sessions.
- `src/utils/rotations.ts` — pure logic:
  - `generateSocialRound`: prioritizes players with most sits, greedily avoids repeat partners/opponents.
  - `generateTournamentSeedingRound`: social round with `mode: 'tournament'`.
  - `computePlayerStats` / `computeTournamentStandings` (sort: wins → pointDiff → pointsFor).
  - `generateBracketRounds`: ≥8 players + ≥2 courts → semifinals/final, else single final; honors `bracketFormat`.
- `src/utils/storage.ts` — localStorage keys `pb_players_v1`, `pb_settings_v1`, `pb_sessions_v1`, `pb_history_v1`. `loadSessions` migrates legacy `0-0` incomplete scores to TBD. `playSound` uses Web Audio API.
- `src/utils/index.ts` — barrel re-exports (mostly unused; imports go direct).

## Tabs / Behavior
- **Courts (active session)**
  - Session creation pre-generates schedule: social queues enough rounds for 5 upcoming matches and a `useEffect` tops up rounds as scores are logged; tournament generates all seeding + bracket rounds upfront.
  - Social: **Logged Scores** (completed matches grouped by round with resting players) + **Upcoming Matches** (next 5, grouped by round with resting players).
  - Tournament: full schedule of all matches grouped by round with resting players.
  - Scores are direct inline text inputs (blank/TBD placeholder, no leading zero, digits only). `ScoreInput` keeps local draft and commits on blur/Enter. Entering both scores marks match Final; clearing one returns it to upcoming.
  - No Generate Next Round button. `Finish Session` marks session completed. Session summary shows Rank, `W-L | point diff`, Win %.
- **Players** — add single/batch, active toggle, delete; shows current-session game stats.
- **Standings** — active-session leaderboard table.
- **History** — only finished/completed sessions (active in-progress excluded). Collapsed card: mode, date, name, winner (top rank), # people, # courts, # played games. `Show More`/`Show Less` expands session stats table + played-games breakdown (skips unplayed matches). Trash button deletes a session after a confirmation modal.
- **Settings** — sunlight high-contrast mode (CSS overrides in `src/index.css`), sound toggle.
- Tailwind v4 via `@tailwindcss/vite`; no `tailwind.config.*`; global styles/tokens in `src/index.css`.

## Conventions / Gotchas
- `tsconfig` has `verbatimModuleSyntax` (use `import type`), `erasableSyntaxOnly`, `noUnusedLocals/Parameters`.
- Keep `STORAGE_KEYS` stable or add migration.
- `docs/github-store.md` — GitHub-backed generic text store API setup, env vars, and usage.
- Docs: this file + `AGENTS.md` (agent instructions).
