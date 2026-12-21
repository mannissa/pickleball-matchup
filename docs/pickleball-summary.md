# Pickleball Matchup — Project Summary

Mobile-first single-page app for organizing pickleball doubles sessions with fair rotations. React 19 + TypeScript 6 + Vite 8 + Tailwind v4. State is persisted in browser `localStorage` and optionally synced to a GitHub-backed text store via `/api/store` (see `docs/github-store.md`).

## Commands
- `npm run dev` — Vite dev server
- `npm run build` — `tsc -b && vite build`
- `npx tsc -b` — typecheck only
- `npm run lint` — ESLint
- No tests configured.

## Architecture
- `src/main.tsx` → `src/App.tsx` → `src/components/AppContent.tsx` (~1000 lines, all tabs/UI/handlers).
- `App.tsx` owns `players`, `settings`, `sessions`, `activeSession`; persists via `useEffect` to `localStorage` and syncs to `/api/store` when configured (initial pull, 5s polling + focus/visibility/online refresh, debounced pushes, no-store caching). On initial load, `activeSession` only selects an unfinished session; completed sessions stay in History and no previous-session stats show on first open.
- `src/utils/cloudStore.ts` — GitHub cloud sync client: fetch/merge/push snapshot; `api/store.ts` — generic Vercel function for GitHub Contents API text storage (GET/PUT/DELETE, `?history=1`).
- `src/types/index.ts` — domain types. `Player.playPercentage` stores desired share of games played (1–100, default 100). `MatchScore` scores are optional (`undefined` = TBD); a match is completed only when both scores are entered and the score is not `0-0`. `Match.skipped` marks a skipped match that is excluded from games played/stats. `SessionState.completed` marks explicitly finished sessions; `SessionState.targetScore` stores 11/15/21 (default 11).
- `src/utils/rotations.ts` — pure logic:
  - `generateSocialRound`: prevents back-to-back sit-outs for full-play players when court capacity allows, blocks back-to-back partnerships, minimizes historical partner repeats for each round, and prefers fresh opponents. Players with a `playPercentage` below 100 are scheduled toward that target; when the active player count is a multiple of 4, all percentages are overridden to 100%.
  - `clampPlayPercentage`, `isPlayPercentageOverridden`, `getEffectivePlayPercentage`: percentage helpers shared by UI and scheduler.
  - `isMatchCompleted`, `isMatchSkipped`: a match is completed only when both scores are entered and not `0-0`; skipped matches never count as completed.
  - `computePlayerStats`: wins/losses/points/games played stats per player, counted only from completed matches (skipped, upcoming, and `0-0` matches are excluded).
  - `isSessionFinished`: true when session is marked complete or every scheduled match has a final score or is skipped.
- `src/utils/storage.ts` — localStorage keys `pb_players_v1`, `pb_settings_v1`, `pb_sessions_v1`, `pb_deleted_sessions_v1`, `pb_deleted_player_names_v1`. `loadSessions` migrates legacy `0-0` incomplete scores to TBD. `playSound` uses Web Audio API.
- `src/utils/index.ts` — barrel re-exports (mostly unused; imports go direct).

## Tabs / Behavior
Bottom navigation order: **Players**, **Matches**, (**Standings** only when a session is active), **History**, **Settings**.

