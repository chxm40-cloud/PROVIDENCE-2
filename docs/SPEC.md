# PROVIDENCE: Spec

What PROVIDENCE does, area by area, and the rules it keeps to. How it's built is in
[ARCHITECTURE.md](./ARCHITECTURE.md), the server and sync in [SERVER.md](./SERVER.md), and
what changed per release in the [changelog](../CHANGELOG.md).

## Principles

1. **Local-first.** All data lives in SQLite on the user's PC and the app works offline.
   Copies can sync through an optional server.
2. **AI-native, human-approved.** Claude reads mail, Teams, meetings and Business Central
   and *proposes* work. Nothing reaches a project without passing the Inbox, unless the
   user marked the source as trusted.
3. **Dense and technical.** Compact icon sidebar, Inter for text, JetBrains Mono for
   metadata and details. Fonts are bundled.
4. **Never lose state.** Live engines (math, Lua, simulator, devices) only publish values;
   they can't change documents.
5. **Read-only to the physical world by default.** Device tags are read-only until the user
   makes one writable. The backend checks and logs every write.

Windows 10/11, single user, no login. The AI layer is Claude desktop over a local MCP
server; the app itself needs no API key.

## Navigation

| Section | Purpose |
|---|---|
| **Home** | Overview: projects, deadlines, alerts, connections, clock and globe |
| **Projects** | The projects database |
| **Pages** | Notes, on the same database engine |
| **Library** | Components with datasheets, vendor links and prices |
| **Finance** | Accounts and net worth (hidden by default when business features are on) |
| **Planning** | Gantt, Board, Calendar and Tracking |
| **Dashboards** | Canvases with live values, math and controls |
| **Devices** | PLC connections and tags, opened over the current section |
| **Inbox** | Items found by Claude, waiting for review |
| **Profile** | Name, photo, cover and about, with recent activity and pages |
| **Settings** | Theme, appearance, window mode, alerts, server, Claude desktop |

- Arrange mode (the button above Settings) reorders sections and hides them per device.
- **Quick switcher** (Ctrl+K or Ctrl+P): recent pages, sections, dashboards, and pages by
  title or canvas text; creates a page or project from what was typed. `>` lists actions,
  `task <title> in <project>` adds a task.
- The profile stays on this PC. Its name and photo show in *Created by*, *Last edited by* and
  matching Person properties.
- Back and forward: mouse side buttons or Alt + ← / →. Page breadcrumbs are clickable.
- Sections and pages can open in their own window.

## Window modes and look

- **Windowed**: a normal window with the sidebar on the left.
- **Overlay**: a slim always-on-top sidebar docked at the left of the screen. A section
  opens in a panel beside it (60–98 % of the work area), which hides when another
  application gets focus unless pinned.
- Closing hides to the tray; *Quit* in the tray menu exits.
- **Themes**: Light Graphite, Light Cobalt, Dark Graphite, Dark Gold (default), Dark Cobalt.
- **Appearance** (per device): accent, glass, density, page font, page width, motion. Motion
  also follows the system's "reduce motion".
- **Backgrounds** (per device): each section can have the horizon, globe or contours behind
  glass cards, picked in its header. Pages opened from a section use the same one,
  except the contours, which stay on the section.
- **Business features** switch: off is the personal edition, which hides production tracking
  and Business Central.

## Databases

Projects, Pages and the Library share one Notion-style engine: a database has typed
properties, and its rows are pages.

- **Properties**: title, text, number, select, multi-select, status (to-do / in progress /
  complete groups), date (range, time), person, files, checkbox, URL, email, phone, formula,
  relation, rollup, unique ID, button, and created / last edited time and by.
- **Views**: Table, Gallery, List, Feed and Board, each with its own filters, sorting and
  visible properties.
- **Sub-projects**: a project or page can sit under another one of its kind. Table and List nest
  them, with folding; other views name the parent on the card. Deleting a parent keeps what is
  under it. Library parts don't nest.
- **Dependencies**: a project can be blocked by others, set on its page or drawn on the Gantt.
  Two projects can't wait for each other. Dates that clash are marked, never moved.
- **Totals**: sum, average, lowest and highest, earliest and latest, percent complete, and
  counts, under each table column and in every group header.
- **Card colour**: Gallery and Board cards can take the colour of a status, select or
  multi-select property.
- **Grouping**: any view except Board (which has columns) can be grouped by a property, with
  folding groups. Options keep their order, dates group per day, week, month or year, and a page
  with several tags, people or relations shows in each group. New inside a group fills in its
  value, and New group adds an option to the property. Dragging
  a page to another group changes its value; with several tags, only the one it left. Each view remembers its grouping and what is folded.
- **Page lightbox**: cover (upload, link or drawn), icon and properties, then the tabs
  **Canvas** (the block editor) and **Documentation**.
