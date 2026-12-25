//! 对局：现在的牌桌、开局和撤销历史，以及由主机来算的洗牌和随机一面。

use std::collections::HashSet;
use std::sync::Arc;

use rand::seq::{IndexedRandom, SliceRandom};
use serde_json::{json, Value};

use super::areas::{add_areas, Before, Step};
use super::assets::Assets;
use super::ops::{apply, definition, faces, place_of, reject, Object, Rejection};
use super::table::Table;

const HISTORY_LIMIT: usize = 200;

pub struct Game {
    opening: Table,
    pub current: Table,
    undo: Vec<Table>,
    redo: Vec<Table>,
    /// 有几个人有自己的区域。
    seats: usize,
}

/// 做完的一次提交：`steps` 只有普通操作，`did` 是其中由主机算的那些原来叫什么、从第几条到第几条。
pub struct Act {
    pub steps: Vec<Step>,
    did: Vec<(&'static str, usize, usize)>,
}

impl Act {
    /// 给某个人看的 `ops` 和 `did`；不给是谁就是全部。
    pub fn seen_by(&self, player: Option<usize>) -> (Vec<Value>, Vec<&'static str>) {
        let steps: Vec<Vec<Value>> = self
            .steps
            .iter()
            .map(|step| player.map_or_else(|| vec![step.op.clone()], |player| step.seen_by(player)))
            .collect();
        let seen = |(_, from, to): &&(_, usize, usize)| {
            from == to || steps[*from..*to].iter().any(|ops| !ops.is_empty())
        };
        let did = self.did.iter().filter(seen).map(|did| did.0).collect();
        (steps.into_iter().flatten().collect(), did)
    }
}

impl Game {
    pub fn new(opening: Table) -> Self {
        Self {
            current: opening.clone(),
            opening,
            undo: Vec::new(),
            redo: Vec::new(),
            seats: 0,
        }
    }

    /// 前 `seats` 个人都有自己的区域。
    pub fn seat(&mut self, seats: usize) {
        self.seats = seats;
        self.change_objects(|table| add_areas(table, seats));
    }

    /// 几条要么全做，要么全不做，算一步撤销。
    pub fn act(&mut self, requests: &[Value]) -> Result<Act, Rejection> {
        let objects = self.current.objects.clone();
        let mut entities = (*self.current.entities).clone();
        let mut act = Act {
            steps: Vec::with_capacity(requests.len()),
            did: Vec::new(),
        };
        for request in requests {
            // 展开要看前几条做完之后的样子
            let (did, ops) = match request.get("type").and_then(Value::as_str) {
                Some("shuffle") => (Some("shuffle"), shuffle(&entities, &ids_of(request)?)?),
                Some("roll") => (Some("roll"), roll(&objects, &entities, &ids_of(request)?)?),
                _ => (None, vec![with_face(&objects, request)]),
            };
            let from = act.steps.len();
            for op in ops {
                let root = self.current.root();
                let before = Before::new(root, &entities, &op);
                apply(root, &objects, &mut entities, &op)?;
                act.steps.push(before.step(root, &entities, op));
            }
            act.did
                .extend(did.map(|kind| (kind, from, act.steps.len())));
        }
        // 空的提交没有东西可撤销
        if !act.steps.is_empty() {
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

    /// 回到开局，可撤销；给了新的开局就先换上。
    pub fn restart(&mut self, opening: Option<Table>) {
        if let Some(opening) = opening {
            self.opening = opening;
            add_areas(&mut self.opening, self.seats);
        }
        self.advance(self.opening.clone());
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
        let seats = self.seats;
        self.change_objects(|table| {
            table.replace_objects(objects, assets);
            // 换上来的根物体没有区域
            add_areas(table, seats);
        });
    }

    fn change_objects(&mut self, change: impl Fn(&mut Table)) {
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
            change(table);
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
