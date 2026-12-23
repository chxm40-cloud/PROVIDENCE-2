# Changelog

## Unreleased

- **Group a view by a property**: Projects, Pages and the Library group their Table, Gallery,
  List and Feed views by status, tag, person, date and more. Groups fold, and New inside one
  fills in its value, and **New group** adds an option. Dashboards group by tag, by pinned or by the month they were made.
- **Database view block**: put Projects, Pages or the Library on a page or dashboard, with its
  own layout, filters and grouping. Shared PDFs and exports show it as a table.
- **Dependencies**: mark a project as blocked by another, on its page or by dragging between
  bars on the Gantt. Arrows show the links, in red when a project starts before the one it
  waits for ends.
- **Sub-projects**: put a project under another one. Tables and lists show them nested and
  foldable, and a project page lists its own. Pages nest the same way, and Claude sees both.
- **Drag between groups**: drop a card or row in another group to change its value.
- **Totals**: a sum, average, count or other figure under each table column and in every
  group header.
- **Card colour**: tint Gallery and Board cards by status, priority or another option
  (Properties → Card colour).
- **Share a page** (Share or export → Share…) as one PDF: a cover with the properties you
  pick, the canvas, tasks, production, BOM and file list, with page numbers and a revision.
- **Publish to a folder**, for example one that OneDrive syncs with SharePoint. Publishing
  again updates the same file and counts the revision up.
- **Copy for OneNote**: a page or the selected blocks as editable text, tables and pictures,
  ending with a link to the published report.
- **Don't share**: mark blocks as private to keep them out of every PDF, export and copy.
- **Backgrounds in every section**: the horizon or the globe behind glass cards, not only on
  Home. Pages opened from a section take its background too. New **Contours** background, for
  sections only: a faint topographic map with survey marks.
- **Dashboard groups**: name a set of dashboards, put it on Home and it rotates through them,
  or play it full screen. It waits while you use the dashboard on screen.
- **Inbox badge** in the sidebar with the number of items to review.
- Fixed: *Change cover* disappeared when you pointed at it on pages with an icon.
- **Build from a page**: the Claude button on a page copies a request for a CODESYS program or
  a SolidWorks part. Claude reads the page, now with its tables, sections and tabs, and works
  through the CODESYS or SolidWorks MCP server.
- **3D models from Claude**: Claude can put a STEP, STL or 3MF export on a page, and updates it
  when the same file is exported again.
- **Home → Connections** shows CODESYS next to SolidWorks, with the open project and whether
  Claude's MCP server for it is running.

## 1.1.0 (2026-12-22)

### Projects and pages
- **Pages**: a section for notes, next to Projects.
- **Tabs**: every page has Canvas (the block editor) and Documentation; projects add Tasks,
  Tracking and BOM.
- **Documentation**: a small library for a page's files, with categories, previews and search.
- **Tasks**: due dates, notes and To do / In progress / Done, reordered by dragging. Done
  tasks drive the project's Progress, and tasks with a date show on the Planning calendar,
  under Deadlines on Home and in the alerts.
- **BOM**: your own table per project, or the Business Central BOM of its item, fetched by
  Claude.
- **Library**: components with datasheets, vendor links, prices and stock. A project's BOM
  can add parts from it and sums their cost.
- **Database views**: List, Feed and Board join Table and Gallery.
- **Database automations**: delete old pages, set a property when another changes, fill in
  new pages.
- **Templates**: start a page from a built-in or saved template.
- **Page card**: new design, and you choose which properties it shows.
- **Covers**: twelve drawn covers that follow the theme and accent.
- **Export a page** to PDF or Markdown.
- Deleting a page, project or dashboard asks first.

### Canvas
- **Adding blocks**: double-click empty space, type `/` or use **+ Add block**. On a page,
  click empty space and start typing. This replaces the block ribbon.
- **New blocks**: File (shows PDFs, images, text, audio and video; other files open in their
  own program), Table (with formulas), Outline, 3D model (STL, 3MF, STEP), and the containers
  Section, Tabs and Scroll box.
- **Text**: `/` menu with headings, lists, tables, quotes and code; text and background
  colours; inline equations (`/equation`, Ctrl+Shift+E or `$$…$$`). Blocks grow with their
  text. The Formula block is now called Equation.
- **Images**: paste from the clipboard, view full screen, draw arrows, shapes and labels.
- **Editing**: undo and redo, select several blocks, and cut, copy and paste between
  canvases.
- **Graphs**: parametric, polar and point / vector series, equal axes, π or degree labels
  and a Unit circle preset.
- Pages offer page blocks only; live and control blocks stay on dashboards.
- Only graphs and the simulator hold the page still while you scroll over them.

### Simulator
- Right-angle wires with branches, draggable segments and named signals.
- Subsystems (Ctrl+G), Mux / Demux and Coulomb & viscous friction. Scopes, Sum, Product, Fcn
  and Min/Max take more inputs.
- Resizable blocks with Simulink-like shapes, a colour per scope trace, and run / pause from
  the scope.
