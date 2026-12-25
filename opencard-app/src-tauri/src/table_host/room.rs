//! 牌桌房间：独占全部状态的一个线程，按收到的先后处理每条消息。
//! 单独用线程，是因为写记录要碰磁盘；快照和广播都从这里进各连接的队列，所以不会漏也不会乱序。

use std::collections::{HashMap, HashSet};
use std::net::IpAddr;
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, PoisonError, RwLock};
use std::time::Duration;

use axum::extract::ws::Utf8Bytes;
use serde_json::{json, Value};
use tokio::runtime::Handle;
use tokio::sync::{mpsc, oneshot};
use tokio::time::{timeout_at, Instant};

use super::assets::{Asset, Assets};
use super::game::Game;
use super::ops::{place_of, Rejection};
use super::record::{now, Recorder};
use super::table::Table;
use super::views::{change_seen_by, is_open, is_seen, seen_by, Seen};

pub const VERSION: u64 = 1;
const PLAYER_LIMIT: usize = 16;
/// 每个连接最多积压这么多条，再慢就断开它，不拖住别人。
pub const QUEUE_LIMIT: usize = 256;
/// 下载进度很密，攒一会儿一起发。
const PROGRESS_DELAY: Duration = Duration::from_millis(250);
/// 每个地址一分钟里最多输错几次加入码。
const CODE_ATTEMPTS: u32 = 10;
const CODE_WINDOW: Duration = Duration::from_secs(60);

/// HTTP 那边也要读的部分。
pub struct Public {
    pub name: String,
    pub online: AtomicUsize,
    assets: RwLock<Assets>,
}

impl Public {
    pub fn new(name: String, assets: Assets) -> Self {
        Self {
            name,
            online: AtomicUsize::new(0),
            assets: RwLock::new(assets),
        }
    }

    pub fn asset(&self, hash: &str) -> Option<Asset> {
        let assets = self.assets.read().unwrap_or_else(PoisonError::into_inner);
        assets.get(hash).cloned()
    }
}

pub struct Client {
    pub tx: mpsc::Sender<Utf8Bytes>,
    /// 队列满时用来立刻断开；正常断开只要丢掉 `tx`，写完积压的就关。
    pub kill: oneshot::Sender<()>,
    pub ip: IpAddr,
    /// 从哪一批局域网监听进来的；0 是本机。
    pub lan: u64,
}

pub enum Message {
    Open(u64, Client),
    Text(u64, Value),
    /// 这条连接的往返时间，毫秒。
    Ping(u64, u64),
    Gone(u64),
    /// 现在开放的是哪一批局域网监听，0 是没开放。
    Lan(u64),
    Update {
        table: Table,
        assets: Assets,
        restart: bool,
        done: oneshot::Sender<()>,
    },
    Stop(oneshot::Sender<()>),
}

/// 正拿在手里拖着的东西，和它们离开原处多远。
struct Hold {
    ids: Vec<String>,
    x: f64,
    y: f64,
}

struct Player {
    token: String,
    name: String,
    host: bool,
    connection: Option<u64>,
    ping: Option<u64>,
    hold: Option<Hold>,
    done: u64,
}

pub struct Room {
    public: Arc<Public>,
    code: String,
    host_key: String,
    records: PathBuf,
    game: Game,
    seq: u64,
    clients: HashMap<u64, (Client, Option<usize>)>,
    players: Vec<Player>,
    lan: u64,
    recorder: Option<Recorder>,
    attempts: HashMap<IpAddr, (Instant, u32)>,
    players_due: Option<Instant>,
}

impl Room {
    pub fn new(
        public: Arc<Public>,
        code: String,
        host_key: String,
        records: PathBuf,
        table: Table,
    ) -> Self {
        Self {
            public,
            code,
            host_key,
            records,
            game: Game::new(table),
            seq: 0,
            clients: HashMap::new(),
            players: Vec::new(),
            lan: 0,
            recorder: None,
            attempts: HashMap::new(),
            players_due: None,
        }
    }

