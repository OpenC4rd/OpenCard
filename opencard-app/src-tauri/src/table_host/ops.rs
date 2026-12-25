//! 对牌桌的确定性操作。行为、检查顺序和错误名逐条对应 `entities/ocstate/ocstateOps.ts`，
//! 两边跑同一份 `docs/octable/cases.json`；改一边必须改另一边。

use std::collections::HashSet;

use serde_json::{Map, Value};

pub type Object = Map<String, Value>;

/// 不做的原因；`name` 是出问题的名字。
#[derive(Debug, PartialEq)]
pub struct Rejection {
    pub error: &'static str,
    pub name: Option<String>,
}

pub fn reject<T>(error: &'static str, name: Option<&str>) -> Result<T, Rejection> {
    Err(Rejection {
        error,
        name: name.map(str::to_owned),
    })
}

/// `__proto__` 在 JS 里当键会改掉对象本身，网页客户端用不了。
pub fn is_name(name: &str) -> bool {
    !name.is_empty()
        && name != "__proto__"
        && name
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
}

/// 键的先后照 JS 的规矩：整数样子的按数字排在最前，其余按写下的先后。“第一个面”两边才会是同一个。
pub fn js_keys(map: &Object) -> Vec<&String> {
    let array_index = |key: &str| {
        key.parse::<u32>()
            .ok()
            .filter(|index| *index != u32::MAX && index.to_string() == key)
    };
    let mut keys: Vec<_> = map.keys().collect();
    keys.sort_by_key(|key| array_index(key).map_or((1, 0), |index| (0, index)));
    keys
}

fn child<'a>(value: &'a Value, key: &str) -> Option<&'a Object> {
    value.get(key)?.as_object()
}

/// 必填的文字；缺了或不是文字就是消息格式不对。
fn text<'a>(source: &'a Object, key: &str) -> Result<&'a str, Rejection> {
    match source.get(key).and_then(Value::as_str) {
        Some(value) => Ok(value),
        None => reject("message-invalid", None),
    }
}

fn check_number(source: &Object, key: &str) -> Result<(), Rejection> {
    match source.get(key) {
        Some(value) if !value.as_f64().is_some_and(f64::is_finite) => {
            reject("number-invalid", None)
        }
        _ => Ok(()),
    }
}

/// 某个实物的定义；没有定义时原因里带上它写的物体名。
pub fn definition<'a>(objects: &'a Object, entity: &Value) -> Result<&'a Value, Rejection> {
    let name = entity.get("object").and_then(Value::as_str);
    match name.and_then(|name| objects.get(name)) {
        Some(object) => Ok(object),
        None => reject("object-missing", name),
    }
}

pub fn faces(object: &Value) -> Vec<&String> {
    child(object, "faces").map(js_keys).unwrap_or_default()
}

fn check_face(object: &Value, face: &str) -> Result<(), Rejection> {
    match child(object, "faces").and_then(|faces| faces.get(face)) {
        Some(found) if !found.is_null() => Ok(()),
        _ => reject("face-unknown", Some(face)),
    }
}

/// `inner` 是否在 `outer` 里面（或就是它）。
fn is_inside(entities: &Object, inner: &str, outer: &str) -> bool {
    let mut pending = vec![outer];
    let mut seen = HashSet::new();
    while let Some(id) = pending.pop() {
        if id == inner {
            return true;
        }
        if !seen.insert(id) {
            continue;
        }
        let slots = entities.get(id).and_then(|entity| child(entity, "slots"));
        for ids in slots
            .into_iter()
            .flat_map(Map::values)
            .filter_map(Value::as_array)
        {
            pending.extend(ids.iter().filter_map(Value::as_str));
        }
    }
    false
}

/// 从所有槽位里拿出来；返回它原来是否就在 `to` 指的槽位里。
fn take_out(entities: &mut Object, id: &str, to: Option<(&str, &str)>) -> bool {
    let mut was_there = false;
    for (owner, entity) in entities.iter_mut() {
        let Some(entity) = entity.as_object_mut() else {
            continue;
        };
        let Some(slots) = entity.get_mut("slots").and_then(Value::as_object_mut) else {
            continue;
        };
        let mut emptied = false;
        slots.retain(|slot, ids| {
            let Some(ids) = ids.as_array_mut().filter(|ids| holds(ids, id)) else {
                return true;
            };
            was_there |= to == Some((owner.as_str(), slot.as_str()));
            ids.retain(|other| other != id);
            emptied |= ids.is_empty();
            !ids.is_empty()
        });
        if emptied && slots.is_empty() {
            entity.shift_remove("slots");
        }
    }
    was_there
}

fn holds(ids: &[Value], id: &str) -> bool {
    ids.iter().any(|other| other == id)
}

/// 只看要去的地方行不行；被放的东西自己的定义丢了也照样能挪。
fn check_place(
    objects: &Object,
    entities: &Object,
    id: &str,
    to: &Object,
) -> Result<(), Rejection> {
    let (owner, slot) = (text(to, "owner")?, text(to, "slot")?);
    let Some(entity) = entities.get(owner) else {
        return reject("entity-missing", Some(owner));
    };
    let object = definition(objects, entity)?;
    if !child(object, "slots").is_some_and(|slots| slots.contains_key(slot)) {
        return reject("slot-unknown", Some(slot));
    }
    for key in ["index", "x", "y"] {
        check_number(to, key)?;
    }
    if to
        .get("index")
        .and_then(Value::as_f64)
        .is_some_and(|index| index < 0.0 || index.fract() != 0.0)
    {
        return reject("number-invalid", None);
    }
    if is_inside(entities, owner, id) {
        return reject("cycle", Some(id));
    }
    Ok(())
}