- The Motion profile block is now a subsystem of basic blocks; saved diagrams are converted.

### Devices
- **Writing to PLC tags** from the new Control block: buttons, toggles, setpoints, number
  inputs and text spinboxes. Tags are read-only until you make them writable, with optional
  limits; controls have an unlock, confirmation and interlocks, and every write is logged.
- **Always live controls**: a device can skip the unlock, with a padlock to keep it per tag.
- **E-stop and shutdown tags** always ask before a write. They're recognised by name, and you
  can switch the question on or off per tag.
- **Recipes** block: save sets of tag values, compare them with the PLC and write one in one
  go.
- **Devices in the sidebar**: opens over the dashboard you're on.
- **Tag groups and colours**, a filter, write access for several tags at once, and a marker on
  writable numbers without limits.
- **Serial devices**: text lines from microcontrollers, and Modbus RTU.
- **OPC UA security**: Sign, or Sign & encrypt.

### Server and sync
- **`providence-server`** for Linux, a Raspberry Pi or a Windows PC: offline-first sync
  between desktops, with daily backups.
- **Edge gateway**: the server can poll devices around the clock and keep 90 days of tag
  history.

### Claude and Inbox
- Accepted Inbox items become tasks on the project, with a link to the source.
- **Auto-accept** for sources you trust.
- Claude can read the late-work alerts and write a digest.
- **Business Central companies** are a setting instead of built in.

### Home and navigation
- **Ambient Home**: Earth at sunrise (or the pixel globe) behind glass cards, with a pinned
  dashboard or page. **Kiosk mode** cycles your pinned dashboards full screen.
- Home shows Recent changes, Milestones and a daily Highlight.
- **Quick switcher** (Ctrl+K): jump anywhere, search page text, run actions with `>`, add a
  task with `task …`.
- Back and forward (mouse side buttons, Alt + ← / →), clickable breadcrumbs, full screen
  pages, and sections or pages in their own window.
- **Sidebar**: reorder sections and hide the ones you don't use. The Canvas section is now
  called Dashboards, and Inbox moved below Search.
- **Profile**: your name, photo and recent activity, shown wherever your name appears. Kept on
  this PC, not synced.
- **Appearance**: accent, glass, density, page font and width, and motion. New Dark · Cobalt
  theme; the window and tray icon follow the theme.
- **Personal edition**: switch off Business features to hide production tracking and
  Business Central.
- **Finance**: accounts, balance check-ins, net worth and a savings goal. All local.
- Start with Windows, and drawings with one-click starters where something is empty.

### Fixes
- Dragging in the Windows app no longer shows a "not allowed" cursor.
- Arrow keys while typing no longer switch to another page.
- A page's cover no longer paints over the next page you open.
- A block dragged inside a page can't land on the dashboard behind it.
- The Change cover buttons no longer vanish when you point at them.
- Empty Person, Files, Relation and Rollup properties no longer crash.

## 1.0.0 (2026-12-11)

The first release of PROVIDENCE: a local-first, AI-native place to document, track and
coordinate projects, with Claude desktop as a built-in collaborator.

### Shell
- Windowed and overlay (sidebar + panel) modes, four themes, tray icon, single instance.
- Ctrl+scroll app zoom.
- Late-work alerts: overdue and at-risk projects, tasks, production orders and Inbox
  items, with Windows notifications, snooze and acknowledge.

### Home
- Pixel globe with UTC clock, live stats, upcoming deadlines and SolidWorks status.

### Projects
- Notion-style database: table and gallery views, every property type, project lightbox.
- Page canvas with draggable blocks.
- Link tracked production orders to a project; production progress bar; checkmarks
  drive the Progress property.

### Planning
- Gantt, Board and Calendar views across all projects.
- Production tracking from Business Central through Claude desktop: routing position,
  purchase parts, Production/Purchase filter, drawing status, component tree, remembered
  BC company per number, "Link to project".

### Canvas and dashboards
- Dashboards overview with tags, pinning and an icon picker (emoji, icons, SVG).
- Math blocks: LaTeX, graphs, sliders and sandboxed Lua scripts.
- Live blocks: value, gauge (dial, bar, tank, digital, sparkline), trend, lamp, clock,
  timer and tags.
- Read-only PLC devices over Modbus TCP and OPC UA, with global and device variables.
- Simulink-style block simulator: block picker, Goto/From tags, parameter ports,
  multi-select, resizable scopes with PNG/CSV export, Motion profile block.

### Claude desktop
- Local MCP server (`providence.exe --mcp`) and one-click `.mcpb` extension install.
- Tools to read and update projects, append page notes, search pages, file Inbox
  items and store Business Central tracking snapshots.
- Inbox: items Claude finds, reviewed and accepted into projects or dismissed.

### Stability
- Error boundaries per section, block and window: a crash shows a message, not a blank window.
- Field-level writes, so edits in the app no longer overwrite changes Claude just made.
- Database copies before every schema update and on every launch; a database from a
  newer version is refused instead of written to.
- Startup errors and crashes show a message and leave `%TEMP%\providence-crash.log`.