    /// 一直处理到主机关闭；`runtime` 只用来等消息和计时。
    pub fn run(mut self, runtime: &Handle, mut inbox: mpsc::Receiver<Message>) {
        let mut stopped = None;
        loop {
            if self.players_due.is_some_and(|due| due <= Instant::now()) {
                self.send_players();
            }
            let due = self.players_due;
            let received = runtime.block_on(async {
                match due {
                    Some(due) => timeout_at(due, inbox.recv()).await,
                    None => Ok(inbox.recv().await),
                }
            });
            match received {
                Err(_) => {}
                Ok(None) => break,
                Ok(Some(Message::Stop(done))) => {
                    stopped = Some(done);
                    break;
                }
                Ok(Some(message)) => {
                    if !self.handle(message) {
                        break;
                    }
                }
            }
        }
        self.end_record();
        self.broadcast(&json!({ "type": "closed" }));
        self.public.online.store(0, Ordering::Relaxed);
        self.clients.clear();
        // 收件口关了，监听和还没加入的连接也会跟着停
        drop(inbox);
        if let Some(done) = stopped {
            let _ = done.send(());
        }
    }

    /// 返回 false 就关闭主机。
    fn handle(&mut self, message: Message) -> bool {
        match message {
            Message::Open(id, client) => {
                if client.lan == 0 || client.lan == self.lan {
                    self.clients.insert(id, (client, None));
                }
            }
            Message::Gone(id) => self.disconnect(id),
            Message::Ping(id, ping) => self.measured(id, ping),
            Message::Lan(lan) => {
                self.lan = lan;
                let outside: Vec<u64> = self
                    .clients
                    .iter()
                    .filter(|(_, (client, _))| client.lan != 0 && client.lan != lan)
                    .map(|(id, _)| *id)
                    .collect();
                for id in outside {
                    self.disconnect(id);
                }
            }
            Message::Update {
                table,
                assets,
                restart,
                done,
            } => {
                self.update(table, assets, restart);
                let _ = done.send(());
            }
            Message::Text(id, message) => return self.receive(id, &message),
            Message::Stop(_) => return false,
        }
        true
    }

    fn receive(&mut self, id: u64, message: &Value) -> bool {
        let Some((_, player)) = self.clients.get(&id) else {
            return true;
        };
        let kind = message["type"].as_str();
        let Some(player) = *player else {
            if kind == Some("join") {
                self.join(id, message);
            } else {
                self.clients.remove(&id);
            }
            return true;
        };
        let result = match kind {
            Some("act") => self.act(player, message),
            Some("hold") => self.hold(player, message),
            Some("drag") => {
                self.drag(id, player, message);
                Ok(())
            }
            Some("control") if message["do"] == "close" && self.players[player].host => {
                return false;
            }
            Some("control") => self.control(id, player, message),
            Some("sync") => {
                let state = self.state_message("sync", Some(player));
                self.send(id, &state);
                Ok(())
            }
            Some("assets") => {
                self.progress(player, message);
                Ok(())
            }
            Some("join") | None => Err(invalid()),
            // 不认识的消息忽略
            Some(_) => Ok(()),
        };
        if let Err(Rejection { error, name }) = result {
            let mut reply = json!({ "type": "rejected" });
            if let Some(reference) = message.get("ref") {
                reply["ref"] = reference.clone();
            }
            reply["error"] = error.into();
            if let Some(name) = name {
                reply["name"] = name.into();
            }
            self.send(id, &reply);
        }
        true
    }

    // —— 加入和离开 ——

