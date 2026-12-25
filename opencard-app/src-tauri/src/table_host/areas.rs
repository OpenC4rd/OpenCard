//! 玩家区域：桌子下方给每个加入的人一块，里面的东西和对它们做的事只告诉他自己。
//! 区域是根物体多出来的槽位，`layout` 里的 `player` 写着是谁的；东西放进去、拿出来都是普通的移动。

use serde_json::{json, Map, Value};

use super::ops::{contents, place_of, Object};
use super::table::Table;

/// 每行两块，毫米。桌子比 `MIN_WIDTH` 窄时区域也不再变窄。
const HEIGHT: f64 = 180.0;
const GAP: f64 = 20.0;
const MIN_WIDTH: f64 = 400.0;
const SLOT_PREFIX: &str = "octable-p";

/// 让前 `count` 个人都有区域；已经有的重写一遍，结果一样。
pub fn add_areas(table: &mut Table, count: usize) {
    let object = table
        .root()
        .and_then(|root| table.entities.get(root)?.get("object")?.as_str())
        .map(str::to_owned);
    let Some(object) = object.filter(|name| table.objects.contains_key(name)) else {
        return;
    };
    let mut objects = (*table.objects).clone();
    let object = &mut objects[&object];
    for player in 0..count {
        object_entry(object, "slots").insert(slot_name(player), json!({}));
    }
    for face in object_entry(object, "faces").values_mut() {
        let size = |key: &str| face.get(key).and_then(Value::as_f64).unwrap_or(0.0);
        let (table_width, bottom) = (size("w"), size("h"));
        let width = table_width.max(MIN_WIDTH);
        let layout = object_entry(face, "layout");
        for player in 0..count {
            let area_width = (width - GAP) / 2.0;
            let x = (table_width - width) / 2.0 + (player % 2) as f64 * (area_width + GAP);
            let y = bottom + GAP + (player / 2) as f64 * (HEIGHT + GAP);
            layout.insert(
                slot_name(player),
                json!({
                    "x": x, "y": y, "w": area_width, "h": HEIGHT,
                    "arrange": "free", "player": format!("p{}", player + 1),
                }),
            );
        }
    }
    table.objects = objects.into();
}

fn object_entry<'a>(value: &'a mut Value, key: &str) -> &'a mut Object {
    if !value.is_object() {
        *value = Map::new().into();
    }
    let entry = &mut value[key];
    if !entry.is_object() {
        *entry = Map::new().into();
    }
    entry.as_object_mut().expect("刚写成对象")
}

fn slot_name(player: usize) -> String {
    format!("{SLOT_PREFIX}{}", player + 1)
}

fn slot_player(slot: &str) -> Option<usize> {
    slot.strip_prefix(SLOT_PREFIX)?
        .parse::<usize>()
        .ok()?
        .checked_sub(1)
}

/// 在谁的区域里，装在里面的东西里也算；不在任何人的区域里是 None。
pub fn area_of(root: Option<&str>, entities: &Object, id: &str) -> Option<usize> {
    let mut current = id;
    // 牌桌文件里可能有环
    for _ in 0..=entities.len() {
        let (owner, slot, _) = place_of(entities, current)?;
        if Some(owner.as_str()) == root {
            return slot_player(slot);
        }
        current = owner;
    }
    None
}

/// 某个人看到的整张牌桌：别人区域里的东西都不在。
pub fn seen_by(table: &Table, player: usize) -> Value {
    let mut state = table.to_value();
    let Some(root) = table.root() else {
        return state;
    };
    let Some(slots) = state["entities"]
        .get_mut(root)
        .and_then(|root| root.get_mut("slots")?.as_object_mut())
    else {
        return state;
    };
    let mut hidden = Vec::new();
    slots.retain(|slot, ids| {
        let is_visible = slot_player(slot).is_none_or(|owner| owner == player);
        if !is_visible {
            let ids = ids.as_array().into_iter().flatten();
            hidden.extend(ids.filter_map(Value::as_str).map(str::to_owned));
        }
        is_visible
    });
    let is_empty = slots.is_empty();
    if let Some(entities) = state["entities"].as_object_mut() {
        if is_empty {
            if let Some(root) = entities.get_mut(root).and_then(Value::as_object_mut) {
                root.shift_remove("slots");
            }
        }
        while let Some(id) = hidden.pop() {
            if let Some(entity) = entities.shift_remove(&id) {
                hidden.extend(contents(&entity).map(|(_, id)| id.to_owned()));
            }
        }
    }
    state
}

