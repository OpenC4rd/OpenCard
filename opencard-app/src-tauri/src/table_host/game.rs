//! 对局：现在的牌桌、开局和撤销历史，以及由主机来算的洗牌和随机一面。

use std::collections::HashSet;
use std::sync::Arc;

use rand::seq::{IndexedRandom, SliceRandom};
use serde_json::{json, Value};

use super::assets::Assets;
use super::ops::{apply, definition, faces, place_of, reject, Object, Rejection};
use super::table::Table;

const HISTORY_LIMIT: usize = 200;

pub struct Game {
    opening: Table,
    pub current: Table,
    undo: Vec<Table>,
    redo: Vec<Table>,
}

/// 做完的一次提交：`ops` 只有普通操作，`did` 是其中由主机算的那些原来叫什么。
pub struct Act {
    pub before: Table,
    pub ops: Vec<Value>,
    pub did: Vec<&'static str>,
}

impl Game {
    pub fn new(opening: Table) -> Self {
        Self {
            current: opening.clone(),
            opening,
            undo: Vec::new(),
            redo: Vec::new(),
        }
    }

    /// 几条要么全做，要么全不做，算一步撤销。`player` 是谁提的。
    pub fn act(
        &mut self,
        requests: &[Value],
        player: &str,
        is_host: bool,
    ) -> Result<Act, Rejection> {
        let objects = self.current.objects.clone();
        let mut entities = (*self.current.entities).clone();
        let mut act = Act {
            before: self.current.clone(),
            ops: Vec::with_capacity(requests.len()),
            did: Vec::new(),
        };
        for request in requests {
            // 展开要看前几条做完之后的样子
            let (did, ops) = match request.get("type").and_then(Value::as_str) {
                Some("shuffle") => (Some("shuffle"), shuffle(&entities, &ids_of(request)?)?),
                Some("roll") => (Some("roll"), roll(&objects, &entities, &ids_of(request)?)?),
                _ => (None, vec![with_face(&objects, request)]),
            };
            for op in &ops {
                check_owner(&entities, op, player, is_host)?;
                apply(self.current.root(), &objects, &mut entities, op)?;
            }
            act.ops.extend(ops);
            act.did.extend(did);
        }
        // 空的提交没有东西可撤销
        if !act.ops.is_empty() {
            let mut next = self.current.clone();
            next.entities = Arc::new(entities);
            self.advance(next);
        }
        Ok(act)
    }

    fn advance(&mut self, next: Table) {
        self.undo.push(std::mem::replace(&mut self.current, next));
        if self.undo.len() > HISTORY_LIMIT {
            self.undo.remove(0);
        }
        self.redo.clear();
    }

    /// 回到开局，可撤销；给了新的开局就先换上。只有主人不变，不用每局重新绑定；
    /// 开局之后才加的，有主人的空着留在桌上。
    pub fn restart(&mut self, opening: Option<Table>) {
        if let Some(opening) = opening {
            self.opening = opening;
        }
        let mut next = self.opening.clone();
        let mut entities = (*next.entities).clone();
        for (id, entity) in self.current.entities.iter() {
            let Some(player) = entity.get("player") else {
                continue;
            };
            // 开局之后才加的照原位重新放一个，垫在最下面；新的开局里放不了就算了
            if let Some((owner, slot, _)) = place_of(&self.current.entities, id) {
                let mut create = entity.clone();
                create["type"] = "create".into();
                create["id"] = id.as_str().into();
                create["to"] = json!({ "owner": owner, "slot": slot, "index": 0 });
                for key in ["x", "y"].into_iter().filter(|key| !entity[*key].is_null()) {
                    create["to"][key] = entity[key].clone();
                }
                let _ = apply(next.root(), &next.objects, &mut entities, &create);
            }
            let bind = json!({ "type": "bind", "id": id, "player": player });
            let _ = apply(next.root(), &next.objects, &mut entities, &bind);
        }
        next.entities = Arc::new(entities);
        self.advance(next);
    }

    pub fn undo(&mut self) -> bool {
        step(&mut self.undo, &mut self.current, &mut self.redo)
    }

    pub fn redo(&mut self) -> bool {
        step(&mut self.redo, &mut self.current, &mut self.undo)
    }

    fn tables(&mut self) -> impl Iterator<Item = &mut Table> {
        [&mut self.opening, &mut self.current]
            .into_iter()
            .chain(&mut self.undo)
            .chain(&mut self.redo)
    }

