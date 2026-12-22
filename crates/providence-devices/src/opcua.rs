//! OPC UA client for devices (e.g. the CODESYS OPC UA server on a WAGO PFC).
//!
//! Connects anonymously or with a username and password, with security mode None or,
//! per device, signed or signed and encrypted (Basic256Sha256 and friends). For the
//! secure modes PROVIDENCE has its own certificate in `<data dir>/pki/own`, which the PLC
//! has to trust once. Tags the user marked writable can be written (see `write`).
//! A device polls its tags with one Read request per cycle (simple, predictable, and the
//! same shape as the Modbus poller), and the Devices tab browses the address space so
//! tags can be picked by name instead of typing node ids.

use opcua::client::{Client, ClientBuilder, IdentityToken, Session};
use opcua::types::{
    AttributeId, BrowseDescription, BrowseDirection, BrowseResultMask, DataValue, MessageSecurityMode, NodeClass,
    NodeClassMask, NodeId, NumericRange, QualifiedName, ReadValueId, ReferenceTypeId, TimestampsToReturn, UserTokenType,
    Variant, WriteValue,
};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::str::FromStr;
use std::path::PathBuf;
use std::sync::{Arc, OnceLock};
use std::time::Duration;

/// Where the client keeps its certificate and the servers' certificates. Set once at
/// start-up to a folder in the app's data dir, so a PLC's trust in PROVIDENCE survives
/// restarts; tests and the browse command fall back to the temp dir.
static PKI_DIR: OnceLock<PathBuf> = OnceLock::new();

pub fn set_pki_dir(dir: PathBuf) {
    let _ = PKI_DIR.set(dir);
}

pub fn pki_dir() -> PathBuf {
    PKI_DIR.get().cloned().unwrap_or_else(|| std::env::temp_dir().join("providence-pki"))
}

/// Message security of the connection.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Security {
    /// Plain text: simplest, and what most CODESYS projects allow out of the box.
    #[default]
    None,
    /// Messages are signed (tamper-proof) but readable.
    Sign,
    /// Messages are signed and encrypted, including the password.
    SignEncrypt,
}