    fn join(&mut self, id: u64, message: &Value) {
        let given = |key: &str| message[key].as_str();
        let is_host = given("hostKey") == Some(self.host_key.as_str());
        let known = self
            .players
            .iter()
            .position(|player| player.host && is_host)
            .or_else(|| {
                let token = given("token")?;
                self.players.iter().position(|player| player.token == token)
            });
        if let Err(reason) = self.admit(id, message, is_host, known) {
            self.send(id, &json!({ "type": "refused", "reason": reason }));
            self.clients.remove(&id);
            return;
        }
        let index = known.unwrap_or_else(|| {
            self.players.push(Player {
                token: random_key(),
                name: String::new(),
                host: false,
                connection: None,
                ping: None,
                hold: None,
                done: 0,
            });
            self.players.len() - 1
        });
        let player = &mut self.players[index];
        player.host |= is_host;
        player.done = 0;
        player.ping = None;
        let name: String = given("name")
            .unwrap_or_default()
            .trim()
            .chars()
            .filter(|char| !char.is_control())
            .take(40)
            .collect();
        if !name.is_empty() {
            player.name = name;
        } else if player.name.is_empty() {
            player.name = player_id(index);
        }
        // 同一个人的旧连接：先从名单里拿掉，它晚到的断开消息就碰不到新连接
        // 要说明是被顶掉的，不然它会当成断线，两边轮流重连、互相顶
        if let Some(old) = player.connection.take() {
            self.send(old, &json!({ "type": "refused", "reason": "replaced" }));
            self.clients.remove(&old);
        }
        self.let_go(index);
        self.players[index].connection = Some(id);
        if let Some((_, player)) = self.clients.get_mut(&id) {
            *player = Some(index);
        }
        let welcome = json!({
            "type": "welcome",
            "version": VERSION,
            "you": player_id(index),
            "token": self.players[index].token,
            "seq": self.seq,
            "state": self.state_seen_by(Some(index)),
            "assets": *self.game.current.assets,
            "players": self.player_list(),
            "held": (0..self.players.len())
                .map(|player| self.held_message(player, index))
                .filter(|held| held["ids"] != json!([]))
                .collect::<Value>(),
            "recording": self.recorder.is_some(),
        });
        self.send(id, &welcome);
        self.send_players();
    }

