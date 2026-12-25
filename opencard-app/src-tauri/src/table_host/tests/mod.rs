//! 测试真的把主机开起来，用 WebSocket 客户端连上去；共用的牌桌和客户端在这里。

mod hosting;
mod panels;
mod play;
mod rules;

use std::path::Path;
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Map, Value};
use tempfile::TempDir;
use tokio::net::TcpStream;
use tokio::time::timeout;
use tokio_tungstenite::tungstenite::Message as Frame;
use tokio_tungstenite::{connect_async, MaybeTlsStream, WebSocketStream};

use super::{ops, Started, TableHost};

/// 数字按数值比，键的先后不管，数组先后有意义。
fn same(left: &Value, right: &Value) -> bool {
    match (left, right) {
        (Value::Number(left), Value::Number(right)) => left.as_f64() == right.as_f64(),
        (Value::Array(left), Value::Array(right)) => {
            left.len() == right.len() && left.iter().zip(right).all(|(a, b)| same(a, b))
        }
        (Value::Object(left), Value::Object(right)) => {
            left.len() == right.len()
                && left
                    .iter()
                    .all(|(key, a)| right.get(key).is_some_and(|b| same(a, b)))
        }
        _ => left == right,
    }
}

/// 像客户端那样把一串操作做到一份完整的牌桌上。
fn replay(state: &mut Value, ops: &[Value]) -> Result<(), ops::Rejection> {
    let root = state["root"].as_str().map(str::to_owned);
    let objects = state["objects"].as_object().cloned().unwrap_or_default();
    let mut nothing = Map::new();
    let entities = state["entities"].as_object_mut().unwrap_or(&mut nothing);
    ops.iter()
        .try_for_each(|op| ops::apply(root.as_deref(), &objects, entities, op))
}

fn write_image(path: &Path, shade: u8) {
    image::RgbImage::from_pixel(2, 2, image::Rgb([shade; 3]))
        .save(path)
        .unwrap();
}

/// 十张牌摞在 `deck`，一个六面骰在 `area`；牌有两张图，都是本机绝对路径。
fn sample(folder: &Path) -> Value {
    let (front, back) = (folder.join("front.png"), folder.join("back.png"));
    write_image(&front, 10);
    write_image(&back, 20);
    let cards: Vec<String> = (0..10).map(|index| format!("c{index}")).collect();
    let mut entities = Map::new();
    entities.insert(
        "table".into(),
        json!({ "object": "table", "slots": { "deck": cards, "area": ["die"] } }),
    );
    for card in &cards {
        entities.insert(card.clone(), json!({ "object": "card", "face": "back" }));
    }
    entities.insert(
        "die".into(),
        json!({ "object": "die", "face": "1", "x": 5, "y": 6 }),
    );
    let sides: Map<String, Value> = ["2", "1", "6", "5", "4", "3"]
        .iter()
        .map(|side| (side.to_string(), json!({ "w": 10, "h": 10 })))
        .collect();
    json!({
        "format": "ocstate", "version": 1, "root": "table",
        "objects": {
            "table": {
                "slots": { "deck": {}, "hand": {}, "area": {} },
                "faces": { "default": { "w": 600, "h": 400, "image": folder.join("missing.png") } },
            },
            "card": {
                "source": { "document": folder.join("牌.ocdocument") },
                "faces": {
                    "front": { "w": 63, "h": 88, "image": front },
                    "back": { "w": 63, "h": 88, "image": back },
                },
            },
            "die": { "faces": sides },
            "unresolved": folder.join("没换成定义.ocobject"),
        },
        "entities": entities,
    })
}

struct Hosted {
    folder: TempDir,
    host: TableHost,
    started: Started,
}

impl Hosted {
    async fn new() -> Self {
        let folder = TempDir::new().unwrap();
        let host = TableHost::default();
        let state = sample(folder.path());
        let records = folder.path().join("records");
        let started = host
            .start("逆时/巫师".into(), state, records.to_str().unwrap().into())
            .await
            .unwrap();
        Self {
            folder,
            host,
            started,
        }
    }

    fn state(&self) -> Value {
        sample(self.folder.path())
    }

    async fn peer(&self) -> Peer {
        Peer::open("127.0.0.1", self.started.port).await
    }

    async fn guest(&self, name: &str) -> Peer {
        let mut peer = self.peer().await;
        let code = &self.started.code;
        peer.join(json!({ "name": name, "code": code })).await;
        peer
    }

    async fn owner(&self) -> Peer {
        let mut peer = self.peer().await;
        let key = &self.started.host_key;
        let code = &self.started.code;
        peer.join(json!({ "name": "房主", "code": code, "hostKey": key }))
            .await;
        peer
    }

    async fn get(&self, path: &str) -> reqwest::Response {
        let url = format!("http://127.0.0.1:{}{path}", self.started.port);
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        client.get(url).send().await.unwrap()
    }
}

struct Peer {
    socket: WebSocketStream<MaybeTlsStream<TcpStream>>,
    welcome: Value,
    /// 收到过的全部原文。
    seen: Vec<String>,
}

impl Peer {
    async fn open(address: &str, port: u16) -> Self {
        let (socket, _) = connect_async(format!("ws://{address}:{port}/ws"))
            .await
            .unwrap();
        Self {
            socket,
            welcome: Value::Null,
            seen: Vec::new(),
        }
    }

    async fn send(&mut self, message: Value) {
        self.send_text(message.to_string()).await;
    }

    async fn send_text(&mut self, text: String) {
        self.socket.send(Frame::text(text)).await.unwrap();
    }

    async fn ask_to_join(&mut self, mut hello: Value) {
        hello["type"] = "join".into();
        if hello["version"].is_null() {
            hello["version"] = 1.into();
        }
        self.send(hello).await;
    }

    async fn join(&mut self, hello: Value) {
        self.ask_to_join(hello).await;
        self.welcome = self.next("welcome").await;
    }

    /// 下一条消息；连接断了返回 None。
    async fn any(&mut self) -> Option<Value> {
        loop {
            let frame = timeout(Duration::from_secs(10), self.socket.next())
                .await
                .expect("等不到消息");
            match frame {
                Some(Ok(Frame::Text(text))) => {
                    self.seen.push(text.to_string());
                    return Some(serde_json::from_str(&text).unwrap());
                }
                Some(Ok(Frame::Close(_)) | Err(_)) | None => return None,
                Some(Ok(_)) => {}
            }
        }
    }

    /// 等到下一条这种消息，中间的跳过。
    async fn next(&mut self, kind: &str) -> Value {
        loop {
            let message = self.any().await.expect("连接断了");
            if message["type"] == kind {
                return message;
            }
        }
    }

    async fn act(&mut self, ops: Value) -> Value {
        self.send(json!({ "type": "act", "ref": 7, "do": ops }))
            .await;
        self.next("applied").await
    }

    async fn rejected(&mut self, message: Value) -> Value {
        self.send(message).await;
        self.next("rejected").await
    }

    async fn control(&mut self, what: &str) {
        self.send(json!({ "type": "control", "ref": 8, "do": what }))
            .await;
    }

    async fn closed(&mut self) {
        while self.any().await.is_some() {}
    }
}
