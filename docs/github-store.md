# GitHub-Backed Generic Text Store

Reusable serverless text store for Vercel (`api/store.ts`) backed by a GitHub repository. Every write creates a git commit, giving automatic history/versioning. Use unique paths per project to share one store across projects.

## Vercel setup

1. Create a private GitHub repo for data (e.g. `yourname/app-data`).
2. Create a fine-grained GitHub PAT with **Contents: Read and write** access to that repo.
3. Add environment variables in Vercel (Project → Settings → Environment Variables):

| Variable | Required | Purpose |
| --- | --- | --- |
| `GITHUB_STORE_TOKEN` | Yes | GitHub PAT (server-side only; never expose to client) |
| `GITHUB_STORE_REPO` | Yes | `owner/repo` of the data repository |
| `GITHUB_STORE_OWNER` | No | Used if `GITHUB_STORE_REPO` is just `repo` |
| `GITHUB_STORE_BRANCH` | No | Branch to read/write (default `main`) |
| `STORE_API_KEY` | No | If set, API requires `x-store-key: <key>` header |
| `VITE_STORE_PATH` | No | App sync path (default `pickleball-matchup/state.json`) |
| `VITE_STORE_KEY` | No | Browser app's key matching `STORE_API_KEY` (not secret) |

For local testing, `npm run dev` now serves Vercel-style `/api/*` handlers too (via a small Vite middleware plugin). By default local dev uses `localStorage` only (cloud sync is skipped). To test cloud sync locally, copy `.env.example` to `.env.local`, fill in the values, set `VITE_ENABLE_CLOUD_SYNC=true`, and restart `npm run dev`.

## API

Base URL is your deployment, e.g. `https://your-app.vercel.app`.

- **Read**: `GET /api/store?path=my-project/notes.txt`
  - Response: `{ "path", "content", "sha", "url" }`
  - Add `&history=1` for the last 20 commits touching that path.
- **Write**: `PUT /api/store` with JSON body:
  ```json
  { "path": "my-project/notes.txt", "content": "hello world", "message": "Update notes" }
  ```
  Creates or updates the file; returns commit/file shas.
- **Delete**: `DELETE /api/store` with JSON body `{ "path": "my-project/notes.txt", "message": "Remove notes" }`.
- If `STORE_API_KEY` is set, include `x-store-key: <key>` (or `Authorization: Bearer <key>`).

Other projects can call this same API with unique path prefixes, or copy `api/store.ts` into their own Vercel project.

## App sync behavior

`src/utils/cloudStore.ts` + `src/App.tsx` sync `players`, `settings`, and `sessions` to `VITE_STORE_PATH`:

- The stored JSON is pretty-printed with two-space indentation so it remains human-readable in GitHub; it is the single synced data file.
- On load: fetch remote JSON with no-store, merge sessions by `id` (keeps the more progressed version), deduplicate player names case-insensitively while remapping match references, and apply player-name/session tombstones so removed data does not reappear. Poll remote every 5 seconds and on window focus/visibility/online so other devices stay in sync; only local changes trigger pushes.
- On local changes: debounced `PUT` (800ms) to the store. Commit messages highlight match results so a result commit is easy to identify/revert: final scores use `Match final: <session> | Round N Court C | Team1 vs Team2 X-Y [ISO timestamp]`; later score edits use `Score updated: ... (was X-Y) [timestamp]`; cleared finals use `Match reopened: ... (was X-Y) [timestamp]`; multiple simultaneous results use `Match finals (N): ...`. Other sync writes use `Update pickleball-matchup stats (<timestamp>)`, and force reloads use `Kick everyone out: syncEpoch N (<timestamp>)`.
- `syncEpoch` is a monotonic reset counter stored in the JSON and in `localStorage` (`pb_sync_epoch_v1`). Settings → Developer Tools → **Kick Everyone Out** pushes `syncEpoch + 1`; clients polling the store clear all `pb_*` local app data and adopt the cloud snapshot when they see a newer epoch. The API rejects PUTs whose `syncEpoch` is missing/older than the existing positive epoch (`409`), so old open clients cannot overwrite state after a reset.
- GET responses are sent with `Cache-Control: no-store` and fetch uses `cache: 'no-store'` with a cache-busting query param.
- If the API is unavailable/unconfigured (e.g. local `vite`), the app continues using `localStorage` only.
- Each sync writes the JSON file as a GitHub commit, so history is available via git or `?history=1`.