    /// 带着房主凭据或认得的 `token` 就不再看加入码：它们更难猜，也不该被别人输错的次数连累。
    fn admit(
        &mut self,
        id: u64,
        message: &Value,
        is_host: bool,
        known: Option<usize>,
    ) -> Result<(), &'static str> {
        if message["version"] != VERSION {
            return Err("version");
        }
        if !is_host && known.is_none() && !self.check_code(id, message["code"].as_str()) {
            return Err("code");
        }
        let online = self
            .players
            .iter()
            .enumerate()
            .filter(|(index, player)| player.connection.is_some() && Some(*index) != known)
            .count();
        // 房主总能进来，不会被挤在自己的牌桌外面
        if !is_host && online >= PLAYER_LIMIT {
            return Err("full");
        }
        Ok(())
    }

    /// 输错次数按地址算；超了之后这段时间里对的也不认，否则限不住猜。
    fn check_code(&mut self, id: u64, code: Option<&str>) -> bool {
        let Some((client, _)) = self.clients.get(&id) else {
            return false;
        };
        let attempt = self
            .attempts
            .entry(client.ip)
            .or_insert((Instant::now(), 0));
        if attempt.0.elapsed() > CODE_WINDOW {
            *attempt = (Instant::now(), 0);
        }
        let right = attempt.1 < CODE_ATTEMPTS && code == Some(self.code.as_str());
        if !right {
            attempt.1 += 1;
        }
        right
    }

    fn disconnect(&mut self, id: u64) {
        if let Some((_, Some(player))) = self.clients.remove(&id) {
            self.players[player].connection = None;
            self.send_players();
        }
    }

    // —— 牌桌 ——

    fn act(&mut self, player: usize, message: &Value) -> Result<(), Rejection> {
        let requests = message["do"].as_array().ok_or_else(invalid)?;
        for request in requests {
            let several = request["ids"].as_array().into_iter().flatten();
            let named = several.chain(request.get("id"));
            for id in named.clone().chain([&request["to"]["owner"]]) {
                // 看不见的东西对他来说不存在
                if let Some(id) = id.as_str().filter(|id| !self.is_seen(id, player)) {
                    return Err(Rejection {
                        error: "entity-missing",
                        name: Some(id.to_owned()),
                    });
                }
            }
            for id in named.filter_map(Value::as_str) {
                if let Some(other) = self.holder_of(id, player) {
                    return Err(self.taken(other));
                }
            }
        }
        let act = self
            .game
            .act(requests, &player_id(player), self.players[player].host)?;
        // 挪走或删掉就算放下了，客户端看到 `applied` 自己会知道
        if let Some(hold) = &mut self.players[player].hold {
            hold.ids.retain(|id| {
                !act.ops.iter().any(|op| {
                    let kind = &op["type"];
                    op["id"] == id.as_str() && (kind == "move" || kind == "delete")
                })
            });
            if hold.ids.is_empty() {
                self.players[player].hold = None;
            }
        }
        self.seq += 1;
        let at = now();
        let applied = |seen: Seen, viewer: usize| {
            let mut applied = json!({ "type": "applied", "seq": self.seq, "at": at });
            // 看不见的事只让编号接得上，不说是谁做的
            if seen != Seen::Nothing || viewer == player {
                applied["by"] = player_id(player).into();
                if let Some(reference) = message.get("ref") {
                    applied["ref"] = reference.clone();
                }
            }
            match seen {
                Seen::Ops => {
                    if !act.did.is_empty() {
                        applied["did"] = json!(act.did);
                    }
                    applied["ops"] = json!(act.ops);
                }
                Seen::Entities(entities) => applied["entities"] = entities.into(),
                Seen::Nothing => applied["ops"] = json!([]),
            }
            applied
        };
        let whole = applied(Seen::Ops, player);
        let after = &self.game.current;
        if is_open(&act.before) && is_open(after) {
            self.broadcast(&whole);
        } else {
            let views: Vec<(u64, Value)> = self
                .joined()
                .map(|(id, viewer)| {
                    let seen = change_seen_by(&act.before, after, &act.ops, &player_id(viewer));
                    (id, applied(seen, viewer))
                })
                .collect();
            for (id, view) in views {
                self.send(id, &view);
            }
        }
        self.record(whole);
        Ok(())
    }

    /// 某个人看不看得见它。
    fn is_seen(&self, id: &str, player: usize) -> bool {
        is_seen(&self.game.current, id, &player_id(player))
    }

    /// 换成手里拿着这些；别人先拿到的不给，其余的照给。
    fn hold(&mut self, player: usize, message: &Value) -> Result<(), Rejection> {
        let wanted = message["ids"].as_array().ok_or_else(invalid)?;
        let mut ids: Vec<String> = Vec::new();
        let mut blocked = None;
        let mut seen = HashSet::new();
        for id in wanted.iter().filter_map(Value::as_str) {
            let table = &self.game.current;
            if table.root() == Some(id)
                || !table.entities.contains_key(id)
                || !seen.insert(id)
                || !self.is_seen(id, player)
            {
                continue;
            }
            match self.holder_of(id, player) {
                Some(other) => blocked = Some(other),
                None => ids.push(id.to_owned()),
            }
        }
        if ids.is_empty() {
            self.let_go(player);
        } else {
            let at = |key: &str| message[key].as_f64().unwrap_or(0.0);
            let (x, y) = (at("x"), at("y"));
            self.players[player].hold = Some(Hold { ids, x, y });
            self.publish_held(player);
        }
        blocked.map_or(Ok(()), |other| Err(self.taken(other)))
    }

    fn drag(&mut self, id: u64, player: usize, message: &Value) {
        let (Some(x), Some(y)) = (message["x"].as_f64(), message["y"].as_f64()) else {
            return;
        };
        let Some(hold) = &mut self.players[player].hold else {
            return;
        };
        (hold.x, hold.y) = (x, y);
        let Some(Hold { ids, .. }) = &self.players[player].hold else {
            return;
        };
        let by = player_id(player);
        let text = Utf8Bytes::from(json!({ "type": "drag", "by": by, "x": x, "y": y }).to_string());
        for (other, (client, joined)) in &self.clients {
            // 只是过程，积压多了就少发几次，不能因为这个把人挤掉线
            let Some(viewer) = joined.filter(|_| *other != id) else {
                continue;
            };
            if client.tx.capacity() > QUEUE_LIMIT / 2
                && ids.iter().any(|id| self.is_seen(id, viewer))
            {
                let _ = client.tx.try_send(text.clone());
            }
        }
    }

    fn let_go(&mut self, player: usize) {
        if self.players[player].hold.take().is_some() {
            self.publish_held(player);
        }
    }

    fn publish_held(&mut self, player: usize) {
        let views: Vec<(u64, Value)> = self
            .joined()
            .map(|(id, viewer)| (id, self.held_message(player, viewer)))
            .collect();
        for (id, view) in views {
            self.send(id, &view);
        }
    }

    /// `viewer` 看到 `player` 手里拿着什么；`viewer` 看不见的不说。
    fn held_message(&self, player: usize, viewer: usize) -> Value {
        let mut message = json!({ "type": "held", "by": player_id(player), "ids": [] });
        if let Some(Hold { ids, x, y }) = &self.players[player].hold {
            let seen: Vec<&String> = ids.iter().filter(|id| self.is_seen(id, viewer)).collect();
            if !seen.is_empty() {
                message["ids"] = json!(seen);
                message["x"] = json!(x);
                message["y"] = json!(y);
            }
        }
        message
    }

    /// 除了 `me`，谁正拿着它，或者拿着装着它的东西。
    fn holder_of(&self, id: &str, me: usize) -> Option<usize> {
        let others: Vec<(usize, &Hold)> = self
            .players
            .iter()
            .enumerate()
            .filter(|(index, _)| *index != me)
            .filter_map(|(index, player)| Some((index, player.hold.as_ref()?)))
            .collect();
        if others.is_empty() {
            return None;
        }
        let entities = &self.game.current.entities;
        let mut current = id;
        // 牌桌文件里可能有环
        for _ in 0..=entities.len() {
            let holder = others
                .iter()
                .find(|(_, hold)| hold.ids.iter().any(|held| held == current));
            if let Some((index, _)) = holder {
                return Some(*index);
            }
            current = place_of(entities, current)?.0;
        }
        None
    }

    fn taken(&self, holder: usize) -> Rejection {
        Rejection {
            error: "held",
            name: Some(self.players[holder].name.clone()),
        }
    }

    fn control(&mut self, id: u64, player: usize, message: &Value) -> Result<(), Rejection> {
        if !self.players[player].host {
            return Err(rejection("not-host"));
        }
        let before = self.game.current.assets.clone();
        let reason = match message["do"].as_str() {
            Some("restart") => {
                self.game.restart(None);
                "restart"
            }
            Some("undo") if self.game.undo() => "undo",
            Some("redo") if self.game.redo() => "redo",
            Some("undo" | "redo") => return Err(rejection("nothing-to-undo")),
            Some("record-start") => return self.start_record(id),
            Some("record-stop") => {
                match self.end_record() {
                    Some(name) => self.record_stopped(&name),
                    None => self.send(id, &json!({ "type": "recording", "on": false })),
                }
                return Ok(());
            }
            _ => return Err(invalid()),
        };
        self.replaced(reason, &before);
        Ok(())
    }

    fn update(&mut self, table: Table, assets: Assets, restart: bool) {
        let before = self.game.current.assets.clone();
        let public = self.public.clone();
        let mut store = public
            .assets
            .write()
            .unwrap_or_else(PoisonError::into_inner);
        store.extend(assets);
        if restart {
            self.game.restart(Some(table));
        } else {
            self.game.update_objects(&table.objects, &store);
        }
        let used = self.game.used_assets();
        store.retain(|hash, _| used.contains(hash));
        // 后面写记录还要读
        drop(store);
        self.replaced(if restart { "restart" } else { "objects" }, &before);
    }

    /// 整桌换掉之后告诉所有人；图片清单变了，进度从头算。
    fn replaced(&mut self, reason: &str, before: &Arc<Vec<Value>>) {
        self.seq += 1;
        self.publish_state(reason);
        if *before != self.game.current.assets {
            for player in &mut self.players {
                player.done = 0;
            }
            self.send_players();
        }
    }

    fn publish_state(&mut self, reason: &str) {
        let views: Vec<(u64, Value)> = self
            .joined()
            .map(|(id, viewer)| (id, self.state_message(reason, Some(viewer))))
            .collect();
        for (id, view) in views {
            self.send(id, &view);
        }
        let whole = self.state_message(reason, None);
        self.record(whole);
    }

    /// 某个人看到的牌桌；不给是谁就是全部。
    fn state_seen_by(&self, viewer: Option<usize>) -> Value {
        let mut state = self.game.current.to_value();
        if let Some(viewer) = viewer {
            state["entities"] = seen_by(&self.game.current, &player_id(viewer)).into();
        }
        state
    }

    /// 换上整张牌桌的消息；不给是谁就是全部。
    fn state_message(&self, reason: &str, viewer: Option<usize>) -> Value {
        let table = &self.game.current;
        json!({
            "type": "state",
            "seq": self.seq,
            "reason": reason,
            "state": self.state_seen_by(viewer),
            "assets": *table.assets,
        })
    }

    // —— 玩家 ——

    fn progress(&mut self, player: usize, message: &Value) {
        // 总数对不上的是照旧清单报的，不算
        let total = self.game.current.assets.len() as u64;
        let (Some(done), Some(reported)) = (message["done"].as_u64(), message["total"].as_u64())
        else {
            return;
        };
        if reported == total && self.players[player].done != done.min(total) {
            self.players[player].done = done.min(total);
            self.players_soon();
        }
    }

    /// 变化看得出来才发。只是给人看的，不写进记录。
    fn measured(&mut self, id: u64, ping: u64) {
        let Some((_, Some(player))) = self.clients.get(&id) else {
            return;
        };
        let last = &mut self.players[*player].ping;
        if last.is_some_and(|last| last.abs_diff(ping) <= 5 + last / 4) {
            return;
        }
        *last = Some(ping);
        let players = self.player_list();
        self.broadcast(&json!({ "type": "players", "players": players }));
    }

    fn players_soon(&mut self) {
        self.players_due
            .get_or_insert_with(|| Instant::now() + PROGRESS_DELAY);
    }

    fn player_list(&self) -> Value {
        let total = self.game.current.assets.len();
        self.players
            .iter()
            .enumerate()
            .map(|(index, player)| {
                let mut entry = json!({ "id": player_id(index), "name": player.name });
                if player.host {
                    entry["host"] = true.into();
                }
                entry["online"] = player.connection.is_some().into();
                if let (Some(ping), Some(_)) = (player.ping, player.connection) {
                    entry["ping"] = ping.into();
                }
                entry["assets"] = json!({ "done": player.done, "total": total });
                entry
            })
            .collect()
    }

    fn send_players(&mut self) {
        self.players_due = None;
        for player in 0..self.players.len() {
            if self.players[player].connection.is_none() {
                self.let_go(player);
            }
        }
        let online = self
            .players
            .iter()
            .filter(|player| player.connection.is_some())
            .count();
        self.public.online.store(online, Ordering::Relaxed);
        self.publish(json!({ "type": "players", "players": self.player_list() }));
    }

    // —— 记录 ——

    fn start_record(&mut self, id: u64) -> Result<(), Rejection> {
        if let Some(recorder) = &self.recorder {
            let current = json!({ "type": "recording", "on": true, "name": recorder.name });
            self.send(id, &current);
            return Ok(());
        }
        let first = json!({
            "format": "ocrecord",
            "version": 1,
            "at": now(),
            "players": self.player_list(),
            "seq": self.seq,
            "state": self.game.current.to_value(),
            "assets": *self.game.current.assets,
        });
        let started = {
            let assets = self
                .public
                .assets
                .read()
                .unwrap_or_else(PoisonError::into_inner);
            Recorder::start(&self.records, &self.public.name, &first, &assets)
        };
        match started {
            Ok(recorder) => {
                let message = json!({ "type": "recording", "on": true, "name": recorder.name });
                self.recorder = Some(recorder);
                self.broadcast(&message);
                Ok(())
            }
            Err(error) => {
                // 错误原文带路径，只留在本机日志里
                eprintln!("Cannot start table record: {error}");
                Err(rejection("record-failed"))
            }
        }
    }

    /// 写完最后一行；返回这次记录的名字，没在记录就没有。
    fn end_record(&mut self) -> Option<String> {
        let recorder = self.recorder.take()?;
        let name = recorder.name.clone();
        if let Err(error) = recorder.end() {
            eprintln!("Cannot finish table record: {error}");
        }
        Some(name)
    }

    fn record_stopped(&mut self, name: &str) {
        self.broadcast(&json!({ "type": "recording", "on": false, "name": name }));
    }

    // —— 发送 ——

    /// 已经加入的连接，和各自是第几个玩家。
    fn joined(&self) -> impl Iterator<Item = (u64, usize)> + '_ {
        self.clients
            .iter()
            .filter_map(|(id, (_, player))| Some((*id, (*player)?)))
    }

    /// 发给所有人并写进记录。
    fn publish(&mut self, message: Value) {
        self.broadcast(&message);
        self.record(message);
    }

    /// 记录里是完整的，包括有人看不见的。
    fn record(&mut self, mut message: Value) {
        let Some(recorder) = &mut self.recorder else {
            return;
        };
        if message.get("at").is_none() {
            message["at"] = now().into();
        }
        let written = {
            let assets = self
                .public
                .assets
                .read()
                .unwrap_or_else(PoisonError::into_inner);
            recorder.write(&message, &assets)
        };
        if let Err(error) = written {
            // 写不下去就停止记录，并让大家看到已经停了
            eprintln!("Table record stopped: {error}");
            if let Some(recorder) = self.recorder.take() {
                self.record_stopped(&recorder.name);
            }
        }
    }

    fn broadcast(&mut self, message: &Value) {
        let text = Utf8Bytes::from(message.to_string());
        let joined: Vec<u64> = self.joined().map(|(id, _)| id).collect();
        for id in joined {
            self.push(id, text.clone());
        }
    }

    fn send(&mut self, id: u64, message: &Value) {
        self.push(id, message.to_string().into());
    }

    fn push(&mut self, id: u64, text: Utf8Bytes) {
        let Some((client, _)) = self.clients.get(&id) else {
            return;
        };
        if client.tx.try_send(text).is_ok() {
            return;
        }
        // 跟不上的断开；名单稍后再发，免得在广播中途又广播
        if let Some((client, player)) = self.clients.remove(&id) {
            let _ = client.kill.send(());
            if let Some(player) = player {
                self.players[player].connection = None;
                self.players_soon();
            }
        }
    }
}

fn player_id(index: usize) -> String {
    format!("p{}", index + 1)
}

fn rejection(error: &'static str) -> Rejection {
    Rejection { error, name: None }
}

fn invalid() -> Rejection {
    rejection("message-invalid")
}

/// 房主凭据和 `token`：128 位随机数。
pub fn random_key() -> String {
    format!("{:032x}", rand::random::<u128>())
}