/// 做过的一条操作，以及它让东西进出了谁的区域。
pub struct Step {
    pub op: Value,
    from: Option<usize>,
    to: Option<usize>,
    /// 进出区域时，在操作之前重新造出它和它里面的东西要做的 `create`。
    carried: Vec<Value>,
}

/// 一条操作做之前的样子，做完以后换成 `Step`。
pub struct Before {
    from: Option<usize>,
    /// 里面装着东西。
    is_full: bool,
    carried: Vec<Value>,
}

impl Before {
    pub fn new(root: Option<&str>, entities: &Object, op: &Value) -> Self {
        let id = op["id"].as_str().unwrap_or_default();
        let from = area_of(root, entities, id);
        let to = op["to"]["owner"].as_str();
        // 只有可能进出区域时才要记下整个它
        let crosses = from.is_some()
            || to == root
            || to.is_some_and(|to| area_of(root, entities, to).is_some());
        let mut carried = Vec::new();
        if crosses && matches!(op["type"].as_str(), Some("move" | "delete")) {
            // 别人看到的是空的区域，先在那里造出来，再照原样挪走
            let place = json!({ "owner": root, "slot": from.map(slot_name) });
            carry(entities, id, place, &mut carried);
        }
        Self {
            from,
            is_full: entities
                .get(id)
                .is_some_and(|it| contents(it).next().is_some()),
            carried,
        }
    }

    pub fn step(self, root: Option<&str>, entities: &Object, op: Value) -> Step {
        let id = op["id"].as_str().unwrap_or_default();
        let to = area_of(root, entities, id);
        let (from, to) = match op["type"].as_str() {
            Some("create") => (to, to),
            // 删掉容器会把里面的东西留在桌外，那时谁都看得见；空的就悄悄没了
            Some("delete") if !self.is_full => (self.from, self.from),
            _ => (self.from, to),
        };
        Step {
            op,
            from,
            to,
            carried: self.carried,
        }
    }
}

impl Step {
    pub fn is_private(&self) -> bool {
        self.from.is_some() || self.to.is_some()
    }

    /// 在某个人看到的牌桌上，这一条相当于哪几条。
    pub fn seen_by(&self, player: usize) -> Vec<Value> {
        let hidden = |area: Option<usize>| area.is_some_and(|owner| owner != player);
        match (hidden(self.from), hidden(self.to)) {
            (false, false) => vec![self.op.clone()],
            (true, true) => Vec::new(),
            (false, true) => self
                .carried
                .iter()
                .map(|create| json!({ "type": "delete", "id": create["id"] }))
                .collect(),
            (true, false) => self.carried.iter().chain([&self.op]).cloned().collect(),
        }
    }
}

fn carry(entities: &Object, id: &str, mut to: Value, creates: &mut Vec<Value>) {
    let already = creates.iter().any(|create| create["id"] == id);
    let Some(entity) = entities.get(id).filter(|_| !already) else {
        return;
    };
    // 最外面那个在区域里的坐标不说，反正马上就挪走
    if !creates.is_empty() {
        for key in ["x", "y"] {
            if let Some(value) = entity.get(key) {
                to[key] = value.clone();
            }
        }
    }
    let mut create = json!({ "type": "create", "id": id, "to": to });
    for key in ["object", "face", "rotation"] {
        if let Some(value) = entity.get(key) {
            create[key] = value.clone();
        }
    }
    creates.push(create);
    for (slot, inner) in contents(entity) {
        carry(
            entities,
            inner,
            json!({ "owner": id, "slot": slot }),
            creates,
        );
    }
}
