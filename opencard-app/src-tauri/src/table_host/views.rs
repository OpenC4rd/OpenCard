//! 每个人看得见什么。只有一条规则：槽位的定义里写了 `view`，就只有装着它的实物的主人（`player`）看得见里面，
//! 别人最多看到有几个；一层看不见，再往里的也都看不见。主机知道全部，发给每个人之前在这里按人裁掉。

use serde_json::{json, Value};

use super::ops::{apply, contents, place_of, Object};
use super::table::Table;

/// 这个槽位对主人以外的人怎么呈现：`count` 只说有几个，`hidden` 什么都不说；没写或不认识就是都看得见。
pub fn view_of(slot: &Value) -> Option<&str> {
    let view = slot["view"].as_str();
    view.filter(|view| matches!(*view, "count" | "hidden"))
}

/// 对这个人来说不是都看得见的话，怎么呈现。
fn closed<'a>(objects: &'a Object, entity: &Value, slot: &str, player: &str) -> Option<&'a str> {
    let object = objects.get(entity["object"].as_str()?)?;
    view_of(&object["slots"][slot]).filter(|_| entity["player"] != player)
}

pub fn is_seen(table: &Table, id: &str, player: &str) -> bool {
    let entities = &table.entities;
    let mut current = id;
    // 牌桌文件里可能有环
    for _ in 0..=entities.len() {
        let Some((owner, slot, _)) = place_of(entities, current) else {
            break;
        };
        if closed(&table.objects, &entities[owner], slot, player).is_some() {
            return false;
        }
        current = owner;
    }
    true
}

/// 某个人看到的实物：看不见的都不在，只说数量的记在装着它们的那个的 `counts` 里。
pub fn seen_by(table: &Table, player: &str) -> Object {
    let mut entities = (*table.entities).clone();
    let mut hidden = Vec::new();
    for entity in entities.values_mut().filter_map(Value::as_object_mut) {
        let whole = Value::Object(entity.clone());
        let Some(slots) = entity.get_mut("slots").and_then(Value::as_object_mut) else {
            continue;
        };
        let mut counts = Object::new();
        slots.retain(|slot, ids| {
            let Some(view) = closed(&table.objects, &whole, slot, player) else {
                return true;
            };
            let ids = ids.as_array().map(Vec::as_slice).unwrap_or_default();
            if view == "count" && !ids.is_empty() {
                counts.insert(slot.clone(), ids.len().into());
            }
            hidden.extend(ids.iter().filter_map(Value::as_str).map(str::to_owned));
            false
        });
        if slots.is_empty() {
            entity.shift_remove("slots");
        }
        if !counts.is_empty() {
            entity.insert("counts".into(), counts.into());
        }
    }
    while let Some(id) = hidden.pop() {
        if let Some(entity) = entities.shift_remove(&id) {
            hidden.extend(contents(&entity).map(|(_, id)| id.to_owned()));
        }
    }
    entities
}

/// 桌上有没有谁看不见的地方；没有就不用一个个裁。
pub fn is_open(table: &Table) -> bool {
    !table.entities.values().any(|entity| {
        let object = entity["object"].as_str();
        let slots = object.and_then(|name| table.objects.get(name)?["slots"].as_object());
        slots.is_some_and(|slots| slots.values().any(|slot| view_of(slot).is_some()))
    })
}

/// 一次提交在某个人眼里是什么。
#[derive(PartialEq)]
pub enum Seen {
    /// 照着操作做一遍，得到的就是他该看到的。
    Ops,
    /// 有的看不见，只告诉他哪些实物变成了什么样；`null` 是不见了。
    Entities(Object),
    Nothing,
}

pub fn change_seen_by(before: &Table, after: &Table, ops: &[Value], player: &str) -> Seen {
    let (old, new) = (seen_by(before, player), seen_by(after, player));
    let mut done = old.clone();
    let result = ops
        .iter()
        .try_for_each(|op| apply(before.root(), &before.objects, &mut done, op));
    if result.is_ok() && done == new {
        return Seen::Ops;
    }
    let mut changed = Object::new();
    for id in old.keys().filter(|id| !new.contains_key(*id)) {
        changed.insert(id.clone(), Value::Null);
    }
    for (id, entity) in new {
        if old.get(&id) != Some(&entity) {
            changed.insert(id, entity);
        }
    }
    if changed.is_empty() {
        Seen::Nothing
    } else {
        Seen::Entities(changed)
    }
}

/// 牌桌自己没带能藏东西的物体时补上的一种：一块空的面板，里面别人看不见。上面留一条写名字。
pub fn default_panel() -> Value {
    json!({
        "slots": { "hand": { "view": "hidden" } },
        "faces": { "default": {
            "w": 290, "h": 180,
            "layout": { "hand": { "x": 5, "y": 22, "w": 280, "h": 153, "arrange": "free" } },
        } },
    })
}
