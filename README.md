# PROVIDENCE

A local-first, AI-native app to document, track and coordinate projects, with Claude
desktop as a built-in collaborator. Windows desktop app (Tauri 2 + React), plus an
optional headless server for sync on Linux, a Raspberry Pi or a Windows PC.

- [Spec](docs/SPEC.md): what PROVIDENCE does, area by area
- [Architecture](docs/ARCHITECTURE.md): how it's put together
- [Server and sync](docs/SERVER.md): `providence-server`, Raspberry Pi and Windows PC setup, sync model
- [Changelog](CHANGELOG.md): what changed per release

## Development

Prerequisites: [Rust](https://rustup.rs), Node 22+, pnpm, and the
[Tauri prerequisites for Windows](https://v2.tauri.app/start/prerequisites/) (WebView2,
MSVC build tools).

```sh
pnpm install
pnpm tauri dev      # run the desktop app
pnpm dev            # frontend only, in a browser (data falls back to localStorage)
pnpm build          # type-check and build the frontend
pnpm tauri build    # Windows installer (MSI + NSIS)
cd src-tauri && cargo test                  # desktop backend tests
cd crates/providence-core && cargo test     # shared core: database, MCP tools, sync
cd crates/providence-server && cargo test   # server API
```

Claude desktop connects through the local MCP server (`providence.exe --mcp`); set it up
from Settings → Claude desktop.
