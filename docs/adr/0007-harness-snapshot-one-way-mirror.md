# 0007 — Harness snapshot: an opt-in one-way mirror, not a backup

- Status: accepted

## Context

ADR-0001 made the browser's IndexedDB the only database and manual
backup/restore and task transfer the only interchange paths. A coding
harness running on the same machine cannot read IndexedDB, so answering
board questions required re-exporting a backup by hand before every
question — friction nobody sustains. The harness-sync feature adds one
outbound artifact without adding a server, a network path, or any inbound
flow.

## Decision

- **One-way, opt-in local mirror.** The user picks a folder; the app
  creates `.nano/backup.json` inside it and rewrites it (debounced) while
  the nanoboard tab is open and permitted. The app writes, the harness
  reads, nothing ever flows back. This updates ADR-0001's
  manual-only-interchange consequence; its core decision is unchanged —
  no server, no network, no accounts, the browser is still the database.
  Multi-device sync remains out of scope; the mirror is not sync.
- **Slim, marked exception to ADR-0002.** The snapshot reuses the backup
  envelope verbatim (format, version, app version, exported-at, tables in
  schema order) but carries only the tables a harness needs; the heavy
  tables (whiteboard scenes, whiteboard previews, page assets) are
  present but always empty. That deliberately breaks the backup's
  fidelity promise, so the envelope carries a `harnessSnapshot: true`
  marker and restore refuses marked documents — both at apply time and
  at file-pick time in the restore dialog. A harness snapshot is never
  restorable and must never be presented as a backup.
- **Read-only MCP reader.** A small local server process reads
  `.nano/backup.json` fresh on every tool call and answers in domain
  vocabulary (project keys, task keys, column names, label names) with
  `exportedAt` surfaced so a stale mirror is visible as stale. A manually
  exported full backup placed at the same path is also acceptable input;
  the reader ignores the heavy tables either way.

## Consequences

- Interchange is no longer manual-only: there is now a third, automatic,
  read-only path beside backup and task transfer, and it is opt-in —
  a fresh install with no folder connected behaves exactly as before.
- The mirror is only as fresh as the last completed write while the tab
  was open and permitted; `exportedAt` is the contract that makes
  staleness detectable in both the settings card and tool answers.
- Restoring a slim snapshot would silently wipe whiteboards and page
  assets, so distinguishability (the marker plus the restore refusal)
  is a safety requirement, not a nicety. Zero writes happen on refusal.
- Unlike a backup the user consciously downloads, the snapshot rewrites
  itself continuously and is unencrypted (task descriptions and page
  text); the settings card must never bury that fact.
