//! Devices in the desktop app: the pollers live in `providence-devices` (shared with the
//! server); here they emit `device-values` to the frontend, which publishes the values on
//! the signal bus. Devices set to poll on the server (edge gateway) aren't polled here:
//! their latest values come from the server instead (`gateway`). Writes to tags the
//! user marked writable go through `write`, and every write is logged.

pub mod gateway;
pub mod write;

#[allow(unused_imports)]
pub use providence_devices::{decode, encode, modbus, opcua, serial, DataType, DeviceConfig, DeviceValues, Tag};

use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, State};

use crate::db::Db;
use crate::error::{AppError, AppResult};
use providence_devices::{polled_on_server, DeviceRecord, Manager};

#[derive(Default)]
pub struct Devices {
    manager: Manager,
    /// Ids of the devices polled on the server, for `gateway`.
    pub(crate) remote: Arc<Mutex<Vec<String>>>,
}

impl Devices {
    /// The connected session of an OPC UA device, if its poller is online.
    pub fn session(&self, id: &str) -> Option<Arc<::opcua::client::Session>> {
        self.manager.session(id)
    }

    /// The open port of a serial device, if its reader / poller is running.
    pub fn link(&self, id: &str) -> Option<Arc<Mutex<serial::Link>>> {
        self.manager.link(id)
    }

    pub fn reload(&self, app: &AppHandle, db: &Db) -> AppResult<usize> {
        let (mut local, mut remote) = (Vec::new(), Vec::new());
        for r in crate::records::list(db, "devices", None)? {
            if polled_on_server(&r.data) {
                remote.push(r.id);
            } else {
                local.push(DeviceRecord { id: r.id, data: r.data });
            }
        }
        *self.remote.lock().unwrap() = remote;
        let app = app.clone();
        let sink: providence_devices::Sink = Arc::new(move |v: DeviceValues| {
            let _ = app.emit("device-values", v);
        });
        let rt = tauri::async_runtime::handle();
        self.manager.reload(local, sink, rt.inner()).map_err(AppError::Io)
    }
}

#[tauri::command]
pub fn devices_reload(app: AppHandle, db: State<'_, Db>, devices: State<'_, Devices>) -> AppResult<usize> {
    devices.reload(&app, &db)
}

/// One-off read for the "Test" button: raw words/bits.
#[tauri::command]
pub async fn modbus_test(host: String, port: u16, unit_id: u8, area: modbus::Area, address: u16, count: u16) -> AppResult<Vec<u16>> {
    tauri::async_runtime::spawn_blocking(move || providence_devices::modbus_test(&host, port, unit_id, area, address, count))
        .await
        .map_err(|e| AppError::Invalid(e.to_string()))?
        .map_err(AppError::Invalid)
}

/// Where PROVIDENCE's own OPC UA certificate is, for the user to find or for the PLC's
/// admin: `<data dir>/pki/own/cert.der`, created on the first secure connection.
#[tauri::command]
pub fn opcua_certificate() -> String {
    opcua::pki_dir().join("own").join("cert.der").to_string_lossy().into_owned()
}

/// Browse one level of a server's address space (Objects folder when `node` is empty).
#[tauri::command]
pub async fn opcua_browse(endpoint: String, username: Option<String>, password: Option<String>, security: Option<opcua::Security>, node: Option<String>) -> AppResult<Vec<opcua::BrowseItem>> {
    let conn = opcua::connect(&endpoint, username.as_deref().unwrap_or(""), password.as_deref().unwrap_or(""), security.unwrap_or_default(), std::time::Duration::from_secs(10))
        .await
        .map_err(AppError::Invalid)?;
    let res = opcua::browse(&conn.session, node.as_deref()).await;
    conn.close().await;
    res.map_err(AppError::Invalid)
}

/// The serial ports on this machine, USB ones first.
#[tauri::command]
pub fn serial_ports() -> Vec<serial::PortInfo> {
    serial::serial_ports()
}
