//! 牌桌主机：照 `docs/牌桌协议.md` 开一张牌桌，不依赖 Tauri，也能脱离应用单独运行。

mod areas;
mod assets;
mod game;
mod ops;
mod record;
mod room;
mod server;
mod table;
#[cfg(test)]
mod tests;

use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use rand::Rng;
use serde::Serialize;
use serde_json::Value;
use tokio::runtime::Handle;
use tokio::sync::{mpsc, oneshot, watch, Mutex, Semaphore};
use tokio::time::timeout;

use assets::Assets;
use room::{Message, Public, Room};
use server::{Door, Listener, CONNECTION_LIMIT};
use table::Table;

const FIRST_PORT: u16 = 17326;
const PORT_TRIES: u16 = 100;
/// 关主机时等各连接把 `closed` 发完，最多这么久。
const CLOSE_LIMIT: Duration = Duration::from_secs(1);

/// 同一时间只有一台主机；四个命令排队执行。
#[derive(Default)]
pub struct TableHost(Mutex<Option<Host>>);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Started {
    pub port: u16,
    pub code: String,
    pub host_key: String,
}

#[derive(Debug, Serialize)]
pub struct Shared {
    pub addresses: Vec<String>,
}

struct Host {
    port: u16,
    room: mpsc::Sender<Message>,
    door: Door,
    local: Listener,
    lan: HashMap<Ipv4Addr, Listener>,
    /// 每次重新开放局域网换一个编号，关掉之前那批晚到的连接就进不来。
    lan_id: u64,
}

impl TableHost {
    pub async fn start(
        &self,
        name: String,
        state: Value,
        record_folder: String,
    ) -> Result<Started, String> {
        // 先确认新的开得起来，再关旧的；读图可能很慢，不占着锁
        let (table, assets) = load(state).await?;
        let mut current = self.0.lock().await;
        if let Some(old) = current.take() {
            old.stop().await;
        }
        let (host, started) = Host::start(name, table, assets, record_folder.into()).await?;
        *current = Some(host);
        Ok(started)
    }

    pub async fn update(&self, state: Value, restart: bool) -> Result<(), String> {
        let (table, assets) = load(state).await?;
        let current = self.0.lock().await;
        let host = current.as_ref().ok_or("No table host is running")?;
        let (done, finished) = oneshot::channel();
        host.send(Message::Update {
            table,
            assets,
            restart,
            done,
        })
        .await?;
        finished.await.map_err(|_| closed())
    }

    pub async fn share(&self, lan: bool) -> Result<Shared, String> {
        let mut current = self.0.lock().await;
        match current.as_mut() {
            Some(host) => host.share(lan).await,
            // 没有主机时“关掉”本来就成立
            None if !lan => Ok(Shared { addresses: vec![] }),
            None => Err("No table host is running".into()),
        }
    }

    pub async fn stop(&self) {
        if let Some(host) = self.0.lock().await.take() {
            host.stop().await;
        }
    }
}

fn closed() -> String {
    "The table host is closed".into()
}

/// 图片可能很多很大，放到阻塞线程里读。
async fn load(state: Value) -> Result<(Table, Assets), String> {
    tokio::task::spawn_blocking(|| Table::load(state))
        .await
        .map_err(|error| format!("Cannot read the table: {error}"))?
}

impl Host {
    async fn start(
        name: String,
        table: Table,
        assets: Assets,
        records: PathBuf,
    ) -> Result<(Self, Started), String> {
        let code = format!("{:06}", rand::rng().random_range(0..1_000_000));
        let host_key = room::random_key();
        let public = Arc::new(Public::new(name, assets));
        let (room, inbox) = mpsc::channel(256);
        let door = Door {
            public: public.clone(),
            room: room.clone(),
            open: Arc::new(watch::channel(()).0),
            seats: Arc::new(Semaphore::new(CONNECTION_LIMIT)),
            lan: 0,
        };
        let (port, local) = bind_local(&door).await?;
        let state = Room::new(public, code.clone(), host_key.clone(), records, table);
        let runtime = Handle::current();
        std::thread::Builder::new()
            .name("table-host".into())
            .spawn(move || state.run(&runtime, inbox))
            .map_err(|error| format!("Cannot start the table host: {error}"))?;
        let host = Self {
            port,
            room,
            door,
            local,
            lan: HashMap::new(),
            lan_id: 0,
        };
        let started = Started {
            port,
            code,
            host_key,
        };
        Ok((host, started))
    }