- **Players** — starts here when there is no active session. Shows **Choose Players for Next Session** (or **Players for Current Session** while a session is active) at the top with selected players alphabetically, Select All / Clear, and a per-player play percentage input (default 100%). The **All Players** running list sits underneath (alphabetical, persisted across sessions; inactive players can be added with +, and removal requires confirmation). Removed players are archived so their historical stats remain visible, but they are excluded from future sessions until added again. Duplicates are prevented case-insensitively. New single and batch additions are selected for the next session by default. Current-session game stats appear only while a session is active. When the active player count is a multiple of 4, percentages below 100% are rejected/overridden to 100% with an error message.
- **Mid-session adjustments** — while a session is active, the Players tab shows a **Mid-Session Adjustments** card with **Regenerate Upcoming**; the Matches header also has a **Regenerate Upcoming** button. Regenerating asks for confirmation, keeps logged/completed and skipped matches, drops all unscored upcoming matches, and rebuilds the next 5 upcoming matches using the current active players and play percentages (never regenerating a skipped matchup for that session).
- **Matches (active session)**
  - New session modal lets you pick the session name, number of courts, and target score (`11`, `15`, or `21`, default `11`, stored as `SessionState.targetScore`). The active session header shows the target score.
  - Session creation pre-generates enough rounds for 5 upcoming matches and a `useEffect` tops up rounds as scores are logged.
  - **Logged Scores** (completed matches grouped by round with resting players) + **Upcoming Matches** (next 5, grouped by round with resting players). **Show More Upcoming Matches** is always available during a session: it generates and reveals 5 more upcoming matches at a time, and **Show Less** collapses back to 5.
  - Scores are direct inline text inputs (blank/TBD placeholder, no leading zero, digits only); new matches start at TBD and legacy incomplete `0-0` defaults migrate to TBD. `ScoreInput` keeps local draft and commits on blur/Enter. Entering both scores marks match Final; clearing one returns it to upcoming. A `0-0` score is not treated as completed and stays in Upcoming Matches.
  - Each match card has a **Skip** button (and **Unskip** to restore). Skipped matches stay visible inline in the Logged Scores list with a **Skipped** badge and static scores, are excluded from upcoming/logged counts and games played/stats, and are not regenerated for the session. Skipping a match tops up the upcoming queue as needed. The exact teams-vs-teams matchup of a skipped match is never generated again in that session.
  - No Generate Next Round button; use **Regenerate Upcoming** to rebuild unplayed matchups after roster/percentage changes. `Finish Session` marks the session completed, clears the active session, shows a session summary popup (players, games, target score, winner, standings table) with Close/X buttons, then returns the Matches tab to the empty state; finished session stats remain in History.
- **Standings** — active-session leaderboard table, ranked by win percentage (wins/games played); if percentages tie, the higher average point differential (point differential/games played) ranks higher. The tab is hidden when there is no active session.
- **History** — only finished/completed sessions (active in-progress excluded). Collapsed card: date, name, winner (top rank), # people, # courts, # played games. `Show More`/`Show Less` expands the ranked session stats table + played-games breakdown (skips unplayed matches); the same placing rule is shown there. Trash button deletes a session after a confirmation modal.
- **Settings** — sunlight high-contrast mode (CSS overrides in `src/index.css`), sound toggle, and a collapsed-by-default **Matchup Algorithm Debug** dump (`src/utils/matchupDebug.ts`). `Show Me` expands a read-only report for the active session and finished sessions: match statuses (completed/upcoming/0-0/skipped), skipped-vs-not-skipped summary, lifetime stats for session participants across all sessions, the scheduling state the generator sees (effective play %, plays/sits, play deficit, partner/opponent counts, back-to-back partner blocks), and deterministic seeded simulations of the next 3 future rounds comparing baseline (skipped matches treated as normal, no skipped-matchup bans) vs adjusted (actual skip rules) with per-match adjustment reasons.
- Tailwind v4 via `@tailwindcss/vite`; no `tailwind.config.*`; global styles/tokens in `src/index.css`.

## Conventions / Gotchas
- `tsconfig` has `verbatimModuleSyntax` (use `import type`), `erasableSyntaxOnly`, `noUnusedLocals/Parameters`.
- Keep `STORAGE_KEYS` stable or add migration.
- `docs/github-store.md` — GitHub-backed generic text store API setup, env vars, and usage.
- `public/pickleball-friends.png` — empty-state/landing illustration used on the Matches tab when no session is active.
- Docs: this file + `AGENTS.md` (agent instructions).
