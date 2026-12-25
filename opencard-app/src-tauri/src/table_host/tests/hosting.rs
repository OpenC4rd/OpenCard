//! 主机的事：加入、玩家、图片、记录、局域网、关闭。

use std::path::PathBuf;
use std::time::Duration;

use futures_util::StreamExt;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tokio::time::{timeout, Instant};

use super::super::{lan_addresses, CONNECTION_LIMIT};
use super::{same, write_image, Hosted, Peer};

async fn refusal(hosted: &Hosted, hello: Value) -> Value {
    let mut peer = hosted.peer().await;
    peer.ask_to_join(hello).await;
    let message = peer.next("refused").await;
    peer.closed().await;
    message["reason"].clone()
}

#[tokio::test(flavor = "multi_thread")]
async fn joining_needs_the_version_and_the_code() {
    let hosted = Hosted::new().await;
    let code = hosted.started.code.clone();
    assert_eq!(code.len(), 6);
    assert_eq!(
        refusal(&hosted, json!({ "version": 2, "code": code })).await,
        "version"
    );
    assert_eq!(refusal(&hosted, json!({ "name": "没带码" })).await, "code");

    let mut early = hosted.peer().await;
    early.send(json!({ "type": "sync" })).await;
    early.closed().await;
    assert!(early.seen.is_empty());

    let guest = hosted.guest("小明").await;
    let welcome = &guest.welcome;
    assert_eq!(welcome["version"], 1);
    assert_eq!(welcome["you"], "p1");
    assert_eq!(welcome["seq"], 0);
    assert_eq!(welcome["recording"], false);
    assert_eq!(
        welcome["players"],
        json!([{ "id": "p1", "name": "小明", "online": true, "assets": { "done": 0, "total": 2 } }])
    );
    let token = welcome["token"].as_str().unwrap();
    assert_eq!(token.len(), 32);

    // 猜太多次之后对的也不认，但认得的人和房主不受连累
    for _ in 0..10 {
        assert_eq!(refusal(&hosted, json!({ "code": "x" })).await, "code");
    }
    assert_eq!(refusal(&hosted, json!({ "code": code })).await, "code");
    hosted.owner().await;
    hosted.peer().await.join(json!({ "token": token })).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn rejoining_with_a_token_takes_over_the_old_connection() {
    let hosted = Hosted::new().await;
    let mut old = hosted.guest("小明").await;
    let mut other = hosted.guest("小红").await;
    let token = old.welcome["token"].clone();
    let mut new = hosted.peer().await;
    let code = &hosted.started.code;
    new.join(json!({ "name": "小明二", "code": code, "token": token }))
        .await;
    assert_eq!(new.welcome["you"], old.welcome["you"]);
    assert_eq!(new.welcome["token"], token);
    assert_eq!(old.next("refused").await["reason"], "replaced");
    old.closed().await;
    // 旧连接晚到的断开不能把新的算成离线
    tokio::time::sleep(Duration::from_millis(700)).await;
    new.act(json!([{ "type": "roll", "ids": ["die"] }])).await;
    other.next("applied").await;
    let last = other
        .seen
        .iter()
        .rfind(|text| text.contains("\"players\""))
        .unwrap();
    let last: Value = serde_json::from_str(last).unwrap();
    assert_eq!(last["players"][0]["name"], "小明二");
    assert_eq!(last["players"][0]["online"], true);
    assert_eq!(last["players"].as_array().unwrap().len(), 2);

    drop(new);
    while other.next("players").await["players"][0]["online"] != false {}

    // 房主只有一个，换个连接还是他
    let owner = hosted.owner().await;
    let again = hosted.owner().await;
    assert_eq!(owner.welcome["you"], again.welcome["you"]);
    let players = again.welcome["players"].as_array().unwrap();
    assert_eq!(players[2]["host"], true);
    assert!(players[0].get("host").is_none());
}

#[tokio::test(flavor = "multi_thread")]
async fn sixteen_players_online_is_the_limit() {
    let hosted = Hosted::new().await;
    let mut peers = Vec::new();
    for index in 0..16 {
        peers.push(hosted.guest(&format!("玩家{index}")).await);
    }
    let hello = json!({ "code": hosted.started.code });
    assert_eq!(refusal(&hosted, hello).await, "full");
    let info: Value = hosted.get("/octable").await.json().await.unwrap();
    assert_eq!(info["players"], 16);
    // 只算在线的：走了一个就有位置
    drop(peers.pop());
    while peers[0].next("players").await["players"][15]["online"] != false {}
    hosted.guest("后来的").await;
}

#[tokio::test(flavor = "multi_thread")]
async fn progress_is_shared_and_stale_reports_are_ignored() {
    let hosted = Hosted::new().await;
    let (mut one, mut two) = (hosted.guest("一").await, hosted.guest("二").await);
    one.send(json!({ "type": "assets", "done": 5, "total": 52 }))
        .await;
    one.send(json!({ "type": "assets", "done": 1, "total": 2 }))
        .await;
    let done = loop {
        let players = two.next("players").await;
        let done = players["players"][0]["assets"].clone();
        if done["done"] != 0 {
            break done;
        }
    };
    assert_eq!(done, json!({ "done": 1, "total": 2 }));
}

#[tokio::test(flavor = "multi_thread")]
async fn http_serves_the_page_info_and_images() {
    let hosted = Hosted::new().await;
    let guest = hosted.guest("一").await;
    let page = hosted.get("/").await;
    assert_eq!(page.headers()["content-type"], "text/html; charset=utf-8");
    assert_eq!(page.headers()["access-control-allow-origin"], "*");

    let info = hosted.get("/octable").await;
    assert_eq!(info.headers()["access-control-allow-origin"], "*");
    let info: Value = info.json().await.unwrap();
    assert_eq!(
        info,
        json!({ "protocol": "octable", "version": 1, "name": "逆时/巫师", "players": 1 })
    );

    let assets = guest.welcome["assets"].as_array().unwrap().clone();
    assert_eq!(assets.len(), 2);
    // 原文件之后被改掉，哈希对应的内容也不变
    write_image(&hosted.folder.path().join("front.png"), 200);
    for entry in assets {
        let hash = entry["hash"].as_str().unwrap();
        let response = hosted.get(&format!("/assets/{hash}")).await;
        let headers = response.headers().clone();
        assert_eq!(headers["content-type"], "image/png");
        assert_eq!(
            headers["cache-control"],
            "public, max-age=31536000, immutable"
        );
        assert_eq!(headers["access-control-allow-origin"], "*");
        let bytes = response.bytes().await.unwrap();
        assert_eq!(entry["bytes"], bytes.len());
        assert_eq!(format!("{:x}", Sha256::digest(&bytes)), hash);
    }
    let missing = hosted.get("/assets/nothing").await;
    assert_eq!(missing.status(), 404);
    assert_eq!(missing.headers()["access-control-allow-origin"], "*");
}

fn records(hosted: &Hosted) -> Vec<PathBuf> {
    let folder = hosted.folder.path().join("records");
    let mut found: Vec<PathBuf> = std::fs::read_dir(folder)
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .collect();
    found.sort();
    found
}

fn lines(record: &std::path::Path) -> Vec<Value> {
    let text = std::fs::read_to_string(record.join("record.jsonl")).unwrap();
    text.lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect()
}

#[tokio::test(flavor = "multi_thread")]
async fn records_hold_everything_needed_to_replay() {
    let hosted = Hosted::new().await;
    let mut owner = hosted.owner().await;
    let mut guest = hosted.guest("二").await;
    owner.act(json!([{ "type": "roll", "ids": ["die"] }])).await;
    owner.control("record-start").await;
    let on = guest.next("recording").await;
    assert_eq!(on["on"], true);
    let name = on["name"].as_str().unwrap().to_owned();
    assert!(
        name.starts_with("逆时_巫师_") && name.ends_with(".ocrecord"),
        "{name}"
    );
    assert_eq!(hosted.guest("三").await.welcome["recording"], true);

    let applied = owner
        .act(json!([{ "type": "shuffle", "ids": ["c1", "c2"] }]))
        .await;
    let mut next = hosted.state();
    write_image(&hosted.folder.path().join("back.png"), 77);
    next["objects"]["die"]["faces"]["1"]["w"] = 11.into();
    hosted.host.update(next, false).await.unwrap();
    let state = owner.next("state").await;
    owner.control("record-stop").await;
    assert_eq!(
        guest.next("recording").await,
        json!({ "type": "recording", "on": false, "name": name })
    );
    owner.act(json!([{ "type": "roll", "ids": ["die"] }])).await;

    let record = &records(&hosted)[0];
    assert_eq!(record.file_name().unwrap().to_str().unwrap(), name);
    let lines = lines(record);
    let first = &lines[0];
    assert_eq!(first["format"], "ocrecord");
    assert_eq!(first["version"], 1);
    assert_eq!(first["seq"], 1);
    assert_eq!(first["players"].as_array().unwrap().len(), 2);
    assert!(lines.iter().all(|line| line["at"].is_i64()));
    assert!(lines.contains(&applied));
    let recorded = lines.iter().rfind(|line| line["type"] == "state").unwrap();
    assert!(same(&recorded["state"], &state["state"]));
    assert!(lines.iter().any(|line| line["type"] == "players"));
    assert_eq!(lines.last().unwrap()["type"], "end");
    // 停下之后的不写；开始时的两张加上中途新增的一张都在
    assert_eq!(
        lines
            .iter()
            .filter(|line| line["type"] == "applied")
            .count(),
        1
    );
    let images: Vec<_> = std::fs::read_dir(record.join("assets")).unwrap().collect();
    assert_eq!(images.len(), 3);
    for asset in state["assets"].as_array().unwrap() {
        let file = format!("{}.png", asset["hash"].as_str().unwrap());
        assert!(record.join("assets").join(file).is_file());
    }

    // 同一分钟再记一次不重名，关主机也写完最后一行
    owner.control("record-start").await;
    owner.next("recording").await;
    hosted.host.stop().await;
    let all = records(&hosted);
    assert_eq!(all.len(), 2);
    for record in &all {
        assert_eq!(self::lines(record).last().unwrap()["type"], "end");
    }

    // 发出去的和记下来的都不带本机路径
    owner.closed().await;
    guest.closed().await;
    let path = hosted.folder.path().to_str().unwrap();
    let written = all
        .iter()
        .map(|record| std::fs::read_to_string(record.join("record.jsonl")).unwrap());
    for text in owner.seen.into_iter().chain(guest.seen).chain(written) {
        assert!(!text.contains(path), "{text}");
        assert!(
            !text.contains(".ocobject") && !text.contains(".ocdocument"),
            "{text}"
        );
        assert!(!text.contains("missing.png"), "{text}");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_record_that_cannot_be_written_is_reported() {
    let hosted = Hosted::new().await;
    let mut owner = hosted.owner().await;
    std::fs::write(hosted.folder.path().join("records"), "占位").unwrap();
    owner.control("record-start").await;
    assert_eq!(
        owner.next("rejected").await,
        json!({ "type": "rejected", "ref": 8, "error": "record-failed" })
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn closing_tells_everyone_and_frees_the_port() {
    let hosted = Hosted::new().await;
    let mut owner = hosted.owner().await;
    let mut guest = hosted.guest("二").await;
    // 换一张牌桌会先关掉旧的，记录照样写完
    owner.control("record-start").await;
    owner.next("recording").await;
    let folder = hosted.folder.path().join("records");
    let next = hosted
        .host
        .start(
            "新的".into(),
            hosted.state(),
            folder.to_str().unwrap().into(),
        )
        .await
        .unwrap();
    guest.next("closed").await;
    guest.closed().await;
    assert_ne!(next.host_key, hosted.started.host_key);
    assert_eq!(lines(&records(&hosted)[0]).last().unwrap()["type"], "end");

    // 房主从牌桌里关，应用那边再停也没事
    let mut owner = Peer::open("127.0.0.1", next.port).await;
    owner.join(json!({ "hostKey": next.host_key })).await;
    owner.control("close").await;
    owner.next("closed").await;
    owner.closed().await;
    assert!(hosted.host.update(hosted.state(), true).await.is_err());
    hosted.host.stop().await;
    hosted.host.stop().await;
    let refused = tokio::net::TcpStream::connect(("127.0.0.1", next.port)).await;
    assert!(refused.is_err());
}

#[tokio::test(flavor = "multi_thread")]
async fn sharing_opens_and_closes_the_local_network() {
    let hosted = Hosted::new().await;
    let port = hosted.started.port;
    assert!(hosted.host.share(false).await.unwrap().addresses.is_empty());
    let Some(ip) = lan_addresses().unwrap().first().map(ToString::to_string) else {
        // 没有联网的机器上只能确认会说明原因
        assert!(hosted.host.share(true).await.is_err());
        return;
    };
    let reach = || async { tokio::net::TcpStream::connect((ip.as_str(), port)).await };
    assert!(reach().await.is_err());
    let mut inside = hosted.guest("本机").await;
    for _ in 0..2 {
        let shared = hosted.host.share(true).await.unwrap();
        assert!(shared.addresses.contains(&ip));
        assert!(!shared.addresses.iter().any(|ip| ip.starts_with("127.")));
        // 再开一次还是同一批
        assert_eq!(
            hosted.host.share(true).await.unwrap().addresses,
            shared.addresses
        );
        let mut outside = Peer::open(&ip, port).await;
        outside.join(json!({ "code": hosted.started.code })).await;
        assert!(hosted.host.share(false).await.unwrap().addresses.is_empty());
        outside.closed().await;
        assert!(reach().await.is_err());
    }
    inside
        .act(json!([{ "type": "roll", "ids": ["die"] }]))
        .await;
}

/// 主机自己量往返时间，客户端只要会回 WebSocket 的 pong。
#[tokio::test(flavor = "multi_thread")]
async fn everyone_sees_each_others_latency() {
    let hosted = Hosted::new().await;
    let mut peer = hosted.guest("小明").await;
    assert!(peer.welcome["players"][0]["ping"].is_null());
    while !peer.next("players").await["players"][0]["ping"].is_u64() {}
}

/// 只连上不加入的会被断开，光回 pong 拖不住。
#[tokio::test(flavor = "multi_thread")]
async fn someone_who_never_joins_is_turned_away() {
    let hosted = Hosted::new().await;
    let mut idle = hosted.peer().await;
    let gone = async { while let Some(Ok(_)) = idle.socket.next().await {} };
    timeout(Duration::from_secs(14), gone).await.unwrap();
}

/// 空连接占满以后，本机照常能用，局域网的人空出来就能进。
#[tokio::test(flavor = "multi_thread")]
async fn idle_connections_cannot_use_up_the_host() {
    let hosted = Hosted::new().await;
    let Some(ip) = lan_addresses().unwrap().first().copied() else {
        return;
    };
    hosted.host.share(true).await.unwrap();
    let address = (ip, hosted.started.port);
    let mut idle = Vec::new();
    for _ in 0..CONNECTION_LIMIT {
        idle.push(tokio::net::TcpStream::connect(address).await.unwrap());
    }
    tokio::time::sleep(Duration::from_millis(200)).await;
    let ip = ip.to_string();
    let late = tokio::spawn(async move { Peer::open(&ip, address.1).await });
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert!(!late.is_finished());
    hosted.owner().await;
    drop(idle);
    timeout(Duration::from_secs(5), late)
        .await
        .unwrap()
        .unwrap();
}

/// 一个人收着不读，别人照常玩，他自己被断开。
#[tokio::test(flavor = "multi_thread")]
async fn a_stuck_client_does_not_hold_up_the_others() {
    let hosted = Hosted::new().await;
    let stuck = hosted.guest("卡住").await;
    let mut peer = hosted.guest("正常").await;
    let padding = "x".repeat(200_000);
    let started = Instant::now();
    for _ in 0..400 {
        peer.act(json!([{ "type": "rotate", "id": "die", "rotation": 90, "note": padding }]))
            .await;
        peer.seen.clear();
    }
    assert!(started.elapsed() < Duration::from_secs(30));
    let offline = async { while peer.next("players").await["players"][0]["online"] != false {} };
    // 可能在上面的循环里就已经断开了，那时名单也已经收过
    let info: Value = hosted.get("/octable").await.json().await.unwrap();
    if info["players"] != 1 {
        timeout(Duration::from_secs(5), offline).await.unwrap();
    }
    drop(stuck);
}

/// 关掉局域网时，不收消息的人也要断开，不能因为写不出去就一直挂着。
#[tokio::test(flavor = "multi_thread")]
async fn turning_sharing_off_also_drops_a_stuck_client() {
    let hosted = Hosted::new().await;
    let Some(ip) = lan_addresses().unwrap().first().map(ToString::to_string) else {
        return;
    };
    hosted.host.share(true).await.unwrap();
    let mut outside = Peer::open(&ip, hosted.started.port).await;
    outside.join(json!({ "code": hosted.started.code })).await;
    let mut peer = hosted.guest("正常").await;
    let padding = "x".repeat(200_000);
    // 写满网络缓冲，但没到队列上限
    for _ in 0..100 {
        peer.act(json!([{ "type": "rotate", "id": "die", "rotation": 90, "note": padding }]))
            .await;
        peer.seen.clear();
    }
    hosted.host.share(false).await.unwrap();
    tokio::time::sleep(Duration::from_secs(3)).await;
    let mut received = 0;
    while let Some(message) = outside.any().await {
        received += usize::from(message["type"] == "applied");
    }
    assert!(received < 100, "没有真的卡住：{received}");
}
