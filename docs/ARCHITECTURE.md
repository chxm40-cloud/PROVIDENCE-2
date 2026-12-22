# PROVIDENCE: Architecture

How the app is put together. What it does lives in [SPEC.md](./SPEC.md); the headless
server and sync in [SERVER.md](./SERVER.md).

## Overview

```
crates/providence-core      shared by the desktop app and the server
  db/          SQLite (rusqlite, bundled), WAL, ordered migrations (PRAGMA user_version)
  records.rs   generic record tables: list / upsert / patch / soft delete
  settings.rs  device-local key/value settings
  mcp/         MCP tools and prompts for Claude (projects, pages, Inbox, tracking, BOM, alerts)
  sync.rs      offline-first change log, push / pull, last-writer-wins merge

crates/providence-devices   device pollers shared by the app and the server: Modbus TCP,
                            OPC UA, serial (text lines, Modbus RTU); results go to a Sink

crates/providence-server    headless binary (axum): token-protected HTTP API, sync, backups,
                            edge gateway (polls "server" devices, history.db), Windows service

src-tauri                   Windows desktop shell (Tauri 2)
  windows.rs   main / sidebar / panel / extra windows, overlay mode, auto-hide
  tray.rs      tray menu;  app_icon.rs  window and tray icon in the theme's colours
  commands.rs  #[tauri::command] API for the frontend
  devices/     runs the shared pollers for "this PC" devices, reads "server" devices from
               the server (gateway.rs), writes (write.rs)
  lua.rs       sandboxed Lua 5.4 engines
  alerts.rs    Windows notifications and the tray tooltip
  sync_client.rs  background sync with a server (Settings → Server)
  mcp_setup.rs    Claude desktop config / .mcpb extension
  main.rs      `providence.exe --mcp` runs the MCP server over stdio instead of the app

src (React + TypeScript, Vite) — the same bundle in every window
  app/         shells (windowed, overlay sidebar, overlay panel), sidebar, icons, popovers
  features/    home, projects, pages, planning (+ tracking), canvas (+ sim, math),
               dashboards, devices, inbox, alerts, bom, tasks, library, finance,
               profile, documents, files, templates, database,
               settings
  lib/         backend bridge, records, navigation history, math sandbox, live sync
  styles/      theme tokens (CSS custom properties) and per-area styles
```

## Windows and modes

Every window loads the same frontend; `?view=` picks the layout:

| Window label | `view` | Mode | Properties |
|---|---|---|---|
| `main` | `main` | windowed | decorated, resizable, taskbar entry |
| `sidebar` | `sidebar` | overlay | slim, undecorated, always on top, skip taskbar, docked left-center |
| `panel` | `panel` | overlay | undecorated, always on top, skip taskbar, ~90% of work area, hides on blur |
| `extra-N` | `main` + `?section=&page=` | either | "Open in new window"; closing it doesn't quit |

`set_window_mode(mode)` persists the setting, creates or shows the windows for the new
mode and hides the others. The sidebar drives the panel through the Tauri event
`providence://overlay`. On panel blur, Rust waits ~150 ms and hides the panel unless the
sidebar or the panel regained focus or the panel is pinned. Closing the main window or
the sidebar hides it to the tray; *Quit* in the tray exits.

Only one window (the main window, or the sidebar in overlay mode) raises alerts,
writes the alert snapshot for Claude, and runs Inbox auto-accept and database automations.

## Data

- One SQLite file in the app data dir (`%APPDATA%\com.providence.app\providence.db`),
  WAL mode, foreign keys on. A copy is taken before every schema update and on every
  launch; a database from a newer version is refused.
- Migrations are ordered SQL strings in `crates/providence-core/src/db/migrations.rs`.
- Record tables share one shape: `id` (UUIDv7), `parent_id`, `data` (JSON), `position`,
  `created_at`, `updated_at`, `deleted_at` (soft delete), `rev`. Tables: `databases`,
  `properties`, `views`, `pages`, `blocks`, `inbox`, `dashboards`, `devices`, `tracking`,
  `alerts`, `boms`, `templates`, `finance`, `tasks`, `documents`.
- Dashboard groups are rows in `dashboards` with `kind: "group"` in `data`, so they sync
  through servers that don't know them. A version without groups shows one as an empty dashboard.
- Files (images, models, documents) are stored under `assets/` in the app data dir and are not
  synced; records keep their path. `asset_open` only opens files inside that folder.