    /// 物体换了新定义：历史里的也一起换，撤销不会退回旧的牌面。
    pub fn update_objects(&mut self, objects: &Object, assets: &Assets) {
        // 大多数步骤共用同一份物体，换一次就够，换完继续共用
        let mut replaced: Vec<(Arc<Object>, Table)> = Vec::new();
        for table in self.tables() {
            if let Some((_, done)) = replaced
                .iter()
                .find(|(old, _)| Arc::ptr_eq(old, &table.objects))
            {
                table.objects = done.objects.clone();
                table.assets = done.assets.clone();
                continue;
            }
            let old = table.objects.clone();
            table.replace_objects(objects, assets);
            replaced.push((old, table.clone()));
        }
    }

    /// 现在、开局和历史里还用得到的图片。
    pub fn used_assets(&mut self) -> HashSet<String> {
        self.tables()
            .flat_map(|table| table.assets.iter())
            .filter_map(|asset| Some(asset["hash"].as_str()?.to_owned()))
            .collect()
    }
}

fn step(from: &mut Vec<Table>, current: &mut Table, to: &mut Vec<Table>) -> bool {
    let Some(next) = from.pop() else {
        return false;
    };
    to.push(std::mem::replace(current, next));
    true
}

/// 新建时没写面就补上第一个，各家客户端不用自己猜。
fn with_face(objects: &Object, request: &Value) -> Value {
    let mut op = request.clone();
    if op["type"] == "create" && op["face"].is_null() {
        let object = op["object"].as_str().and_then(|name| objects.get(name));
        if let Some(face) = object.and_then(|object| faces(object).first().copied()) {
            op["face"] = face.as_str().into();
        }
    }
    op
}

/// 没有主人的，谁都可以绑定；已经有主人的，只有他和房主能解除或删除，免得别人把里面的东西倒出来看。
fn check_owner(
    entities: &Object,
    op: &Value,
    player: &str,
    is_host: bool,
) -> Result<(), Rejection> {
    let Some(entity) = op["id"].as_str().and_then(|id| entities.get(id)) else {
        return Ok(());
    };
    let is_free = entity["player"]
        .as_str()
        .is_none_or(|owner| owner == player);
    match (op["type"].as_str(), op["player"].as_str()) {
        (Some("bind" | "delete"), None) if is_free || is_host => Ok(()),
        (Some("bind"), Some(new)) if is_free && new == player => Ok(()),
        (Some("bind" | "delete"), _) => reject("owned", op["id"].as_str()),
        _ => Ok(()),
    }
}

fn ids_of(request: &Value) -> Result<Vec<&str>, Rejection> {
    let ids = request["ids"]
        .as_array()
        .and_then(|ids| ids.iter().map(Value::as_str).collect());
    match ids {
        Some(ids) => Ok(ids),
        None => reject("message-invalid", None),
    }
}

/// 打乱先后，放在其中最上面那个原来的高度。
/// 每一条的序号都按前几条做完之后的样子算，同 `ocstateOps.ts` 的 `placesBefore`。
fn shuffle(entities: &Object, ids: &[&str]) -> Result<Vec<Value>, Rejection> {
    let chosen: HashSet<&str> = ids.iter().copied().collect();
    let place = ids.first().and_then(|id| place_of(entities, id));
    let Some((owner, slot, contents)) = place else {
        return reject("shuffle-invalid", None);
    };
    let present: HashSet<&str> = contents.iter().filter_map(Value::as_str).collect();
    if ids.len() < 2 || chosen.len() != ids.len() || !chosen.is_subset(&present) {
        return reject("shuffle-invalid", None);
    }
    let is_chosen = |id: &Value| id.as_str().is_some_and(|id| chosen.contains(id));
    let top = contents.iter().rposition(is_chosen).unwrap_or_default();
    let above = contents.get(top + 1);
    let mut shuffled = ids.to_vec();
    shuffled.shuffle(&mut rand::rng());
    let mut rest = contents.clone();
    Ok(shuffled
        .into_iter()
        .map(|id| {
            let mut to = json!({ "owner": owner, "slot": slot });
            if let Some(above) = above {
                rest.retain(|other| other != id);
                let index = rest
                    .iter()
                    .position(|other| other == above)
                    .unwrap_or(rest.len());
                rest.insert(index, id.into());
                to["index"] = index.into();
            }
            json!({ "type": "move", "id": id, "to": to })
        })
        .collect())
}

fn roll(objects: &Object, entities: &Object, ids: &[&str]) -> Result<Vec<Value>, Rejection> {
    ids.iter()
        .map(|id| {
            let Some(entity) = entities.get(*id) else {
                return reject("entity-missing", Some(id));
            };
            match faces(definition(objects, entity)?).choose(&mut rand::rng()) {
                Some(face) => Ok(json!({ "type": "face", "id": id, "face": face })),
                None => reject("face-unknown", None),
            }
        })
        .collect()
}