- **Documentation** is a library of the page's files: drop, paste or upload them, sort them
  into categories, search, view as list or cards, and put one on the canvas. Removing an entry
  keeps the stored file, since a File block may show it. Files stay on the PC they were added
  on; a synced copy shows the entry without the file.
- **Templates** per database: built-in starters, or any page saved as one, with its canvas.
- **Automations** per database: delete pages older than N days (asks first, with a count),
  set a property when another one changes, and fill in new pages.

### Projects

Besides Canvas and Documentation, project pages have these tabs:

- **Tasks**: title, status, optional due date, notes.
- **Tracking**: the project's production orders (business features).
- **BOM**: a custom table with parts from the Library and their cost, or the Business Central
  BOM of an item (business features).

**Progress** can follow the work: done tasks and the checkmarks of linked blocks (Progress,
Status bars, to-dos in Text) are pooled into the Progress property. **Production progress**
is a separate bar: finished orders count 100 %, firm planned 0 %, released ones by the
share of routing operations done.

### Sharing

**Share…** on a page (the export button) makes a report from it. It needs no account or
sign-in with another service.

- **PDF**: cover, chosen properties, contents, and the chosen parts (canvas, tasks,
  production, BOM, file list), in the light theme with page numbers. Library prices are left
  out of the BOM unless switched on. Live blocks appear as pictures; Lua, controls, recipes,
  clocks, timers and outlines are left out.
- **Publish** saves the PDF in a folder picked per page and per PC, under the same name every
  time, also after the page is renamed. Each time counts as a revision. A file the page didn't
  publish itself is never replaced without asking.
- **Copy for OneNote** copies the canvas, or the selected blocks, as editable text with tables
  and pictures. It ends with a link to the published file once its address is filled in.
- Pages also export to Markdown, or print as they look on screen.

## Canvas

Pages and dashboards use the same 12-column grid of draggable, resizable blocks.

- Add blocks by double-clicking empty space, typing `/`, or with **+ Add block**. On a page,
  clicking empty space and typing starts a text block.
- Undo and redo, multi-select, and cut, copy and paste between canvases. A lock freezes the
  layout.
- Blocks marked **Don't share** stay out of everything that leaves the app: the shared PDF,
  the copy for OneNote, Markdown and printing. Claude sees them flagged as private.

| Blocks | |
|---|---|
| Content | Text, Page, Database view, Progress, Status bars, Callout, Image, File, 3D model, Link, Divider, Table, Outline |
| Containers | Section (folds), Tabs, Scroll box; containers don't nest |
| Math | Equation, Graph, Slider, Lua |
| Live | Value, Tag table |
| Dashboards only | Simulator, Gauge, Trend, Lamp, Control, Recipes, Clock, Timer |

- **Text** is rich text with Markdown shortcuts, tables, colours and inline equations.
- **Database view** shows Projects, Pages or the Library in any layout, with its own filters,
  sorting and grouping. It starts as a copy of a view and leaves the original alone.
- **Image** takes uploads, links and pasted images, with full screen and annotations.
- **File** shows PDFs, images, text, audio and video. Other types are a card that opens the
  file in its own program.
- **3D model** shows STL, 3MF and STEP files, with the size in mm and an optional slow orbit.
- **Table** cells starting with `=` are expressions over the canvas variables.

### Variables

Sliders, Lua scripts, simulators and device tags publish variables that any block on the
canvas can use. A variable is local to its simulator, scoped to its canvas, or global to all
dashboards; global ones keep their last value. The bus lives in memory.

- **Equation**: LaTeX; `{{name}}` inserts a live value.
- **Graph**: y = f(x), parametric, polar and point / vector series in math.js syntax.
- **Lua**: sandboxed Lua 5.4 with `math`, `string` and `table` only, 16 MB of memory and an
  instruction budget per tick. A script defines `tick(inputs, dt)` and returns a table.

### Simulator

A Simulink-style block diagram inside a dashboard block.

- **Blocks**: sources (Constant, Clock, Step, Ramp, Sine, Pulse, Variable in), math (Gain,
  Sum, Product, Function, Math, Min/Max, Compare, Switch, Lookup table), dynamics
  (Integrator, Derivative, Delay, First-order lag, Transfer function, PID), non-linear
  (Saturation, Rate limiter, Dead zone, Relay, Coulomb & viscous friction), and routing and
  output (Mux, Demux, Goto, From, Subsystem, Scope, Variable out).
- Many parameters can become an input port, as in Simulink.
- Fixed-step Euler or RK4, real-time or as fast as possible. Integrators break feedback
  loops; any other loop is reported as an algebraic loop.
- Scopes open large with a crosshair and PNG or CSV export.
- The diagram is saved; simulation state is not.

## Devices

Each tag becomes the variable `<prefix>_<tag>`, on the dashboards linked to the device or
everywhere.

- **Modbus TCP**: coils, discrete inputs, holding and input registers, with type and
  byte / word order per tag.