- Device-local tables, never synced: `settings`, `write_log`, `sync_log`, `sync_state`.
  Appearance, sidebar order and similar view choices are in `localStorage`.
- Writes from the UI are field-level patches (`record_patch`, JSON pointers), so they
  don't overwrite what Claude changed through the MCP server in the meantime. Windows
  poll `PRAGMA data_version` (plus a sync generation counter) and reload when another
  writer changed something.
- Canvas blocks live in `blocks` under their owner: a page, a dashboard, or a container
  block (`<block id>` for a Section or Scroll box, `<block id>.<tab id>` for a tab).

## Sync

Every copy logs its changed records and exchanges them with the server; the newest edit per
record wins. See [SERVER.md](./SERVER.md).

## Live engines

```
 sliders ─┐
 math.js ─┼──► signal bus (per canvas, in memory) ──► blocks subscribe
 lua     ─┤
 devices ─┘
```

Engines never write to the document store: sliders save only their own value when
released, simulations keep their state in memory, and device values only go to the bus.
Lua runs in Rust with a memory cap and an instruction budget per tick. Device pollers
run in Rust and emit batched tag values. A device set to *Poll on: server* is polled by
the server instead (edge gateway); the app reads its latest values from
`/api/devices/values` every second and emits them the same way, so blocks can't tell
the difference. The server also records tag history (`/api/history`).

## Device writes

Dashboard Control blocks call `device_write(deviceId, tagId, value, pulseMs?, reset?,
source?)` (`src-tauri/src/devices/write.rs`). The backend loads the stored device and
refuses unless the tag has `writable: true`, the value is within its `writeMin` /
`writeMax`, and the device is enabled. OPC UA writes use the poller's live session and
the node's own data type; Modbus writes use FC5 / FC6 / FC16 with the tag's word and
byte order. Pulses are reset by the backend. Every attempt is stored in `write_log` and
emitted as `device-write`.

Unlocking, confirm steps and interlocks are UI guards on top; the PLC program decides what is
safe. A device's `controlLock: "never"` skips the unlock, except for tags with
`guarded: true`; `critical` tags always ask. These flags and the tag groups (`tagGroups`,
`group`, `color`) don't affect polling, so changing them doesn't restart the pollers.

## Sharing

`src/features/share` turns a canvas into a plain document (`document.ts`), used by both the
PDF (`pack.tsx`) and the OneNote copy (`onenote.ts`). `sharedBlocks` in the canvas store is
the one place that drops private blocks; everything that leaves the app reads through it.
Live blocks are drawn off screen in the light theme under another block id (`stage.tsx`) and
taken as a picture.

The PDF is the window itself, printed by WebView2 (`PrintToPdf`, `src-tauri/src/share.rs`)
while print styles show only the document. Publishing writes over the existing file instead of
replacing it, so a sync client sees an edit. The folder is a device-local setting that only
the folder dialog can set; the revision, file name and link are on the page and sync.

Desktop Office programs load pasted pictures from files, browsers from data URLs, so
`share_clipboard` can write them to a temporary folder first.

## Files and 3D models

PDFs are drawn by pdf.js, bundled so it works offline.

STL, 3MF and STEP files are stored as assets like images and drawn on demand by three.js.
STEP goes through OpenCascade as WebAssembly (`occt-import-js`, LGPL-2.1, shipped as its own
`.wasm` and script) in a worker, `public/occt-worker.js`. The CSP allows `wasm-unsafe-eval`,
workers from the app itself and `asset:` fetches for this.

## Frontend bridge

`src/lib/backend.ts` and `src/lib/records.ts` call `invoke()` inside Tauri. In a plain
browser (`pnpm dev`) they fall back to `localStorage`, so UI work can happen without the
Rust side; device, Lua, MCP and sync features need the desktop app.

## Build, CI and releases

Commands are in the [README](../README.md).

- CI (`.github/workflows/ci.yml`, on every push and PR): frontend build, `cargo test` and
  the installer on `windows-latest`; core and server tests and the server's x86_64 + aarch64
  builds on Ubuntu (artifact `providence-server-linux-aarch64` for the Pi).
- Release (`release.yml`, started by hand from the Actions tab): builds the installers, tags
  the version and publishes a GitHub release with that version's changelog section as notes.
  Before running it, set the version in `package.json`, `src-tauri/tauri.conf.json` and the
  `Cargo.toml` files, and add its `CHANGELOG.md` section.
