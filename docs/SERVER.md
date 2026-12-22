# Headless server

`providence-server` is PROVIDENCE without windows: the shared database that desktop apps
sync with. It runs on any Linux machine, including a Raspberry Pi 4 (64-bit Raspberry Pi
OS Lite), or on a Windows PC as a Windows service. The desktop app stays on Windows.

## Sync model (offline-first)

Every copy (each desktop app and the server) keeps its own SQLite file. Triggers log
every changed record in `sync_log` (migration 10). A client pushes everything logged
since its last push, then pulls everything the server logged since its last pull.
Rows are merged per record: the newer `updated_at` wins (then the higher `rev`), and
deletes travel as soft deletes. Files (images, models, documents) are not synced, only the
records that point to them. Cursors live in `sync_state`, keyed per server.

Known limit for now: two edits to the same record keep only the newest one (no field
merge). Page numbers (`PRJ-4`) are handed out per copy, so two offline copies can give
out the same number; when that syncs, the page created later gets the next free number
on every copy.

## Desktop client

`src-tauri/src/sync_client.rs`: address, token and the on/off switch live in this
copy's `sync_state` (never synced). A background thread runs `sync_with` every 30 s
while enabled; merged rows bump `sync::generation()`, which `data_version` adds in so the
UI reloads. Changing the address resets the cursors (a full exchange with the new
server). Live test: `PROVIDENCE_TEST_SERVER=… PROVIDENCE_TEST_TOKEN=… cargo test --
--ignored live_server` in `src-tauri`.

## API

JSON under `/api`, with `Authorization: Bearer <token>` except for `/api/health`. The
endpoints are listed at the top of `crates/providence-server/src/lib.rs`.

## Raspberry Pi setup

1. **Flash** Raspberry Pi OS Lite (64-bit) with Raspberry Pi Imager. In its settings,
   set a hostname (e.g. `providence`), a user, and enable SSH. A USB3 SSD is better than
   an SD card for a database that writes all day.
2. **Get the binary**: from the latest CI run on GitHub (Actions → CI → artifact
   `providence-server-linux-aarch64`), or [build it yourself](#building-from-source). The artifact holds
   the binary, `install.sh` and the systemd unit.
3. **Copy and install**:
   ```sh
   scp -r providence-server-linux-aarch64 <user>@providence.local:
   ssh <user>@providence.local
   cd providence-server-linux-aarch64 && sudo ./install.sh
   ```
   The script creates a `providence` system user, keeps data in `/var/lib/providence`,
   starts the service on boot and prints the URL and access token. Run it again to
   update.
4. **Check**: open `http://providence.local:7741/api/health` from your PC.
5. **Connect the app**: Settings → Server. Enter the address (`providence.local:7741`)
   and the token, click *Test connection*, then turn the switch on. The app syncs every
   30 seconds and on *Sync now*; it keeps working offline and catches up later. The
   first sync sends everything this copy has, so on a second PC it merges both.

Handy commands on the Pi:

```sh
journalctl -u providence-server -f                    # logs
sudo systemctl restart providence-server              # restart
sudo -u providence providence-server token --data /var/lib/providence        # show token
sudo -u providence providence-server token --new --data /var/lib/providence  # new token, then restart
```

Backups: one snapshot per weekday in `/var/lib/providence/backups`
(`providence-mon.db` … `providence-sun.db`), so the last seven days are kept.

Remote access: keep it on the LAN, or use Tailscale. Don't forward port 7741 on the
router; the API is plain HTTP.

## Windows PC setup

A spare Windows PC works as well as a Pi, and runs the server as a normal Windows
service (no window, starts with Windows, restarts itself if it stops).

1. **Get it**: from the latest CI run (Actions → CI → artifact
   `providence-server-windows-x86_64`). Unzip it anywhere on the server PC.
2. **Install**: double-click `install.cmd` and allow the administrator prompt. It copies
   the program to `C:\Program Files\Providence Server`, keeps the data in
   `C:\ProgramData\Providence` (readable by administrators only), registers the
   `ProvidenceServer` service (automatic start, restart on failure), opens TCP 7741 in
   the firewall for private and domain networks, sets the PC to never sleep on mains
   power, and prints the address and token. Run it again to update.
3. **Network**: the PC's network must be *Private* (Settings → Network → properties),
   otherwise the firewall rule doesn't apply and other PCs can't connect.
4. **Connect the app**: as for the Pi, Settings → Server with `http://<pc-name or IP>:7741`.

Useful: Services (`services.msc`) → *PROVIDENCE Server* to stop / start; the log is
`C:\ProgramData\Providence\server.log`, backups are in `C:\ProgramData\Providence\backups`.
`uninstall.cmd` removes the service and keeps the data. The desktop app can run on the
same PC: it keeps its own data in `%APPDATA%` and syncs with the local server like any
other copy.

## Edge gateway (device polling on the server)

In the app, a device's *Poll on* can be **This PC** (default) or **Server (gateway)**.
Server devices are polled by `providence-server` with the same code as the app
(`crates/providence-devices`: Modbus TCP, OPC UA, serial / Modbus RTU), so polling and
history keep running while every PC is off.

- The server reads the device list from its synced copy every 5 s, so an edit on a PC
  reaches it after a sync (the app syncs right away when a server device changes).
- Host names, IP addresses and serial ports are the **server's**: an RS485 adapter is
  plugged into the server (`/dev/ttyUSB0` on the Pi, `COM3` on a Windows PC). On Linux the
  service user is in the `dialout` group for that.
- The desktop apps don't connect to server devices; they read the latest values from
  `GET /api/devices/values` once a second, so dashboards, formulas and alerts work as before.
- **History** goes to `history.db` next to the database (not synced): a point when a value
  changes, and once a minute while it doesn't. Kept 90 days
  (`PROVIDENCE_HISTORY_DAYS` to change). `GET /api/history?device=&tag=&from=&to=&points=`
  returns `[ms, value]` pairs, averaged into `points` buckets (default 500) for long ranges.
- Known limit for now: dashboard writes to a server device are sent from the PC, so they
  work for Modbus TCP devices the PC can reach, not for OPC UA or serial ones on the server.

## Building from source

```sh
cd crates/providence-server
cargo build --release                                  # this machine
# Raspberry Pi (aarch64), from Ubuntu/Debian:
sudo apt install gcc-aarch64-linux-gnu
rustup target add aarch64-unknown-linux-gnu
CARGO_TARGET_AARCH64_UNKNOWN_LINUX_GNU_LINKER=aarch64-linux-gnu-gcc \
CC_aarch64_unknown_linux_gnu=aarch64-linux-gnu-gcc \
cargo build --release --target aarch64-unknown-linux-gnu
```

Run locally: `cargo run -- --data ./data --bind 127.0.0.1:7741`.

Windows: `cargo build --release` on Windows (CI does this in the `build` job). To check it
compiles from Linux: `sudo apt install gcc-mingw-w64-x86-64`, `rustup target add
x86_64-pc-windows-gnu`, then `CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER=x86_64-w64-mingw32-gcc
cargo build --target x86_64-pc-windows-gnu`.
