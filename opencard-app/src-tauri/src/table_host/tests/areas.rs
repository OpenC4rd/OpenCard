//! 玩家区域：里面的东西和对它们做的事，别人的连接里一个字都不能出现。

use serde_json::{json, Value};

use super::play::synced;
use super::{replay, same, Hosted, Peer};

fn put(id: &str, slot: &str) -> Value {
    json!({ "type": "move", "id": id, "to": { "owner": "table", "slot": slot } })
}

/// 别人的客户端照收到的消息一路做下来，得到的要和主机重新给他的一样。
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
                replay(&mut state, message["ops"].as_array().unwrap()).unwrap();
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

#[tokio::test(flavor = "multi_thread")]
async fn everyone_gets_an_area_below_the_table() {
    let hosted = Hosted::new().await;
    let mut first = hosted.guest("一").await;
    let slot = |state: &Value, name: &str| {
        let object = &state["objects"]["table"];
        assert_eq!(
            object["slots"].get(name).is_some(),
            object["faces"]["default"]["layout"].get(name).is_some()
        );
        object["faces"]["default"]["layout"][name].clone()
    };
    let mine = slot(&first.welcome["state"], "octable-p1");
    assert_eq!(
        (&mine["player"], &mine["arrange"]),
        (&json!("p1"), &json!("free"))
    );
    assert!(mine["y"].as_f64().unwrap() > 400.0);
    assert!(slot(&first.welcome["state"], "octable-p2").is_null());

    let second = hosted.guest("二").await;
    let state = first.next("state").await;
    assert_eq!(
        (&state["reason"], &state["seq"]),
        (&json!("players"), &json!(0))
    );
    assert!(slot(&state["state"], "octable-p2")["x"].as_f64() > mine["x"].as_f64());
    assert!(!slot(&second.welcome["state"], "octable-p1").is_null());
    // 同一个人再加入，还是原来那块
    let token = second.welcome["token"].clone();
    let mut again = hosted.peer().await;
    again.join(json!({ "token": token })).await;
    assert!(slot(&again.welcome["state"], "octable-p3").is_null());
}

#[tokio::test(flavor = "multi_thread")]
async fn nothing_done_inside_an_area_reaches_anyone_else() {
    let hosted = Hosted::new().await;
    let mut owner = hosted.owner().await;
    let mut ming = hosted.guest("小明").await;
    let mut hong = hosted.guest("小红").await;
    owner.control("record-start").await;
    let cards = ["c1", "c2", "c3"];
    let moves: Vec<Value> = cards.iter().map(|id| put(id, "octable-p2")).collect();
    let own = ming.act(json!(moves)).await;
    assert_eq!(own["ops"], json!(moves));
    // 桌上少了什么是看得见的，也只看得见这些
    let gone = hong.next("applied").await;
    let deletes: Vec<Value> = cards
        .iter()
        .map(|id| json!({ "type": "delete", "id": id }))
        .collect();
    assert_eq!((&gone["by"], &gone["ops"]), (&json!("p2"), &json!(deletes)));

    // 从这里往后，小红和房主收到的任何东西里都不该有这几张牌
    synced(&mut hong).await;
    synced(&mut owner).await;
    let from = [hong.seen.len(), owner.seen.len()];
    ming.act(json!([{ "type": "shuffle", "ids": cards }])).await;
    ming.act(json!([{ "type": "face", "id": "c1", "face": "front" }, { "type": "rotate", "id": "c2", "rotation": 90 }]))
        .await;
    ming.send(json!({ "type": "hold", "ids": ["c1", "c3"], "x": 31, "y": 32 }))
        .await;
    ming.send(json!({ "type": "drag", "x": 33, "y": 34 })).await;
    ming.act(json!([{ "type": "roll", "ids": ["c3"] }])).await;
    let late = hosted.guest("小刚").await;
    assert_eq!(late.welcome["held"], json!([]));
    ming.act(json!([{ "type": "move", "id": "c1", "to": { "owner": "table", "slot": "octable-p2", "x": 41, "y": 42 } }]))
        .await;
    for what in ["undo", "redo"] {
        owner.control(what).await;
        owner.next("state").await;
    }
    hosted.host.update(hosted.state(), false).await.unwrap();
    let mut hidden = late.seen.clone();
    for (peer, from) in [&mut hong, &mut owner].into_iter().zip(from) {
        follows(peer).await;
        hidden.extend(peer.seen[from..].iter().cloned());
        let quiet = peer.seen[from..]
            .iter()
            .filter(|text| text.contains("\"applied\""));
        for text in quiet {
            assert!(
                !text.contains("p2") && text.contains("\"ops\":[]"),
                "{text}"
            );
        }
    }
    assert!(!hidden.iter().any(|text| text.contains("\"drag\"")));
    for text in hidden {
        for id in cards {
            assert!(!text.contains(&format!("\"{id}\"")), "{text}");
        }
    }
    // 他自己什么都看得见，主机的记录里也都有
    let mine = follows(&mut ming).await;
    assert_eq!(mine["entities"]["c1"]["x"], 41);
    hosted.host.stop().await;
    let records = std::fs::read_dir(hosted.folder.path().join("records")).unwrap();
    let record = records.map(|entry| entry.unwrap().path()).next().unwrap();
    let text = std::fs::read_to_string(record.join("record.jsonl")).unwrap();
    assert!(text.contains("\"shuffle\"") && text.contains("\"octable-p2\""));
}

