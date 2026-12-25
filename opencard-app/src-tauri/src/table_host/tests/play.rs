//! 桌上的事：操作、先后、洗牌、撤销、换牌桌。

use std::collections::HashSet;

use serde_json::{json, Value};

use super::{replay, same, write_image, Hosted, Peer};

fn deck(state: &Value) -> Vec<&str> {
    let deck = state["entities"]["table"]["slots"]["deck"].as_array();
    deck.unwrap().iter().filter_map(Value::as_str).collect()
}

fn to_hand(id: &str) -> Value {
    json!([{ "type": "move", "id": id, "to": { "owner": "table", "slot": "hand" } }])
}

pub async fn synced(peer: &mut Peer) -> Value {
    peer.send(json!({ "type": "sync" })).await;
    // 别人加入时也会收到一份，跳过
    loop {
        let message = peer.next("state").await;
        if message["reason"] == "sync" {
            return message;
        }
    }
}

/// 四个人同时乱动，每个人都只靠加入时的快照和收到的操作，最后都和主机一样。
#[tokio::test(flavor = "multi_thread")]
async fn concurrent_players_end_up_with_the_same_table() {
    let hosted = Hosted::new().await;
    let mut tasks = Vec::new();
    for player in 0..4 {
        // 先来的已经在动，后来的快照不能漏掉中间的操作
        let mut peer = hosted.guest(&format!("玩家{player}")).await;
        tasks.push(tokio::spawn(async move {
            for round in 0..40 {
                let card = format!("c{}", (player + round) % 10);
                let created = format!("n{player}-{round}");
                let ops = match round % 4 {
                    0 => json!([{ "type": "shuffle", "ids": ["c1", "c4", "c7"] }]),
                    1 => json!([{ "type": "roll", "ids": ["die"] }, { "type": "rotate", "id": card, "rotation": 90 }]),
                    2 => json!([{ "type": "create", "id": created, "object": "die", "to": { "owner": "table", "slot": "area", "x": 1.5, "y": 2 } }]),
                    _ => json!([{ "type": "move", "id": card, "to": { "owner": "table", "slot": if round % 8 == 3 { "hand" } else { "deck" }, "index": 1 } }]),
                };
                peer.send(json!({ "type": "act", "ref": round, "do": ops })).await;
            }
            peer
        }));
    }
    let mut peers = Vec::new();
    for task in tasks {
        peers.push(task.await.unwrap());
    }
    // 各自的提交都处理完，才能拿最后的样子来比
    for peer in &mut peers {
        synced(peer).await;
    }
    let last = synced(&mut peers[0]).await;
    for peer in &mut peers {
        synced(peer).await;
        let mut state = peer.welcome["state"].clone();
        let mut seq = peer.welcome["seq"].as_u64().unwrap();
        let mut refs = Vec::new();
        for text in &peer.seen {
            let message: Value = serde_json::from_str(text).unwrap();
            if message["type"] != "applied" {
                continue;
            }
            seq += 1;
            assert_eq!(message["seq"], seq);
            assert!(message["at"].is_i64());
            replay(&mut state, message["ops"].as_array().unwrap()).unwrap();
            if message["by"] == peer.welcome["you"] {
                refs.push(message["ref"].as_u64().unwrap());
            }
        }
        assert_eq!(last["seq"], seq);
        assert!(same(&state["entities"], &last["state"]["entities"]));
        assert!(refs.is_sorted());
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_rejected_act_changes_nothing_and_only_tells_the_sender() {
    let hosted = Hosted::new().await;
    let (mut one, mut two) = (hosted.guest("一").await, hosted.guest("二").await);
    let bad = json!({ "type": "move", "id": "c1", "to": { "owner": "table", "slot": "nowhere" } });
    let act =
        json!({ "type": "act", "ref": 3, "do": [{ "type": "move", "id": "c0", "to": null }, bad] });
    assert_eq!(
        one.rejected(act).await,
        json!({ "type": "rejected", "ref": 3, "error": "slot-unknown", "name": "nowhere" })
    );
    let state = synced(&mut one).await;
    assert_eq!(state["seq"], 0);
    assert!(same(
        &state["state"]["entities"],
        &one.welcome["state"]["entities"]
    ));

    for (request, error) in [
        (
            json!({ "type": "act", "ref": 4, "do": [{ "type": "explode" }] }),
            "op-unknown",
        ),
        (json!({ "type": "act", "ref": 5 }), "message-invalid"),
        (
            json!({ "type": "act", "ref": 6, "do": [{ "type": "roll", "ids": ["ghost"] }] }),
            "entity-missing",
        ),
    ] {
        assert_eq!(one.rejected(request).await["error"], error);
    }
    one.send_text("不是 JSON".into()).await;
    assert_eq!(one.next("rejected").await["error"], "message-invalid");
    one.send(json!({ "type": "someday" })).await;

    let applied = one.act(to_hand("c0")).await;
    assert_eq!((&applied["seq"], &applied["ref"]), (&json!(1), &json!(7)));
    assert!(applied.get("did").is_none());
    assert_eq!(two.next("applied").await, applied);
    assert!(!two.seen.iter().any(|text| text.contains("rejected")));
}

#[tokio::test(flavor = "multi_thread")]
async fn shuffle_and_roll_become_plain_operations() {
    let hosted = Hosted::new().await;
    let mut peer = hosted.guest("一").await;
    let mut state = peer.welcome["state"].clone();
    let chosen = ["c2", "c5", "c7"];
    let mut orders = HashSet::new();
    for _ in 0..30 {
        let before = state.clone();
        let applied = peer
            .act(json!([{ "type": "shuffle", "ids": chosen }]))
            .await;
        assert_eq!(applied["did"], json!(["shuffle"]));
        let ops = applied["ops"].as_array().unwrap();
        assert!(ops.iter().all(|op| op["type"] == "move"));
        replay(&mut state, ops).unwrap();
        let after = deck(&state);
        let others = |deck: &[&str]| -> Vec<String> {
            let rest = deck.iter().filter(|id| !chosen.contains(id));
            rest.map(|id| id.to_string()).collect()
        };
        // 没选的先后不变，选的挨在一起，最上面那个还在原来的高度
        assert_eq!(others(&deck(&before)), others(&after));
        assert_eq!(after[..5], ["c0", "c1", "c3", "c4", "c6"]);
        assert_eq!(after[8..], ["c8", "c9"]);
        let pile: HashSet<&str> = after[5..8].iter().copied().collect();
        assert_eq!(pile, chosen.into());
        orders.insert(after[5..8].join(" "));
    }
    assert!(orders.len() > 1);
    // 选到最上面那张时没有东西压着
    let all: Vec<String> = (0..10).map(|index| format!("c{index}")).collect();
    let applied = peer.act(json!([{ "type": "shuffle", "ids": all }])).await;
    replay(&mut state, applied["ops"].as_array().unwrap()).unwrap();
    assert!(same(&synced(&mut peer).await["state"], &state));

    for ids in [
        json!(["c1"]),
        json!(["c1", "c1"]),
        json!(["c1", "die"]),
        json!(["c1", "ghost"]),
        json!([]),
    ] {
        let act = json!({ "type": "act", "do": [{ "type": "shuffle", "ids": ids }] });
        assert_eq!(peer.rejected(act).await["error"], "shuffle-invalid");
    }

    let mut faces = HashSet::new();
    for _ in 0..60 {
        let applied = peer.act(json!([{ "type": "roll", "ids": ["die"] }])).await;
        assert_eq!(applied["did"], json!(["roll"]));
        assert_eq!(applied["ops"][0]["type"], "face");
        faces.insert(applied["ops"][0]["face"].as_str().unwrap().to_owned());
    }
    assert!(faces.len() > 1);
}

#[tokio::test(flavor = "multi_thread")]
async fn create_gets_the_first_face_filled_in() {
    let hosted = Hosted::new().await;
    let mut peer = hosted.guest("一").await;
    let to = json!({ "owner": "table", "slot": "area" });
    let applied = peer
        .act(json!([
            { "type": "create", "id": "n1", "object": "die", "to": to },
            { "type": "create", "id": "n2", "object": "card", "to": to },
        ]))
        .await;
    // 骰子的面写成 2、1、6…，照 JS 的先后第一个是 1
    assert_eq!(applied["ops"][0]["face"], "1");
    assert_eq!(applied["ops"][1]["face"], "front");
}

#[tokio::test(flavor = "multi_thread")]
async fn the_owner_can_undo_redo_and_restart() {
    let hosted = Hosted::new().await;
    let mut owner = hosted.owner().await;
    let mut guest = hosted.guest("二").await;
    let control = |what: &str| json!({ "type": "control", "ref": 8, "do": what });
    for what in ["restart", "undo", "record-start", "close"] {
        assert_eq!(
            guest.rejected(control(what)).await,
            json!({ "type": "rejected", "ref": 8, "error": "not-host" })
        );
    }
    for what in ["undo", "redo"] {
        assert_eq!(
            owner.rejected(control(what)).await["error"],
            "nothing-to-undo"
        );
    }
    assert_eq!(
        owner.rejected(control("dance")).await["error"],
        "message-invalid"
    );

    let opening = owner.welcome["state"].clone();
    // 一次提交里有几条都只算一步
    let act = json!([{ "type": "move", "id": "c0", "to": null }, { "type": "move", "id": "c1", "to": null }]);
    guest.act(act).await;
    let moved = synced(&mut guest).await["state"].clone();
    let mut seq = 1;
    for (what, expected) in [
        ("undo", &opening),
        ("redo", &moved),
        ("restart", &opening),
        ("undo", &moved),
    ] {
        owner.control(what).await;
        let message = guest.next("state").await;
        seq += 1;
        assert_eq!(
            (&message["seq"], &message["reason"]),
            (&json!(seq), &json!(what))
        );
        assert!(
            same(&message["state"]["entities"], &expected["entities"]),
            "{what}"
        );
    }
    // 又动了一步，就没有可重做的了
    guest.act(to_hand("c5")).await;
    assert_eq!(
        owner.rejected(control("redo")).await["error"],
        "nothing-to-undo"
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn what_is_held_belongs_to_whoever_took_it_first() {
    let hosted = Hosted::new().await;
    let mut ming = hosted.guest("小明").await;
    let mut hong = hosted.guest("小红").await;
    ming.send(json!({ "type": "hold", "ids": ["c0", "c1", "table", "没有"], "x": 1 }))
        .await;
    let held = json!({ "type": "held", "by": "p1", "ids": ["c0", "c1"], "x": 1.0, "y": 0.0 });
    assert_eq!(hong.next("held").await, held);

    // 只给没人拿的，并说清楚在谁手里
    hong.send(json!({ "type": "hold", "ref": 4, "ids": ["c1", "c2"] }))
        .await;
    assert_eq!(hong.next("held").await["ids"], json!(["c2"]));
    let refused = json!({ "type": "rejected", "ref": 4, "error": "held", "name": "小明" });
    assert_eq!(hong.next("rejected").await, refused);
    for op in [
        json!({ "type": "move", "id": "c0", "to": null }),
        json!({ "type": "shuffle", "ids": ["c0", "c5"] }),
    ] {
        let reply = hong.rejected(json!({ "type": "act", "do": [op] })).await;
        assert_eq!(reply["error"], "held");
    }

    ming.send(json!({ "type": "drag", "x": 7, "y": 8 })).await;
    assert_eq!(
        hong.next("drag").await,
        json!({ "type": "drag", "by": "p1", "x": 7.0, "y": 8.0 })
    );
    let late = hosted.guest("小刚").await;
    assert_eq!(late.welcome["held"][0]["x"], 7.0);
    assert_eq!(late.welcome["held"][1]["ids"], json!(["c2"]));

    // 挪走就算放下了；断线的全放下
    ming.act(to_hand("c0")).await;
    hong.act(to_hand("c0")).await;
    drop(ming);
    loop {
        let held = hong.next("held").await;
        if held["by"] == "p1" && held["ids"] == json!([]) {
            break;
        }
    }
    hong.act(to_hand("c1")).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn updating_objects_reaches_history_without_a_step() {
    let hosted = Hosted::new().await;
    let mut owner = hosted.owner().await;
    owner.act(to_hand("c0")).await;
    owner.act(to_hand("c1")).await;
    owner.control("undo").await;
    let before = owner.next("state").await;
    owner
        .send(json!({ "type": "assets", "done": 2, "total": 2 }))
        .await;
    while owner.next("players").await["players"][0]["assets"]["done"] != 2 {}

    let mut next = hosted.state();
    write_image(&hosted.folder.path().join("front.png"), 99);
    next["objects"]["card"]["faces"]["front"]["w"] = 70.into();
    next["objects"]["extra"] = json!({ "faces": { "only": { "w": 1, "h": 1 } } });
    next["entities"] = json!({ "table": { "object": "table" } });
    hosted.host.update(next, false).await.unwrap();
    let updated = owner.next("state").await;
    assert_eq!(updated["reason"], "objects");
    assert!(same(
        &updated["state"]["entities"],
        &before["state"]["entities"]
    ));
    // 开局时读不出来的，补好以后也会出现
    assert!(updated["state"]["objects"].get("extra").is_some());
    assert_ne!(updated["assets"][0]["hash"], before["assets"][0]["hash"]);
    let players = owner.next("players").await;
    assert_eq!(
        players["players"][0]["assets"],
        json!({ "done": 0, "total": 2 })
    );

    for what in ["undo", "redo", "redo", "restart"] {
        owner.control(what).await;
        let state = owner.next("state").await;
        assert_eq!(state["reason"], what);
        assert_eq!(state["state"]["objects"]["card"]["faces"]["front"]["w"], 70);
        assert_eq!(state["assets"], updated["assets"]);
    }
    let stale = before["assets"][0]["hash"].as_str().unwrap();
    assert_eq!(hosted.get(&format!("/assets/{stale}")).await.status(), 404);
}

#[tokio::test(flavor = "multi_thread")]
async fn replacing_the_opening_can_be_undone() {
    let hosted = Hosted::new().await;
    let mut owner = hosted.owner().await;
    owner.act(to_hand("c0")).await;
    let old = synced(&mut owner).await;
    let mut next = hosted.state();
    next["objects"]["card"]["faces"] = json!({ "plain": { "w": 9, "h": 9 } });
    next["entities"]["die"]["face"] = "6".into();
    hosted.host.update(next, true).await.unwrap();
    let replaced = owner.next("state").await;
    assert_eq!(replaced["reason"], "restart");
    assert_eq!(replaced["state"]["entities"]["die"]["face"], "6");
    assert_eq!(replaced["assets"], json!([]));

    owner.control("undo").await;
    let undone = owner.next("state").await;
    assert!(same(&undone["state"], &old["state"]));
    // 物体和图片也一起回来，图片还取得到
    let hash = undone["assets"][0]["hash"].as_str().unwrap();
    assert_eq!(hosted.get(&format!("/assets/{hash}")).await.status(), 200);
    // 之后重新开局用的是新的开局
    owner.control("restart").await;
    assert!(same(
        &owner.next("state").await["state"],
        &replaced["state"]
    ));

    let error = hosted.host.update(json!([]), true).await;
    assert!(error.is_err());
    let bad_name = json!({ "objects": { "a b": {} } });
    assert!(hosted.host.update(bad_name, true).await.is_err());
}
