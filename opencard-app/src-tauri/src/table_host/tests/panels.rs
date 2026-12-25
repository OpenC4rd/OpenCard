//! 按人过滤：别人看不见的东西，连编号都不能出现在他的连接里；照收到的一路做下来，得到的要和主机重新给的一样。

use serde_json::{json, Value};

use super::play::synced;
use super::{replay, same, Hosted, Peer};

const CARDS: [&str; 3] = ["c1", "c2", "c3"];

fn put(id: &str, owner: &str, slot: &str) -> Value {
    json!({ "type": "move", "id": id, "to": { "owner": owner, "slot": slot } })
}

fn bind(id: &str, player: Value) -> Value {
    json!({ "type": "bind", "id": id, "player": player })
}

/// 桌上放着两个面板 `mat` 和 `tray`，各有三个槽位：手牌隐藏，暗堆只说数量，明牌看得见。
fn with_panels(hosted: &Hosted) -> Value {
    let mut state = hosted.state();
    state["objects"]["mat"] = json!({
        "slots": { "hand": { "view": "hidden" }, "pile": { "view": "count" }, "shown": { "view": "someday" } },
        "faces": { "only": { "w": 100, "h": 50 } },
    });
    state["entities"]["mat"] = json!({ "object": "mat", "face": "only", "x": 1, "y": 2 });
    state["entities"]["tray"] = json!({ "object": "mat", "face": "only" });
    state["entities"]["table"]["slots"]["area"] = json!(["die", "mat", "tray"]);
    state
}

async fn opened() -> (Hosted, Peer, Peer, Peer) {
    let hosted = Hosted::new().await;
    hosted
        .host
        .update(with_panels(&hosted), true)
        .await
        .unwrap();
    let owner = hosted.owner().await;
    let ming = hosted.guest("小明").await;
    let hong = hosted.guest("小红").await;
    (hosted, owner, ming, hong)
}

/// 先收完别人之前做的，等到的才是自己这一条。
async fn act(peer: &mut Peer, ops: Value) -> Value {
    synced(peer).await;
    peer.act(ops).await
}

/// 照收到的消息一路做下来，和主机重新给他的比；返回那一份。
async fn follows(peer: &mut Peer) -> Value {
    let last = synced(peer).await["state"].clone();
    let mut state = peer.welcome["state"].clone();
    let mut seq = peer.welcome["seq"].as_u64().unwrap();
    for text in &peer.seen {
        let message: Value = serde_json::from_str(text).unwrap();
        match message["type"].as_str() {
            Some("applied") => {
                seq += 1;
                assert_eq!(message["seq"], seq);
                if let Some(ops) = message["ops"].as_array() {
                    replay(&mut state, ops).unwrap();
                    continue;
                }
                let entities = state["entities"].as_object_mut().unwrap();
                for (id, entity) in message["entities"].as_object().unwrap() {
                    match entity {
                        Value::Null => entities.shift_remove(id),
                        entity => entities.insert(id.clone(), entity.clone()),
                    };
                }
            }
            Some("state") if message["reason"] != "sync" => {
                state = message["state"].clone();
                seq = message["seq"].as_u64().unwrap();
            }
            _ => {}
        }
    }
    assert!(same(&state, &last), "跟着做得到 {state}\n主机给的是 {last}");
    last
}

