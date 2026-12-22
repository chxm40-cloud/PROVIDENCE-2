//! Minimal Modbus client (TCP here, RTU in `serial`): reads (function codes 1–4) and, for tags the user marked
//! writable, single writes (FC5 coil, FC6 register, FC16 for 32-bit values).

use std::io::{Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::time::Duration;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Area {
    /// FC1, read/write bits (FC5 to write).
    Coil,
    /// FC2, read-only bits.
    Discrete,
    /// FC3, 16-bit read/write registers (FC6/FC16 to write).
    Holding,
    /// FC4, 16-bit read-only registers.
    Input,
}

impl Area {
    pub fn function(self) -> u8 {
        match self {
            Area::Coil => 1,
            Area::Discrete => 2,
            Area::Holding => 3,
            Area::Input => 4,
        }
    }
    pub fn is_bits(self) -> bool {
        matches!(self, Area::Coil | Area::Discrete)
    }
    /// Largest count one request may ask for.
    pub fn max_count(self) -> u16 {
        if self.is_bits() {
            2000
        } else {
            125
        }
    }
}

pub struct Client {
    stream: TcpStream,
    tid: u16,
    unit: u8,
}

fn exception(code: u8) -> &'static str {
    match code {
        1 => "illegal function",
        2 => "illegal data address",
        3 => "illegal data value",
        4 => "server device failure",
        6 => "server busy",
        10 => "gateway path unavailable",
        11 => "gateway target failed to respond",
        _ => "exception",
    }
}

impl Client {
    pub fn connect(host: &str, port: u16, unit: u8, timeout: Duration) -> Result<Self, String> {
        let addr = (host, port)
            .to_socket_addrs()
            .map_err(|e| format!("cannot resolve {host}: {e}"))?
            .next()
            .ok_or_else(|| format!("cannot resolve {host}"))?;
        let stream = TcpStream::connect_timeout(&addr, timeout).map_err(|e| format!("connect {addr}: {e}"))?;
        stream.set_read_timeout(Some(timeout)).ok();
        stream.set_write_timeout(Some(timeout)).ok();
        stream.set_nodelay(true).ok();
        Ok(Self { stream, tid: 0, unit })
    }
}

impl Transport for Client {
    /// Send one request PDU and return the response PDU (after the function code
    /// check). Exceptions become readable errors.
    fn transact(&mut self, req_pdu: &[u8]) -> Result<Vec<u8>, String> {
        self.tid = self.tid.wrapping_add(1);
        let fc = req_pdu[0];
        let mut req = Vec::with_capacity(7 + req_pdu.len());
        req.extend_from_slice(&self.tid.to_be_bytes());
        req.extend_from_slice(&0u16.to_be_bytes()); // protocol id
        req.extend_from_slice(&((req_pdu.len() + 1) as u16).to_be_bytes()); // unit + pdu
        req.push(self.unit);
        req.extend_from_slice(req_pdu);
        self.stream.write_all(&req).map_err(|e| format!("send: {e}"))?;

        let mut head = [0u8; 7];
        self.stream.read_exact(&mut head).map_err(|e| format!("receive: {e}"))?;
        let tid = u16::from_be_bytes([head[0], head[1]]);
        let len = u16::from_be_bytes([head[4], head[5]]) as usize;
        if tid != self.tid {
            return Err(format!("transaction id mismatch ({tid} ≠ {})", self.tid));
        }
        if !(2..=260).contains(&len) {
            return Err(format!("bad length {len}"));
        }
        let mut pdu = vec![0u8; len - 1];
        self.stream.read_exact(&mut pdu).map_err(|e| format!("receive: {e}"))?;
        check_response(fc, pdu)
    }
}

/// A Modbus link: TCP (`Client`) or RTU over a serial port (`super::serial::Rtu`).
/// Each sends one request PDU and returns the response PDU, with exceptions turned
/// into readable errors; reads and writes are built on that.
pub trait Transport {
    fn transact(&mut self, req_pdu: &[u8]) -> Result<Vec<u8>, String>;

    /// Read `count` registers (as u16) or bits (as 0/1) starting at `address` (0-based).
    fn read(&mut self, area: Area, address: u16, count: u16) -> Result<Vec<u16>, String> {
        if count == 0 || count > area.max_count() {
            return Err(format!("count {count} out of range"));
        }
        let mut req = vec![area.function()];
        req.extend_from_slice(&address.to_be_bytes());
        req.extend_from_slice(&count.to_be_bytes());
        let pdu = self.transact(&req)?;
        let n = pdu[1] as usize;
        let data = pdu.get(2..2 + n).ok_or("short response")?;
        if area.is_bits() {
            Ok((0..count as usize).map(|i| ((data.get(i / 8).copied().unwrap_or(0) >> (i % 8)) & 1) as u16).collect())
        } else {
            if n < count as usize * 2 {
                return Err("short response".into());
            }
            Ok(data.chunks_exact(2).take(count as usize).map(|c| u16::from_be_bytes([c[0], c[1]])).collect())
        }
    }

    /// FC5: switch one coil on or off.
    fn write_coil(&mut self, address: u16, on: bool) -> Result<(), String> {
        let mut req = vec![5u8];
        req.extend_from_slice(&address.to_be_bytes());
        req.extend_from_slice(&(if on { 0xFF00u16 } else { 0 }).to_be_bytes());
        self.transact(&req).map(|_| ())
    }

