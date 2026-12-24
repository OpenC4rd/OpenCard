//! 不联网的部分：和 OpenCard 界面共用的用例，以及键的先后。

use serde_json::{json, Value};

use super::{ops, replay, same};

#[test]
fn shared_cases() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../docs/octable/cases.json");
    let file: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let cases = file["cases"].as_array().unwrap();
    assert!(!cases.is_empty());
    for case in cases {
        let name = &case["name"];
        let mut state = case["state"].clone();
        let done = replay(&mut state, case["do"].as_array().unwrap());
        match case["error"].as_str() {
            Some(error) => {
                let rejection = done.expect_err(&name.to_string());
                assert_eq!(rejection.error, error, "{name}");
                assert_eq!(
                    rejection.name.as_deref(),
                    case["nameInvolved"].as_str(),
                    "{name}"
                );
            }
            None => {
                assert_eq!(done, Ok(()), "{name}");
                assert!(
                    same(&state, &case["result"]),
                    "{name}\n得到 {state}\n应为 {}",
                    case["result"]
                );
            }
        }
    }
}

#[test]
fn keys_follow_javascript_order() {
    let faces = json!({ "b": 1, "10": 1, "a": 1, "2": 1, "01": 1 });
    assert_eq!(
        ops::js_keys(faces.as_object().unwrap()),
        ["2", "10", "b", "a", "01"]
    );
}

#[test]
fn malformed_operations_are_not_guessed() {
    let table = json!({
        "root": "t",
        "objects": { "t": { "slots": { "s": {} } } },
        "entities": { "t": { "object": "t" }, "e": { "object": "t" } },
    });
    let error = |op: Value| replay(&mut table.clone(), &[op]).unwrap_err().error;
    assert_eq!(error(json!({ "type": "explode", "id": "e" })), "op-unknown");
    assert_eq!(error(json!("move")), "message-invalid");
    // 漏写 `to` 不能当成拿下桌
    assert_eq!(
        error(json!({ "type": "move", "id": "e" })),
        "message-invalid"
    );
    let to = json!({ "owner": "t", "slot": "s", "index": 0.5 });
    assert_eq!(
        error(json!({ "type": "move", "id": "e", "to": to })),
        "number-invalid"
    );
}