impl Security {
    fn mode(self) -> MessageSecurityMode {
        match self {
            Security::None => MessageSecurityMode::None,
            Security::Sign => MessageSecurityMode::Sign,
            Security::SignEncrypt => MessageSecurityMode::SignAndEncrypt,
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpcTag {
    pub id: String,
    pub node_id: String,
    #[serde(default)]
    pub scale: Option<f64>,
    #[serde(default)]
    pub offset: Option<f64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpcConfig {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub endpoint: String,
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub password: String,
    #[serde(default)]
    pub security: Security,
    #[serde(default = "super::default_poll")]
    pub poll_ms: u64,
    #[serde(default = "super::default_timeout")]
    pub timeout_ms: u64,
    #[serde(default)]
    pub tags: Vec<OpcTag>,
}

/// A connected session; dropping it ends the session's event loop.
pub struct Conn {
    pub session: Arc<Session>,
    handle: tokio::task::JoinHandle<opcua::types::StatusCode>,
}

impl Drop for Conn {
    fn drop(&mut self) {
        self.handle.abort();
    }
}

impl Conn {
    pub async fn close(self) {
        let _ = tokio::time::timeout(Duration::from_secs(2), self.session.disconnect()).await;
    }
}

fn client(timeout: Duration, security: Security) -> Result<Client, String> {
    ClientBuilder::new()
        .application_name("PROVIDENCE")
        .application_uri("urn:providence:client")
        .product_uri("urn:providence")
        // Security mode None needs no client certificate. The secure modes create one on
        // first use (self-signed, kept in the PKI dir) for the PLC to trust.
        .create_sample_keypair(security != Security::None)
        // PLCs ship self-signed certificates; accept the server's as presented.
        .trust_server_certs(true)
        .verify_server_certs(false)
        .pki_dir(pki_dir())
        .session_retry_limit(0)
        .request_timeout(timeout)
        .session_timeout(60_000)
        .client()
        .map_err(|e| e.join("; "))
}

/// Connect with the given security mode. The endpoint url is used as given, so a server
/// that advertises a hostname this PC can't resolve (common on PLCs) still works.
pub async fn connect(endpoint: &str, username: &str, password: &str, security: Security, timeout: Duration) -> Result<Conn, String> {
    let url = normalize(endpoint)?;
    let mut c = client(timeout, security)?;
    let want = if username.trim().is_empty() { UserTokenType::Anonymous } else { UserTokenType::UserName };
    // Ask the server for its endpoints so we use its own user token policy ids, then
    // keep the url we were given (PLCs often advertise a hostname this PC can't resolve).
    let endpoints = tokio::time::timeout(timeout + Duration::from_secs(1), c.get_server_endpoints_from_url(url.as_str()))
        .await
        .map_err(|_| format!("no answer from {url} within {} s", (timeout.as_millis() + 1000) / 1000))?
        .map_err(|e| explain(&e.to_string()))?;
    let mut ep = pick_endpoint(endpoints, security)?;
    let offers = ep.user_identity_tokens.as_ref().is_some_and(|t| t.iter().any(|p| p.token_type == want));
    if !offers {
        return Err(if want == UserTokenType::Anonymous {
            "the server does not allow anonymous access · enter a username and password".into()
        } else {
            "the server does not accept username/password on this endpoint".into()
        });
    }
    ep.endpoint_url = url.as_str().into();
    let token = if want == UserTokenType::Anonymous { IdentityToken::Anonymous } else { IdentityToken::new_user_name(username.trim(), password) };
    let (session, event_loop) = c.connect_to_endpoint_directly(ep, token).map_err(|e| e.to_string())?;
    let handle = event_loop.spawn();
    let ok = tokio::time::timeout(timeout + Duration::from_secs(1), session.wait_for_connection()).await;
    match ok {
        Ok(true) => Ok(Conn { session, handle }),
        Ok(false) => {
            let status = handle.await.map(|s| s.to_string()).unwrap_or_else(|e| e.to_string());
            Err(explain(&status))
        }
        Err(_) => {
            handle.abort();
            Err(format!("no answer from {url} within {} s", (timeout.as_millis() + 1000) / 1000))
        }
    }
}

/// The server's endpoint for this security mode; with several policies, the strongest
/// one (highest security level) this client supports.
fn pick_endpoint(endpoints: Vec<opcua::types::EndpointDescription>, security: Security) -> Result<opcua::types::EndpointDescription, String> {
    const SUPPORTED: &[&str] = &["Basic256Sha256", "Aes128_Sha256_RsaOaep", "Aes256_Sha256_RsaPss", "Basic256", "Basic128Rsa15"];
    let mode = security.mode();
    endpoints
        .into_iter()
        .filter(|e| e.security_mode == mode)
        .filter(|e| security == Security::None || SUPPORTED.iter().any(|p| e.security_policy_uri.as_ref().ends_with(&format!("#{p}"))))
        .max_by_key(|e| e.security_level)
        .ok_or_else(|| match security {
            Security::None => "the server does not offer security mode None · enable \"None\" in its OPC UA security settings, or pick Sign / Sign & encrypt".into(),
            Security::Sign => "the server does not offer signed connections · pick another security mode".into(),
            Security::SignEncrypt => "the server does not offer encrypted connections · pick another security mode".into(),
        })
}

fn explain(status: &str) -> String {
    let hint = if status.contains("BadCertificateUntrusted") || status.contains("BadSecurityChecksFailed") || status.contains("BadCertificate") {
        " · the PLC does not trust PROVIDENCE's certificate yet: trust it in the PLC's certificate store (CODESYS: Security Screen → Devices → Quarantined), then reconnect"
    } else if status.contains("BadIdentityTokenRejected") || status.contains("BadUserAccessDenied") || status.contains("BadIdentityTokenInvalid") {
        " · the server wants a login (username/password)"
    } else if status.contains("BadSecurityPolicyRejected") || status.contains("BadSecurityModeRejected") {
        " · the server does not allow security mode None"
    } else if status.contains("BadCommunicationError") || status.contains("BadConnectionRejected") || status.contains("BadNotConnected") {
        " · check the IP address, port 4840 and that OPC UA is enabled"
    } else {
        ""
    };
    format!("{status}{hint}")
}

/// Accept "192.168.1.10", "192.168.1.10:4840" or a full opc.tcp:// url.
pub fn normalize(endpoint: &str) -> Result<String, String> {
    let e = endpoint.trim().trim_end_matches('/');
    if e.is_empty() {
        return Err("no endpoint".into());
    }
    let e = if e.starts_with("opc.tcp://") { e.to_string() } else { format!("opc.tcp://{e}") };
    let host = &e["opc.tcp://".len()..];
    let hostport = host.split('/').next().unwrap_or("");
    Ok(if hostport.contains(':') { e } else { e.replacen(hostport, &format!("{hostport}:4840"), 1) })
}

pub fn parse_node(s: &str) -> Result<NodeId, String> {
    NodeId::from_str(s.trim()).map_err(|_| format!("not a node id: {s}"))
}

pub fn to_f64(v: &Variant) -> Option<f64> {
    match v {
        Variant::Boolean(b) => Some(*b as u8 as f64),
        other => other.as_f64(),
    }
}

fn value(dv: &DataValue) -> Result<f64, String> {
    if let Some(s) = dv.status {
        if s.is_bad() {
            return Err(s.to_string());
        }
    }
    match &dv.value {
        Some(v) => to_f64(v).ok_or_else(|| "not a number".into()),
        None => Err("no value".into()),
    }
}

/// Read all tags once. Tags that fail individually are left out (and reported) rather
/// than failing the whole poll, so one typo does not blank a dashboard.
pub async fn poll(session: &Session, tags: &[OpcTag]) -> Result<(HashMap<String, f64>, Vec<String>), String> {
    let mut ids = Vec::new();
    let mut bad = Vec::new();
    for t in tags {
        match parse_node(&t.node_id) {
            Ok(n) => ids.push((t, ReadValueId::from(n))),
            Err(e) => bad.push(e),
        }
    }
    if ids.is_empty() {
        return Ok((HashMap::new(), bad));
    }
    let req: Vec<ReadValueId> = ids.iter().map(|(_, r)| r.clone()).collect();
    let res = session.read(&req, TimestampsToReturn::Neither, 0.0).await.map_err(|e| e.to_string())?;
    let mut values = HashMap::new();
    for ((t, _), dv) in ids.iter().zip(res.iter()) {
        match value(dv) {
            Ok(v) => {
                values.insert(t.id.clone(), v * t.scale.unwrap_or(1.0) + t.offset.unwrap_or(0.0));
            }
            Err(e) => bad.push(format!("{}: {e}", t.node_id)),
        }
    }
    Ok((values, bad))
}

/// The variant `x` would be as the same type as `like` (the node's current value), so
/// a REAL gets a Float, an INT an Int16 and a BOOL a Boolean.
pub fn to_variant(like: &Variant, x: f64) -> Result<Variant, String> {
    if !x.is_finite() {
        return Err("not a number".into());
    }
    fn int<T: TryFrom<i128>>(x: f64, ty: &str) -> Result<T, String> {
        let r = x.round();
        if r.abs() > 1e20 {
            return Err(format!("{x} is out of range for {ty}"));
        }
        T::try_from(r as i128).map_err(|_| format!("{x} is out of range for {ty}"))
    }
    Ok(match like {
        Variant::Boolean(_) => Variant::Boolean(x != 0.0),
        Variant::SByte(_) => Variant::SByte(int(x, "SINT")?),
        Variant::Byte(_) => Variant::Byte(int(x, "USINT")?),
        Variant::Int16(_) => Variant::Int16(int(x, "INT")?),
        Variant::UInt16(_) => Variant::UInt16(int(x, "UINT")?),
        Variant::Int32(_) => Variant::Int32(int(x, "DINT")?),
        Variant::UInt32(_) => Variant::UInt32(int(x, "UDINT")?),
        Variant::Int64(_) => Variant::Int64(int(x, "LINT")?),
        Variant::UInt64(_) => Variant::UInt64(int(x, "ULINT")?),
        Variant::Float(_) => {
            if x.abs() > f32::MAX as f64 {
                return Err(format!("{x} is out of range for REAL"));
            }
            Variant::Float(x as f32)
        }
        Variant::Double(_) => Variant::Double(x),
        Variant::Empty => return Err("the tag has no value yet, so its type is unknown".into()),
        _ => return Err("only numbers and booleans can be written, and this tag holds text or a structure".into()),
    })
}

/// Write `value` (in display units: scale and offset are undone) to one node, as the
/// node's own data type. Returns the raw value that was sent.
pub async fn write(session: &Session, node_id: &str, value: f64, scale: Option<f64>, offset: Option<f64>) -> Result<f64, String> {
    let node = parse_node(node_id)?;
    let scale = scale.unwrap_or(1.0);
    if scale == 0.0 {
        return Err("the tag's scale is 0, so the raw value can't be worked out".into());
    }
    let raw = (value - offset.unwrap_or(0.0)) / scale;
    let cur = session.read(&[ReadValueId::from(node.clone())], TimestampsToReturn::Neither, 0.0).await.map_err(|e| explain(&e.to_string()))?;
    let cur = cur.into_iter().next().ok_or("no answer to the read")?;
    if let Some(s) = cur.status {
        if s.is_bad() {
            return Err(explain_write(&s.to_string()));
        }
    }
    let variant = to_variant(cur.value.as_ref().unwrap_or(&Variant::Empty), raw)?;
    let sent = to_f64(&variant).unwrap_or(raw);
    let req = WriteValue { node_id: node, attribute_id: AttributeId::Value as u32, index_range: NumericRange::None, value: DataValue::value_only(variant) };
    let res = session.write(&[req]).await.map_err(|e| explain_write(&e.to_string()))?;
    match res.first() {
        Some(s) if s.is_good() => Ok(sent),
        Some(s) => Err(explain_write(&s.to_string())),
        None => Err("no answer to the write".into()),
    }
}

fn explain_write(status: &str) -> String {
    let hint = if status.contains("BadNotWritable") || status.contains("BadWriteNotSupported") {
        " · the PLC does not allow writing this tag: in CODESYS, set it to read/write in the Symbol Configuration"
    } else if status.contains("BadUserAccessDenied") {
        " · this login may not write this tag"
    } else if status.contains("BadTypeMismatch") || status.contains("BadOutOfRange") {
        " · the PLC rejected the value for this tag's type or range"
    } else {
        ""
    };
    format!("{status}{hint}")
}

/// Whether this login may write each node (UserAccessLevel has CurrentWrite).
async fn writable(session: &Session, nodes: &[NodeId]) -> Vec<bool> {
    let req: Vec<ReadValueId> = nodes
        .iter()
        .map(|n| ReadValueId { node_id: n.clone(), attribute_id: AttributeId::UserAccessLevel as u32, index_range: NumericRange::None, data_encoding: QualifiedName::null() })
        .collect();
    match session.read(&req, TimestampsToReturn::Neither, 0.0).await {
        Ok(r) => r.iter().map(|dv| matches!(dv.value, Some(Variant::Byte(b)) if b & 0x02 != 0)).collect(),
        Err(_) => vec![false; nodes.len()],
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowseItem {
    pub node_id: String,
    pub name: String,
    /// "object" | "variable"
    pub class: String,
    /// Current value for numeric/bool variables, as text for others.
    pub value: Option<String>,
    pub numeric: bool,
    /// The server lets this login write the variable.
    pub writable: bool,
}

/// Children of a node (Objects folder by default): objects and variables only.
pub async fn browse(session: &Session, node: Option<&str>) -> Result<Vec<BrowseItem>, String> {
    let parent = match node {
        Some(n) if !n.trim().is_empty() => parse_node(n)?,
        _ => NodeId::objects_folder_id(),
    };
    let desc = BrowseDescription {
        node_id: parent,
        browse_direction: BrowseDirection::Forward,
        reference_type_id: ReferenceTypeId::HierarchicalReferences.into(),
        include_subtypes: true,
        node_class_mask: (NodeClassMask::OBJECT | NodeClassMask::VARIABLE).bits(),
        result_mask: BrowseResultMask::All as u32,
    };
    let mut results = session.browse(&[desc], 1000, None).await.map_err(|e| e.to_string())?;
    let mut refs = Vec::new();
    let mut next = results.pop();
    while let Some(r) = next.take() {
        if r.status_code.is_bad() {
            return Err(r.status_code.to_string());
        }
        refs.extend(r.references.unwrap_or_default());
        if !r.continuation_point.is_null() && refs.len() < 5000 {
            next = session.browse_next(false, &[r.continuation_point]).await.map_err(|e| e.to_string())?.pop();
        }
    }
    let mut items: Vec<BrowseItem> = refs
        .into_iter()
        .filter(|r| r.node_id.namespace_uri.is_null() && r.node_id.server_index == 0)
        .map(|r| BrowseItem {
            node_id: r.node_id.node_id.to_string(),
            name: r.display_name.text.to_string(),
            class: if r.node_class == NodeClass::Variable { "variable" } else { "object" }.into(),
            value: None,
            numeric: false,
            writable: false,
        })
        .collect();
    // Current values of the variables, in one read.
    let vars: Vec<usize> = items.iter().enumerate().filter(|(_, i)| i.class == "variable").map(|(n, _)| n).collect();
    if !vars.is_empty() {
        let nodes: Vec<NodeId> = vars.iter().filter_map(|&n| parse_node(&items[n].node_id).ok()).collect();
        let req: Vec<ReadValueId> = nodes.iter().cloned().map(ReadValueId::from).collect();
        if req.len() == vars.len() {
            for (&n, w) in vars.iter().zip(writable(session, &nodes).await) {
                items[n].writable = w;
            }
            let r = session.read(&req, TimestampsToReturn::Neither, 0.0).await;
            if let Ok(vals) = r {
                for (&n, dv) in vars.iter().zip(vals.iter()) {
                    if let Some(v) = &dv.value {
                        items[n].numeric = to_f64(v).is_some();
                        items[n].value = Some(match to_f64(v) {
                            Some(x) => format!("{x}"),
                            None => short(&format!("{v}")),
                        });
                    }
                }
            }
        }
    }
    // Objects first, then variables, each alphabetical; hide the standard "Server" object.
    items.retain(|i| i.node_id != "i=2253");
    items.sort_by(|a, b| (a.class != "object", a.name.to_lowercase()).cmp(&(b.class != "object", b.name.to_lowercase())));
    Ok(items)
}

fn short(s: &str) -> String {
    if s.chars().count() > 40 {
        format!("{}…", s.chars().take(40).collect::<String>())
    } else {
        s.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_endpoints() {
        assert_eq!(normalize("192.168.1.10").unwrap(), "opc.tcp://192.168.1.10:4840");
        assert_eq!(normalize("192.168.1.10:4841").unwrap(), "opc.tcp://192.168.1.10:4841");
        assert_eq!(normalize("opc.tcp://plc/").unwrap(), "opc.tcp://plc:4840");
        assert_eq!(normalize("opc.tcp://plc:4840/path").unwrap(), "opc.tcp://plc:4840/path");
        assert!(normalize(" ").is_err());
    }

    #[test]
    fn parses_codesys_node_ids() {
        let n = parse_node("ns=4;s=|var|Example PLC.Application.GVL.temp").unwrap();
        assert_eq!(n.namespace, 4);
        assert!(parse_node("nonsense").is_err());
        assert_eq!(to_f64(&Variant::Boolean(true)), Some(1.0));
        assert_eq!(to_f64(&Variant::Float(2.5)), Some(2.5));
        assert_eq!(to_f64(&Variant::from("x")), None);
    }

    /// A tiny in-process OPC UA server shaped like a CODESYS one: a PLC folder with a
    /// float, a bool and a string. Accepts anonymous and plc/secret, security None.
    pub async fn serve() -> (u16, opcua::server::ServerHandle) {
        use opcua::server::address_space::VariableBuilder;
        use opcua::server::diagnostics::NamespaceMetadata;
        use opcua::server::node_manager::memory::{simple_node_manager, SimpleNodeManager};
        use opcua::server::{ServerBuilder, ServerEndpoint, ServerUserToken, ANONYMOUS_USER_TOKEN_ID};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let pki = std::env::temp_dir().join(format!("providence-test-pki-{port}"));
        let (server, handle) = ServerBuilder::new()
            .application_name("fake plc")
            .application_uri("urn:fakeplc")
            .host("127.0.0.1")
            .port(port)
            .pki_dir(pki)
            .create_sample_keypair(true)
            .add_user_token("plc", ServerUserToken::user_pass("plc", "secret"))
            .add_endpoint("none", ServerEndpoint::new_none("/", &[ANONYMOUS_USER_TOKEN_ID.to_string(), "plc".to_string()]))
            .add_endpoint("enc", ServerEndpoint::new_basic256sha256_sign_encrypt("/", &[ANONYMOUS_USER_TOKEN_ID.to_string(), "plc".to_string()]))
            .trust_client_certs(true)
            .discovery_urls(vec!["/".to_owned()])
            .with_node_manager(simple_node_manager(NamespaceMetadata { namespace_uri: "urn:fakeplc:app".into(), namespace_index: 2, ..Default::default() }, "fake"))
            .build()
            .unwrap();
        let nm = handle.node_managers().get_of_type::<SimpleNodeManager>().unwrap();
        let ns = handle.get_namespace_index("urn:fakeplc:app").unwrap();
        {
            let mut a = nm.address_space().write();
            let folder = NodeId::new(ns, "|var|PLC.Application.GVL");
            a.add_folder(&folder, "GVL", "GVL", &NodeId::objects_folder_id());
            a.add_variables(
                vec![
                    VariableBuilder::new(&NodeId::new(ns, "|var|PLC.Application.GVL.temp"), "temp", "temp").data_type(opcua::types::DataTypeId::Float).value(21.5f32).writable().build(),
                    VariableBuilder::new(&NodeId::new(ns, "|var|PLC.Application.GVL.running"), "running", "running").data_type(opcua::types::DataTypeId::Boolean).value(true).writable().build(),
                    VariableBuilder::new(&NodeId::new(ns, "|var|PLC.Application.GVL.speed"), "speed", "speed").data_type(opcua::types::DataTypeId::Int16).value(100i16).writable().build(),
                    VariableBuilder::new(&NodeId::new(ns, "|var|PLC.Application.GVL.count"), "count", "count").data_type(opcua::types::DataTypeId::Int16).value(7i16).build(),
                    VariableBuilder::new(&NodeId::new(ns, "|var|PLC.Application.GVL.name"), "name", "name").data_type(opcua::types::DataTypeId::String).value("line 1").build(),
                ],
                &folder,
            );
        }
        tokio::spawn(server.run_with(listener));
        (port, handle)
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn browses_and_polls_a_fake_plc() {
        let (port, _h) = serve().await;
        let ep = format!("127.0.0.1:{port}");
        let conn = connect(&ep, "", "", Security::None, Duration::from_secs(5)).await.expect("anonymous connect");
        let top = browse(&conn.session, None).await.unwrap();
        let gvl = top.iter().find(|i| i.name == "GVL").expect("GVL folder");
        assert_eq!(gvl.class, "object");
        let vars = browse(&conn.session, Some(&gvl.node_id)).await.unwrap();
        let names: Vec<_> = vars.iter().map(|v| (v.name.as_str(), v.numeric)).collect();
        assert!(names.contains(&("temp", true)) && names.contains(&("running", true)) && names.contains(&("name", false)), "{names:?}");
        let temp = vars.iter().find(|v| v.name == "temp").unwrap();
        let tags = vec![
            OpcTag { id: "t".into(), node_id: temp.node_id.clone(), scale: Some(2.0), offset: None },
            OpcTag { id: "r".into(), node_id: vars.iter().find(|v| v.name == "running").unwrap().node_id.clone(), scale: None, offset: None },
            OpcTag { id: "x".into(), node_id: format!("{}.missing", temp.node_id), scale: None, offset: None },
        ];
        let (values, bad) = poll(&conn.session, &tags).await.unwrap();
        assert_eq!(values["t"], 43.0);
        assert_eq!(values["r"], 1.0);
        assert_eq!(bad.len(), 1, "{bad:?}");
        conn.close().await;

        let user = connect(&ep, "plc", "secret", Security::None, Duration::from_secs(5)).await;
        assert!(user.is_ok(), "username login: {:?}", user.err());
        let wrong = connect(&ep, "plc", "nope", Security::None, Duration::from_secs(3)).await;
        assert!(wrong.is_err());
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn writes_typed_values_and_reports_read_only_tags() {
        let (port, _h) = serve().await;
        let ep = format!("127.0.0.1:{port}");
        let conn = connect(&ep, "plc", "secret", Security::None, Duration::from_secs(5)).await.expect("connect");
        let s = &conn.session;
        let top = browse(s, None).await.unwrap();
        let gvl = top.iter().find(|i| i.name == "GVL").unwrap();
        let vars = browse(s, Some(&gvl.node_id)).await.unwrap();
        let node = |n: &str| vars.iter().find(|v| v.name == n).unwrap().clone();
        assert!(node("speed").writable && !node("count").writable && node("running").writable);

        // A REAL with scale 2: 50 on the dashboard is 25 in the PLC.
        assert_eq!(write(s, &node("temp").node_id, 50.0, Some(2.0), None).await.unwrap(), 25.0);
        assert_eq!(write(s, &node("speed").node_id, 1234.4, None, None).await.unwrap(), 1234.0);
        assert_eq!(write(s, &node("running").node_id, 0.0, None, None).await.unwrap(), 0.0);
        let tag = |id: &str, n: &str| OpcTag { id: id.into(), node_id: node(n).node_id, scale: None, offset: None };
        let (v, _) = poll(s, &[tag("t", "temp"), tag("s", "speed"), tag("r", "running")]).await.unwrap();
        assert_eq!((v["t"], v["s"], v["r"]), (25.0, 1234.0, 0.0));

        let e = write(s, &node("speed").node_id, 70000.0, None, None).await.unwrap_err();
        assert!(e.contains("out of range for INT"), "{e}");
        let e = write(s, &node("count").node_id, 1.0, None, None).await.unwrap_err();
        assert!(e.contains("Bad"), "{e}");
        let e = write(s, &node("name").node_id, 1.0, None, None).await.unwrap_err();
        assert!(e.contains("text"), "{e}");
        conn.close().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn connects_signed_and_encrypted() {
        let (port, _h) = serve().await;
        let ep = format!("127.0.0.1:{port}");
        let conn = connect(&ep, "plc", "secret", Security::SignEncrypt, Duration::from_secs(10)).await;
        let conn = conn.expect("encrypted connect");
        let top = browse(&conn.session, None).await.unwrap();
        assert!(top.iter().any(|i| i.name == "GVL"));
        conn.close().await;
        let e = connect(&ep, "", "", Security::Sign, Duration::from_secs(5)).await.err().expect("no signed-only endpoint");
        assert!(e.contains("signed"), "{e}");
    }
}