    /// FC6 for one register, FC16 for more (32-bit values span two).
    fn write_registers(&mut self, address: u16, words: &[u16]) -> Result<(), String> {
        let req = match words {
            [] => return Err("nothing to write".into()),
            [w] => {
                let mut r = vec![6u8];
                r.extend_from_slice(&address.to_be_bytes());
                r.extend_from_slice(&w.to_be_bytes());
                r
            }
            _ => {
                let mut r = vec![16u8];
                r.extend_from_slice(&address.to_be_bytes());
                r.extend_from_slice(&(words.len() as u16).to_be_bytes());
                r.push((words.len() * 2) as u8);
                for w in words {
                    r.extend_from_slice(&w.to_be_bytes());
                }
                r
            }
        };
        self.transact(&req).map(|_| ())
    }
}

/// Check a response PDU against the request's function code.
pub fn check_response(fc: u8, pdu: Vec<u8>) -> Result<Vec<u8>, String> {
    if pdu.first() == Some(&(fc | 0x80)) {
        let code = pdu.get(1).copied().unwrap_or(0);
        return Err(format!("device: {} ({code})", exception(code)));
    }
    if pdu.first() != Some(&fc) || pdu.len() < 2 {
        return Err("unexpected response".into());
    }
    Ok(pdu)
}

/// An in-memory Modbus TCP server for tests (here, in the desktop app and the server).
#[doc(hidden)]
pub mod fake {
    //! A tiny in-process Modbus TCP server for tests. Writes (FC5, FC6, FC16) change the
    //! shared memory, so tests can read back what was written.
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::{Arc, Mutex};

    pub type Memory = Arc<Mutex<(Vec<u16>, Vec<bool>)>>;

    /// Serves `regs` for FC3/FC4 and `bits` for FC1/FC2; returns the port.
    pub fn serve(regs: Vec<u16>, bits: Vec<bool>) -> u16 {
        serve_shared(Arc::new(Mutex::new((regs, bits))))
    }

    pub fn serve_shared(mem: Memory) -> u16 {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for s in l.incoming() {
                let Ok(mut s) = s else { break };
                let mem = mem.clone();
                std::thread::spawn(move || loop {
                    let mut head = [0u8; 7];
                    if s.read_exact(&mut head).is_err() {
                        break;
                    }
                    let len = u16::from_be_bytes([head[4], head[5]]) as usize;
                    let mut req = vec![0u8; len - 1];
                    if s.read_exact(&mut req).is_err() {
                        break;
                    }
                    let fc = req[0];
                    let addr = u16::from_be_bytes([req[1], req[2]]) as usize;
                    let arg = u16::from_be_bytes([req[3], req[4]]) as usize;
                    let mut m = mem.lock().unwrap();
                    let (regs, bits) = &mut *m;
                    let mut pdu = vec![fc];
                    match fc {
                        3 | 4 if addr + arg <= regs.len() => {
                            pdu.push((arg * 2) as u8);
                            for r in &regs[addr..addr + arg] {
                                pdu.extend_from_slice(&r.to_be_bytes());
                            }
                        }
                        1 | 2 if addr + arg <= bits.len() => {
                            let mut bytes = vec![0u8; arg.div_ceil(8)];
                            for (i, b) in bits[addr..addr + arg].iter().enumerate() {
                                if *b {
                                    bytes[i / 8] |= 1 << (i % 8);
                                }
                            }
                            pdu.push(bytes.len() as u8);
                            pdu.extend(bytes);
                        }
                        5 if addr < bits.len() => {
                            bits[addr] = arg == 0xFF00;
                            pdu.extend_from_slice(&req[1..5]);
                        }
                        6 if addr < regs.len() => {
                            regs[addr] = arg as u16;
                            pdu.extend_from_slice(&req[1..5]);
                        }
                        16 if addr + arg <= regs.len() => {
                            for i in 0..arg {
                                regs[addr + i] = u16::from_be_bytes([req[6 + 2 * i], req[7 + 2 * i]]);
                            }
                            pdu.extend_from_slice(&req[1..5]);
                        }
                        _ => pdu = vec![fc | 0x80, 2],
                    }
                    drop(m);
                    let mut resp = head[..4].to_vec();
                    resp.extend_from_slice(&((pdu.len() + 1) as u16).to_be_bytes());
                    resp.push(head[6]);
                    resp.extend(pdu);
                    if s.write_all(&resp).is_err() {
                        break;
                    }
                });
            }
        });
        port
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_registers_bits_and_exceptions() {
        let port = fake::serve(vec![10, 20, 30, 0x4148, 0x0000], vec![true, false, true]);
        let mut c = Client::connect("127.0.0.1", port, 1, Duration::from_secs(2)).unwrap();
        assert_eq!(c.read(Area::Holding, 1, 2).unwrap(), vec![20, 30]);
        assert_eq!(c.read(Area::Input, 0, 1).unwrap(), vec![10]);
        assert_eq!(c.read(Area::Coil, 0, 3).unwrap(), vec![1, 0, 1]);
        let e = c.read(Area::Holding, 50, 1).unwrap_err();
        assert!(e.contains("illegal data address"), "{e}");
        assert!(c.read(Area::Holding, 0, 200).is_err());
    }

    #[test]
    fn writes_coils_and_registers() {
        let mem: fake::Memory = std::sync::Arc::new(std::sync::Mutex::new((vec![0; 4], vec![false; 2])));
        let port = fake::serve_shared(mem.clone());
        let mut c = Client::connect("127.0.0.1", port, 1, Duration::from_secs(2)).unwrap();
        c.write_coil(1, true).unwrap();
        c.write_registers(0, &[42]).unwrap();
        c.write_registers(2, &[0x4148, 0x0000]).unwrap();
        assert_eq!(c.read(Area::Coil, 0, 2).unwrap(), vec![0, 1]);
        assert_eq!(mem.lock().unwrap().0, vec![42, 0, 0x4148, 0]);
        let e = c.write_registers(9, &[1]).unwrap_err();
        assert!(e.contains("illegal data address"), "{e}");
    }
}
