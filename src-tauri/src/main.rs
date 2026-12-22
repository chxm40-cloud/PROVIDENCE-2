// Prevents an extra console window on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // `providence.exe --mcp`: run as the Claude desktop MCP server over stdio,
    // without any window, tray or single-instance handling.
    // Lenient on purpose: "--mcp", "mcp" and "-- mcp" (hand-edited configs) all count.
    let wants_mcp = |a: String| a.trim().trim_start_matches('-').trim().eq_ignore_ascii_case("mcp");
    if std::env::args().skip(1).any(wants_mcp) {
        std::process::exit(providence_lib::mcp::serve());
    }
    providence_lib::run()
}