/// 直接装着的东西和各自所在的槽位，按先后。
pub fn contents(entity: &Value) -> impl Iterator<Item = (&str, &str)> {
    child(entity, "slots").into_iter().flat_map(|slots| {
        slots.iter().flat_map(|(slot, ids)| {
            let ids = ids.as_array().into_iter().flatten();
            ids.filter_map(move |id| Some((slot.as_str(), id.as_str()?)))
        })
    })
}

/// 现在在哪个槽位。
pub fn place_of<'a>(
    entities: &'a Object,
    id: &str,
) -> Option<(&'a String, &'a String, &'a Vec<Value>)> {
    entities.iter().find_map(|(owner, entity)| {
        child(entity, "slots")?.iter().find_map(|(slot, ids)| {
            let ids = ids.as_array().filter(|ids| holds(ids, id))?;
            Some((owner, slot, ids))
        })
    })
}

/// 要去的地方已经检查过。
fn place(entities: &mut Object, id: &str, to: Option<&Object>) {
    let target = to.and_then(|to| Some((to.get("owner")?.as_str()?, to.get("slot")?.as_str()?)));
    let stays = take_out(entities, id, target);
    if let Some(entity) = entities.get_mut(id).and_then(Value::as_object_mut) {
        for key in ["x", "y"] {
            if !stays {
                entity.shift_remove(key);
            }
            if let Some(value) = to.and_then(|to| to.get(key)) {
                entity.insert(key.to_owned(), value.clone());
            }
        }
    }
    let (Some(to), Some((owner, slot))) = (to, target) else {
        return;
    };
    let Some(owner) = entities.get_mut(owner).and_then(Value::as_object_mut) else {
        return;
    };
    // 手改的文件里槽位可能不是该有的样子，照 TS 那边当成空的
    let slots = owner.entry("slots").or_insert_with(|| Map::new().into());
    if !slots.is_object() {
        *slots = Map::new().into();
    }
    let ids = &mut slots[slot];
    if !ids.is_array() {
        *ids = Value::Array(Vec::new());
    }
    if let Some(ids) = ids.as_array_mut() {
        // 超出长度按末尾处理；`as` 对过大的数取上限
        let index = to
            .get("index")
            .and_then(Value::as_f64)
            .map_or(ids.len(), |index| (index as usize).min(ids.len()));
        ids.insert(index, id.into());
    }
}

/// 执行一条；不合法时什么都不改。
pub fn apply(
    root: Option<&str>,
    objects: &Object,
    entities: &mut Object,
    op: &Value,
) -> Result<(), Rejection> {
    let Some(op) = op.as_object() else {
        return reject("message-invalid", None);
    };
    let kind = text(op, "type")?;
    if !matches!(
        kind,
        "create" | "move" | "face" | "rotate" | "bind" | "delete"
    ) {
        return reject("op-unknown", None);
    }
    let id = text(op, "id")?;
    if kind == "create" {
        return create(objects, entities, id, op);
    }
    let Some(entity) = entities.get(id) else {
        return reject("entity-missing", Some(id));
    };
    match kind {
        "face" => {
            let face = text(op, "face")?;
            check_face(definition(objects, entity)?, face)?;
            entities[id]["face"] = face.into();
        }
        "rotate" => {
            let Some(rotation) = op.get("rotation") else {
                return reject("message-invalid", None);
            };
            check_number(op, "rotation")?;
            if rotation.as_f64() != Some(0.0) {
                entities[id]["rotation"] = rotation.clone();
            } else if let Some(entity) = entities[id].as_object_mut() {
                entity.shift_remove("rotation");
            }
        }
        "bind" => {
            match op.get("player") {
                Some(Value::String(player)) => entities[id]["player"] = player.as_str().into(),
                Some(Value::Null) => {
                    if let Some(entity) = entities[id].as_object_mut() {
                        entity.shift_remove("player");
                    }
                }
                _ => return reject("message-invalid", None),
            };
        }
        _ if Some(id) == root => return reject("root", Some(id)),
        "move" => {
            let to = match op.get("to") {
                Some(Value::Null) => None,
                Some(Value::Object(to)) => Some(to),
                _ => return reject("message-invalid", None),
            };
            if let Some(to) = to {
                check_place(objects, entities, id, to)?;
            }
            place(entities, id, to);
        }
        _ => {
            take_out(entities, id, None);
            entities.shift_remove(id);
        }
    }
    Ok(())
}

fn create(objects: &Object, entities: &mut Object, id: &str, op: &Object) -> Result<(), Rejection> {
    if !is_name(id) {
        return reject("name-invalid", Some(id));
    }
    if entities.contains_key(id) {
        return reject("entity-exists", Some(id));
    }
    let name = text(op, "object")?;
    let Some(object) = objects.get(name) else {
        return reject("object-missing", Some(name));
    };
    let face = match op.get("face") {
        None | Some(Value::Null) => faces(object).first().map(|face| face.as_str()),
        Some(_) => Some(text(op, "face")?),
    };
    if let Some(face) = face {
        check_face(object, face)?;
    }
    let Some(to) = op.get("to").and_then(Value::as_object) else {
        return reject("message-invalid", None);
    };
    check_place(objects, entities, id, to)?;
    check_number(op, "rotation")?;
    let mut entity = Map::new();
    entity.insert("object".into(), name.into());
    if let Some(face) = face {
        entity.insert("face".into(), face.into());
    }
    if let Some(rotation) = op
        .get("rotation")
        .filter(|rotation| rotation.as_f64() != Some(0.0))
    {
        entity.insert("rotation".into(), rotation.clone());
    }
    entities.insert(id.to_owned(), entity.into());
    place(entities, id, Some(to));
    Ok(())
}