/// 从第 `from` 条起收到的原文里没有这几个编号。
fn assert_silent(peer: &Peer, from: usize, ids: &[&str]) {
    for text in &peer.seen[from..] {
        for id in ids {
            assert!(!text.contains(&format!("\"{id}\"")), "{text}");
        }
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn hidden_slots_say_nothing_to_anyone_but_the_owner() {
    let (hosted, mut owner, mut ming, mut hong) = opened().await;
    owner.control("record-start").await;
    act(&mut ming, json!([bind("mat", json!("p2"))])).await;
    let moves: Vec<Value> = CARDS.iter().map(|id| put(id, "mat", "hand")).collect();
    assert_eq!(act(&mut ming, json!(moves)).await["ops"], json!(moves));
    // 桌上少了什么是看得见的，也只看得见这些
    hong.next("applied").await;
    let gone = hong.next("applied").await;
    let left = &gone["entities"]["table"]["slots"]["deck"];
    assert_eq!(left.as_array().unwrap().len(), 7);
    assert_eq!(gone["entities"]["c1"], Value::Null);
    assert!(gone["entities"].get("mat").is_none() && gone["ops"].is_null());
    assert_eq!(gone["by"], "p2");

    // 从这里往后，小红、房主和后来的人收到的任何东西里都不该有这几张牌
    synced(&mut hong).await;
    synced(&mut owner).await;
    let from = [hong.seen.len(), owner.seen.len()];
    act(&mut ming, json!([{ "type": "shuffle", "ids": CARDS }])).await;
    act(&mut ming, json!([{ "type": "face", "id": "c1", "face": "front" }, { "type": "rotate", "id": "c2", "rotation": 90 }]))
        .await;
    ming.send(json!({ "type": "hold", "ids": ["c1", "c3"], "x": 31, "y": 32 }))
        .await;
    ming.send(json!({ "type": "drag", "x": 33, "y": 34 })).await;
    act(&mut ming, json!([{ "type": "roll", "ids": ["c3"] }])).await;
    let mut late = hosted.guest("小刚").await;
    assert_eq!(late.welcome["held"], json!([]));
    for what in ["undo", "redo"] {
        owner.control(what).await;
        owner.next("state").await;
    }
    hosted
        .host
        .update(with_panels(&hosted), false)
        .await
        .unwrap();
    for (peer, from) in [(&mut hong, from[0]), (&mut owner, from[1]), (&mut late, 0)] {
        follows(peer).await;
        assert_silent(peer, from, &CARDS);
        for text in &peer.seen[from..] {
            assert!(!text.contains("\"drag\""));
            let is_quiet = text.contains("\"ops\":[]") && !text.contains("\"by\"");
            assert!(!text.contains("\"applied\"") || is_quiet, "{text}");
        }
    }
    // 他自己什么都看得见，主机的记录里也都有
    let mine = follows(&mut ming).await;
    assert_eq!(mine["entities"]["c2"]["rotation"], 90);
    hosted.host.stop().await;
    let records = std::fs::read_dir(hosted.folder.path().join("records")).unwrap();
    let record = records.map(|entry| entry.unwrap().path()).next().unwrap();
    let text = std::fs::read_to_string(record.join("record.jsonl")).unwrap();
    assert!(text.contains("\"shuffle\"") && text.contains("\"slot\":\"hand\""));
}

#[tokio::test(flavor = "multi_thread")]
async fn counted_slots_only_say_how_many() {
    let (_hosted, _owner, mut ming, mut hong) = opened().await;
    act(&mut ming, json!([bind("mat", json!("p2"))])).await;
    let moves: Vec<Value> = CARDS.iter().map(|id| put(id, "mat", "pile")).collect();
    act(&mut ming, json!(moves)).await;
    let seen = follows(&mut hong).await;
    assert_eq!(seen["entities"]["mat"]["counts"], json!({ "pile": 3 }));
    let from = hong.seen.len();
    // 数量没变就什么都不说
    act(&mut ming, json!([{ "type": "shuffle", "ids": CARDS }])).await;
    assert_eq!(hong.next("applied").await["ops"], json!([]));
    follows(&mut hong).await;
    assert_silent(&hong, from, &CARDS);
    act(&mut ming, json!([put("c1", "table", "deck")])).await;
    let seen = follows(&mut hong).await;
    assert_eq!(seen["entities"]["mat"]["counts"], json!({ "pile": 2 }));
    assert_silent(&hong, from, &["c2", "c3"]);
    act(
        &mut ming,
        json!([put("c2", "mat", "hand"), put("c3", "mat", "hand")]),
    )
    .await;
    let seen = follows(&mut hong).await;
    assert!(seen["entities"]["mat"].get("counts").is_none());
    let mine = follows(&mut ming).await;
    assert!(mine["entities"]["mat"].get("counts").is_none());
}

/// 没写和不认识的呈现方式都是看得见，操作原样发给所有人。
#[tokio::test(flavor = "multi_thread")]
async fn open_slots_are_shared_as_they_are() {
    let (_hosted, _owner, mut ming, mut hong) = opened().await;
    let op = put("c1", "mat", "shown");
    act(&mut ming, json!([op])).await;
    assert_eq!(hong.next("applied").await["ops"], json!([op]));
    act(
        &mut ming,
        json!([{ "type": "face", "id": "c1", "face": "front" }]),
    )
    .await;
    assert!(same(&follows(&mut hong).await, &follows(&mut ming).await));
}

#[tokio::test(flavor = "multi_thread")]
async fn what_is_seen_follows_who_owns_it() {
    let (_hosted, mut owner, mut ming, mut hong) = opened().await;
    // 没有主人的，放进去以后谁都看不见，包括放的人和房主
    let ops = json!([put("c1", "mat", "hand"), put("c2", "mat", "pile")]);
    let dealt = act(&mut ming, ops).await;
    assert_eq!((&dealt["ref"], &dealt["by"]), (&json!(7), &json!("p2")));
    assert_eq!(dealt["entities"]["c1"], Value::Null);
    for peer in [&mut owner, &mut ming, &mut hong] {
        let seen = follows(peer).await;
        assert!(seen["entities"].get("c1").is_none() && seen["entities"].get("c2").is_none());
        assert_eq!(seen["entities"]["mat"]["counts"], json!({ "pile": 1 }));
    }
    let from = hong.seen.len();
    act(&mut ming, json!([bind("mat", json!("p2"))])).await;
    let mine = follows(&mut ming).await;
    assert_eq!(
        mine["entities"]["mat"]["slots"],
        json!({ "hand": ["c1"], "pile": ["c2"] })
    );
    assert!(mine["entities"]["mat"].get("counts").is_none());
    assert_eq!(
        hong.next("applied").await["ops"],
        json!([bind("mat", json!("p2"))])
    );

    // 别人的抢不走，也解不掉、删不掉，看不见的东西对他来说不存在
    let mut refused = Vec::new();
    for op in [
        bind("mat", json!("p3")),
        bind("mat", Value::Null),
        json!({ "type": "delete", "id": "mat" }),
        bind("tray", json!("p2")),
        bind("c1", json!("p3")),
        put("c1", "table", "deck"),
        json!({ "type": "roll", "ids": ["die", "c1"] }),
        put("c3", "c1", "any"),
    ] {
        let act = json!({ "type": "act", "ref": 5, "do": [op] });
        let answer = hong.rejected(act).await;
        refused.push(answer["error"].as_str().unwrap().to_owned());
    }
    assert_eq!(refused[..4], ["owned"; 4]);
    assert!(refused[4..].iter().all(|error| error == "entity-missing"));
    follows(&mut hong).await;
    let told: Vec<&String> = hong.seen[from..]
        .iter()
        .filter(|text| !text.contains("\"rejected\""))
        .collect();
    assert!(!told
        .iter()
        .any(|text| text.contains("\"c1\"") || text.contains("\"c2\"")));

    // 房主能替他解除，那以后他自己也看不见了；别人绑定了就归别人
    act(&mut owner, json!([bind("mat", Value::Null)])).await;
    assert!(follows(&mut ming).await["entities"].get("c1").is_none());
    act(&mut hong, json!([bind("mat", json!("p3"))])).await;
    let hers = follows(&mut hong).await;
    assert_eq!(hers["entities"]["c1"]["object"], "card");
    follows(&mut ming).await;
    follows(&mut owner).await;
}

/// 装着东西的东西整个进出：外面一层看不见，里面的都看不见；露出来时，里面自己藏着的仍然藏着。
#[tokio::test(flavor = "multi_thread")]
async fn nesting_follows_every_container() {
    let (_hosted, mut owner, mut ming, mut hong) = opened().await;
    act(&mut ming, json!([bind("mat", json!("p2"))])).await;
    act(
        &mut hong,
        json!([
            bind("tray", json!("p3")),
            put("c1", "tray", "hand"),
            put("c2", "tray", "pile"),
            put("c3", "tray", "shown")
        ]),
    )
    .await;
    follows(&mut hong).await;
    act(&mut ming, json!([put("tray", "mat", "hand")])).await;
    // 小红看不见小明的手牌，自己的面板放进去也一样
    for peer in [&mut hong, &mut owner] {
        let seen = follows(peer).await;
        for id in ["tray", "c1", "c2", "c3"] {
            assert!(seen["entities"].get(id).is_none(), "{id}");
        }
    }
    let seen = follows(&mut ming).await;
    assert_eq!(
        seen["entities"]["tray"]["slots"],
        json!({ "shown": ["c3"] })
    );
    assert_eq!(seen["entities"]["tray"]["counts"], json!({ "pile": 1 }));
    let from = [ming.seen.len(), owner.seen.len()];
    act(&mut ming, json!([put("tray", "table", "area")])).await;
    let hers = follows(&mut hong).await;
    assert_eq!(hers["entities"]["tray"]["slots"]["hand"], json!(["c1"]));
    follows(&mut ming).await;
    follows(&mut owner).await;
    assert_silent(&ming, from[0], &["c1", "c2"]);
    assert_silent(&owner, from[1], &["c1", "c2"]);
    // 删掉以后里面的留在桌外，谁都看得见
    act(&mut hong, json!([{ "type": "delete", "id": "tray" }])).await;
    let left = follows(&mut hong).await;
    assert_eq!(left["entities"]["c1"]["object"], "card");
    assert!(same(&left, &follows(&mut owner).await));
}

/// 牌桌没带能藏东西的物体时，主机补上一种；加上桌就是普通的新建。
#[tokio::test(flavor = "multi_thread")]
async fn panels_are_added_like_anything_else_and_survive_a_restart() {
    let hosted = Hosted::new().await;
    let mut owner = hosted.owner().await;
    let mut ming = hosted.guest("小明").await;
    let object = &owner.welcome["state"]["objects"]["octable-panel"];
    assert_eq!(object["slots"]["hand"]["view"], "hidden");
    let place = json!({ "owner": "table", "slot": "area", "x": 30, "y": 40 });
    let create = json!({ "type": "create", "id": "e1", "object": "octable-panel", "to": place });
    act(&mut owner, json!([create])).await;
    ming.next("applied").await;
    act(
        &mut ming,
        json!([bind("e1", json!("p2")), put("c1", "e1", "hand")]),
    )
    .await;
    follows(&mut owner).await;

    // 撤销和重做是整张桌子的上一步，绑定也算
    owner.control("undo").await;
    let undone = ming.next("state").await;
    assert!(undone["state"]["entities"]["e1"].get("player").is_none());
    owner.control("redo").await;
    let redone = ming.next("state").await;
    assert_eq!(redone["state"]["entities"]["c1"]["object"], "card");
    let from = owner.seen.len();
    for renewed in [false, true] {
        if renewed {
            hosted.host.update(hosted.state(), true).await.unwrap();
        } else {
            owner.control("restart").await;
        }
        let state = ming.next("state").await["state"].clone();
        let expected = json!({
            "object": "octable-panel", "face": "default", "x": 30, "y": 40, "player": "p2",
        });
        assert!(same(&state["entities"]["e1"], &expected));
        assert_eq!(
            state["entities"]["table"]["slots"]["area"],
            json!(["e1", "die"])
        );
        let deck = &state["entities"]["table"]["slots"]["deck"];
        assert_eq!(deck.as_array().unwrap().len(), 10);
    }
    follows(&mut owner).await;
    assert!(owner.seen.len() > from);
    // 自己带着的就不补
    hosted
        .host
        .update(with_panels(&hosted), true)
        .await
        .unwrap();
    let state = ming.next("state").await;
    assert!(state["state"]["objects"].get("octable-panel").is_none());
}
