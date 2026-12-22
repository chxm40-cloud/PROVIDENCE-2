mod alerts;
mod app_icon;
mod assets;
mod commands;
pub use providence_core::db;
mod devices;
pub use providence_core::error;
mod lua;
pub use providence_core::mcp;
mod mcp_setup;
pub use providence_core::records;
pub use providence_core::settings;
mod share;
pub use providence_core::sync;
mod sync_client;
mod system;
mod tray;
mod windows;

use tauri::{Manager, RunEvent};

/// Show an error the user can read (the release build has no console), then quit.
fn fatal(msg: &str) -> ! {
    eprintln!("{msg}");
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK};
        let wide = |s: &str| s.encode_utf16().chain(std::iter::once(0)).collect::<Vec<u16>>();
        let (text, caption) = (wide(msg), wide("PROVIDENCE"));
        unsafe { MessageBoxW(std::ptr::null_mut(), text.as_ptr(), caption.as_ptr(), MB_OK | MB_ICONERROR) };
    }
    std::process::exit(1)
}

/// Release builds abort on panic, which would close the app without a word. Leave a log
/// in the temp folder and tell the user where it is.
fn install_panic_hook() {
    std::panic::set_hook(Box::new(|info| {
        let log = std::env::temp_dir().join("providence-crash.log");
        let text = format!("{info}\n\n{}", std::backtrace::Backtrace::force_capture());
        let _ = std::fs::write(&log, &text);
        fatal(&format!("PROVIDENCE stopped after an internal error:\n\n{info}\n\nDetails: {}", log.display()));
    }));
}

pub fn run() {
    install_panic_hook();
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            // A second launch just brings the running instance forward.
            let _ = windows::show_current(app);
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--autostart"]),
        ))
        .manage(windows::Overlay::default())
        .manage(lua::LuaEngines::default())
        .manage(system::SystemProbe::default())
        .manage(devices::Devices::default())
        .manage(app_icon::AppIcon::default())
        .manage(sync_client::SyncClient::default())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            let database = match db::Db::open(&dir) {
                Ok(d) => d,
                Err(e) => fatal(&format!("PROVIDENCE could not open its database in\n{}\n\n{e}", dir.display())),
            };
            // One rolling copy per launch: a bad write or a bug costs at most one session.
            if let Err(e) = database.backup_to(&dir.join("providence.last-start.db")) {
                eprintln!("PROVIDENCE: startup backup failed: {e}");
            }
            let loaded = settings::load(&database)?;
            let mode = loaded.window_mode;
            // Keep the login item in step with the setting (e.g. after the exe moved).
            if loaded.start_on_login {
                commands::apply_autostart(app.handle(), true);
            }
            app.manage(database);
            devices::opcua::set_pki_dir(dir.join("pki"));
            let _ = app.state::<devices::Devices>().reload(app.handle(), &app.state::<db::Db>());
            sync_client::SyncClient::start(app.handle());
            devices::gateway::start(app.handle());
            tray::init(app.handle())?;
            app_icon::apply(app.handle(), &loaded.theme);
            windows::apply_mode(app.handle(), mode)?;
            Ok(())
        })
        .on_window_event(windows::on_window_event)
        .invoke_handler(tauri::generate_handler![
            commands::get_settings,
            commands::set_setting,
            commands::set_window_mode,
            commands::get_overlay_state,
            commands::overlay_navigate,
            commands::overlay_hide,
            commands::open_window,
            commands::records_list,
            commands::record_upsert,
            commands::record_patch,
            commands::record_delete,
            commands::lua_tick,
            commands::lua_reset,
            commands::system_status,
            commands::data_version,
            mcp_setup::mcp_status,
            mcp_setup::mcp_install,
            mcp_setup::mcp_uninstall,
            mcp_setup::mcp_install_extension,
            devices::devices_reload,
            devices::modbus_test,
            devices::opcua_browse,
            devices::opcua_certificate,
            devices::serial_ports,
            devices::write::device_write,
            devices::write::device_write_log,
            assets::asset_save,
            assets::asset_open,
            share::share_folder,
            share::share_pick_folder,
            share::share_publish,
            share::share_save_pdf,
            share::share_reveal,
            share::share_clipboard,
            alerts::alerts_report,
            sync_client::server_config,
            sync_client::server_config_set,
            sync_client::server_test,
            sync_client::sync_now,
            sync_client::sync_status,
        ])
        .build(tauri::generate_context!())
        .unwrap_or_else(|e| fatal(&format!("PROVIDENCE could not start:\n\n{e}")));

    app.run(|_app, event| {
        // Keep running in the tray when every window is gone (e.g. while switching
        // modes). Only an explicit exit code (tray → Quit) ends the process.
        if let RunEvent::ExitRequested { api, code, .. } = event {
            if code.is_none() {
                api.prevent_exit();
            }
        }
    });
}