- **OPC UA**: browse and pick tags; anonymous or user name; None, Sign, or Sign & encrypt.
- **Serial**: text lines (JSON or `key=value`), or Modbus RTU.
- **Simulator**: try dashboards and controls without a PLC.
- **Tags** can be grouped (by hand, PLC folder or name prefix), coloured and filtered, and
  made writable or read-only together. Writable numbers without limits are marked.
- **Poll on**: this PC, or the server, which also keeps tag history.

### Writing

The Control block is a button (momentary, pulse, set value), a toggle, a setpoint, a number
input or a text spinbox (texts that stand for integers). A write needs a tag marked Writable
and a value within its limits. The app adds these guards:

- **Unlock**: controls are locked until the user unlocks the dashboard, and relock after 10
  minutes without a write. A device can be set to *Always live*; a padlock keeps the lock on
  single tags.
- **Confirm step** and **interlock expression**, per control.
- **E-stop and shutdown tags** always ask first. They are recognised by name or marked by
  hand, and a momentary button acts as a pulse on them.

Controls show the PLC's own value and warn when it doesn't follow. The **Recipes** block
writes a saved set of values: it checks them all, then sends them one by one and stops at the
first refusal. Values already written stay.

The PLC program stays responsible for safety: controls are requests, never E-stops or safety
functions.

## Planning

Gantt, Board and Calendar show all projects by their first Date and Status properties; items
are dragged to reschedule or change status. The calendar also shows tasks with a due date.

**Tracking** (business features) is a watchlist of production order and item numbers. Claude
desktop fetches them read-only from Business Central: status, position in the routing,
quantities, dates, purchase parts, and the linked sales order.

- The position comes from output posted per operation, because the routing status is often
  not maintained. The furthest operation with output counts.
- Snapshots show their age and turn amber after an hour. *Copy refresh request* gives a
  request to paste into Claude; a Claude desktop scheduled task can run the same one.
- An order can be linked to a project from either side.

## Alerts

One list of late work, at most one alert per item:

- **Overdue**: the date has passed and the work isn't complete. Covers pages with a date and
  status, tasks, production orders (due or promised date) and unreviewed Inbox items.
- **At risk**: due soon, not started after its start date, progress trailing the timeline, or
  a production order planned to finish late.

Acknowledged alerts return when they get worse or their date moves; snoozed ones return
later. Alerts show on Home, as a badge in the sidebar (Inbox has one for items to review), in the tray tooltip and as one Windows
notification per change. Thresholds, sources and muted databases are in Settings.

## Home

- Clock, globe, project tiles, deadlines, alerts, recent changes, milestones, a daily
  highlight, and connections (Claude desktop, SolidWorks, CODESYS, devices).
- **Ambient view**: a horizon, pixel globe or contours backdrop with a pinned dashboard, page
  or dashboard group. A group rotates through its dashboards, and waits for 30 seconds after
  the last movement or key press in it.
- **Kiosk**: full screen with a clock, cycling the pinned dashboards or one group.

## Claude desktop and Inbox

- `providence.exe --mcp` is a local MCP server on the same database. Settings → Claude
  desktop connects it, or creates a `.mcpb` extension.
- **Tools**
  - Read: `list_databases`, `list_projects`, `get_project`, `get_page`, `search_pages`,
    `query_database`, `list_inbox_items`, `list_alerts`
  - Write: `create_inbox_item` (deduplicated on `source_ref`), `update_project_property`,
    `append_page_note`, `add_model_to_page` (copies a STEP, STL or 3MF file into the app)
  - Build: `get_build_context` (a page plus the steps for CODESYS or SolidWorks)
  - Business Central: `list_tracking_requests`, `save_tracking_snapshot`,
    `track_production`, `link_tracking_to_project`, `list_bom_requests`, `save_bom`
- **Prompts**: `scan_for_tasks`, `project_briefing`, `refresh_tracking`, `alerts_digest`,
  `codesys_from_page`, `solidworks_from_page`.
- **Building from a page** uses the user's CODESYS and SolidWorks MCP servers next to this
  one. Claude carries the page to them and the result back; the servers don't call each
  other. CODESYS work stops at a project the user reviews: nothing is downloaded to a PLC.
- Claude files findings in the Inbox and changes project properties only when asked.
- **Inbox**: *Add to project* makes a task with the due date, the context and a link to the
  source. *New project* creates one, tracking any order numbers that came with it. Dismissed
  items can be brought back.
- **Auto-accept** per source: items matched to a project go straight to its tasks. Suggested
  projects and unmatched items always wait for review.

## Finance

Balances, not transactions: accounts with periodic check-ins, where loans count against net
worth. Shows net worth, this month, this year, a savings goal, graphs and the check-in
history.

## Later

- Direct Microsoft Graph and Business Central access (needs an app registration and API
  access).
- Global hotkey for the overlay panel.
- Trends from the server's tag history, and writes through the server.
- Syncing files, not only their entries.
- Server-hosted read-only dashboards for a shop-floor screen.
- Implicit plots, and LaTeX in graph legends.