    async fn send(&self, message: Message) -> Result<(), String> {
        self.room.send(message).await.map_err(|_| closed())
    }

    /// 本机的监听一直不动，局域网每个地址各开一个。已经开着时再开，会照现在的网络重新对一遍地址。
    async fn share(&mut self, lan: bool) -> Result<Shared, String> {
        let addresses = if lan { lan_addresses()? } else { Vec::new() };
        if lan && self.lan.is_empty() {
            self.lan_id += 1;
        }
        self.send(Message::Lan(if lan { self.lan_id } else { 0 }))
            .await?;
        let gone: Vec<Ipv4Addr> = self
            .lan
            .keys()
            .filter(|ip| !addresses.contains(ip))
            .copied()
            .collect();
        for ip in gone {
            if let Some(listener) = self.lan.remove(&ip) {
                listener.close().await;
            }
        }
        for ip in &addresses {
            if self.lan.contains_key(ip) {
                continue;
            }
            let door = Door {
                lan: self.lan_id,
                ..self.door.clone()
            };
            match Listener::bind(*ip, self.port, door).await {
                Ok((_, listener)) => {
                    self.lan.insert(*ip, listener);
                }
                Err(error) => eprintln!("Cannot share the table on {ip}: {error}"),
            }
        }
        if lan && self.lan.is_empty() {
            return Err("No local network address is available".into());
        }
        Ok(Shared {
            addresses: addresses
                .iter()
                .filter(|ip| self.lan.contains_key(ip))
                .map(Ipv4Addr::to_string)
                .collect(),
        })
    }

    async fn stop(self) {
        let (done, finished) = oneshot::channel();
        // 房主可能已经从牌桌里关掉了，那就只剩收尾；记录在回话之前已经写完
        if self.send(Message::Stop(done)).await.is_ok() {
            let _ = finished.await;
        }
        let _ = timeout(CLOSE_LIMIT, self.door.open.closed()).await;
        self.local.close().await;
        for listener in self.lan.into_values() {
            listener.close().await;
        }
    }
}

/// 默认端口被占用就往后找，都不行再让系统挑一个。
async fn bind_local(door: &Door) -> Result<(u16, Listener), String> {
    let ports = (FIRST_PORT..FIRST_PORT + PORT_TRIES).chain([0]);
    let mut last = String::new();
    for port in ports {
        match Listener::bind(Ipv4Addr::LOCALHOST, port, door.clone()).await {
            Ok(bound) => return Ok(bound),
            Err(error) => last = error.to_string(),
        }
    }
    Err(format!("Cannot open a port for the table: {last}"))
}

/// 本机在局域网里的 IPv4，常见的内网地址排在前面。
fn lan_addresses() -> Result<Vec<Ipv4Addr>, String> {
    let interfaces = if_addrs::get_if_addrs()
        .map_err(|error| format!("Cannot read network addresses: {error}"))?;
    let mut addresses: Vec<Ipv4Addr> = interfaces
        .iter()
        .filter_map(|interface| match interface.ip() {
            IpAddr::V4(ip) if !ip.is_loopback() && !ip.is_link_local() => Some(ip),
            _ => None,
        })
        .collect();
    addresses.sort_by_key(|ip| (!ip.is_private(), *ip));
    addresses.dedup();
    Ok(addresses)
}