#[tokio::test(flavor = "multi_thread")]
async fn someone_elses_area_takes_things_in_but_gives_nothing_back() {
    let hosted = Hosted::new().await;
    let mut ming = hosted.guest("小明").await;
    let mut hong = hosted.guest("小红").await;
    // 发牌：放进别人的区域可以，放完自己也看不见了
    let dealt = ming.act(json!([put("c1", "octable-p2")])).await;
    assert_eq!(dealt["ops"], json!([{ "type": "delete", "id": "c1" }]));
    assert_eq!(dealt["ref"], 7);
    assert_eq!(
        hong.next("applied").await["ops"],
        json!([put("c1", "octable-p2")])
    );
    for op in [
        put("c1", "deck"),
        json!({ "type": "face", "id": "c1", "face": "front" }),
        json!({ "type": "roll", "ids": ["die", "c1"] }),
        json!({ "type": "move", "id": "c2", "to": { "owner": "c1", "slot": "any" } }),
    ] {
        let act = json!({ "type": "act", "ref": 5, "do": [op] });
        let missing =
            json!({ "type": "rejected", "ref": 5, "error": "entity-missing", "name": "c1" });
        assert_eq!(ming.rejected(act).await, missing);
    }
    ming.send(json!({ "type": "hold", "ids": ["c1", "c2"] }))
        .await;
    assert_eq!(hong.next("held").await["ids"], json!(["c2"]));

    // 拿出来就又看得见，跟着做的人对得上
    hong.act(json!([
        { "type": "rotate", "id": "c1", "rotation": 90 },
        put("c1", "deck"),
    ]))
    .await;
    let back = ming.next("applied").await["ops"].clone();
    assert_eq!(back[0]["type"], "create");
    assert_eq!(back[0]["rotation"], 90);
    assert_eq!(back[1], put("c1", "deck"));
    let seen = follows(&mut ming).await;
    assert!(same(&seen, &follows(&mut hong).await));
}

/// 装着东西的东西整个进出，里面的跟着藏起来、跟着回来。
#[tokio::test(flavor = "multi_thread")]
async fn contents_go_in_and_come_out_with_their_container() {
    let hosted = Hosted::new().await;
    let mut state = hosted.state();
    state["objects"]["box"] = json!({
        "slots": { "in": {} },
        "faces": { "only": { "w": 50, "h": 50, "layout": { "in": { "x": 0, "y": 0, "w": 50, "h": 50, "arrange": "free" } } } },
    });
    state["entities"]["box"] =
        json!({ "object": "box", "face": "only", "slots": { "in": ["n1", "n2"] } });
    state["entities"]["n1"] = json!({ "object": "die", "face": "3", "x": 4, "y": 5 });
    state["entities"]["n2"] = json!({ "object": "die", "face": "4", "rotation": 45 });
    state["entities"]["table"]["slots"]["area"] = json!(["die", "box"]);
    hosted.host.update(state, true).await.unwrap();
    let mut ming = hosted.guest("小明").await;
    let mut hong = hosted.guest("小红").await;
    let opening = hong.welcome["state"]["entities"].clone();
    ming.act(json!([put("box", "octable-p1")])).await;
    let without = follows(&mut hong).await;
    for id in ["box", "n1", "n2"] {
        assert!(without["entities"].get(id).is_none());
    }
    ming.act(json!([{ "type": "face", "id": "n1", "face": "6" }]))
        .await;
    ming.act(json!([put("box", "area")])).await;
    let back = follows(&mut hong).await;
    assert_eq!(
        back["entities"]["n1"],
        json!({ "object": "die", "face": "6", "x": 4, "y": 5 })
    );
    assert!(same(&back["entities"]["n2"], &opening["n2"]));

    // 从区域里直接拿下桌、连盒子一起删掉，都对得上
    ming.act(json!([put("box", "octable-p1")])).await;
    ming.act(json!([{ "type": "move", "id": "n2", "to": null }]))
        .await;
    follows(&mut hong).await;
    ming.act(json!([{ "type": "delete", "id": "box" }])).await;
    let left = follows(&mut hong).await;
    assert!(same(&left, &follows(&mut ming).await));
}
