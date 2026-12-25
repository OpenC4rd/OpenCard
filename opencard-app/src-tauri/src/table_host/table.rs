//! 一张牌桌：引用都换成了定义、图片都换成了哈希的 ocstate。
//! 物体和图片清单在各步撤销之间共用一份，每步只多存实物。

use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use serde_json::{json, Map, Value};

use super::assets::{read_image, Assets};
use super::ops::{is_name, Object};
use super::views::{default_panel, view_of};

#[derive(Clone)]
pub struct Table {
    /// `objects` 和 `entities` 以外的字段。
    head: Arc<Object>,
    pub objects: Arc<Object>,
    pub entities: Arc<Object>,
    /// 协议里的 `assets` 清单，每张图一项。
    pub assets: Arc<Vec<Value>>,
}

impl Table {
    /// 读入调用方给的牌桌，连同用到的图片。规整方式同 TS 的 `normalizeOcstate`：只对名字严格。
    pub fn load(state: Value) -> Result<(Self, Assets), String> {
        let Value::Object(mut head) = state else {
            return Err("Table state must be an object".into());
        };
        let mut objects = take_entries(&mut head, "objects");
        let entities = take_entries(&mut head, "entities");
        check_names(&objects, &entities)?;
        let assets = resolve_images(&mut objects);
        // 桌子自己的不算：再放一张桌子没有意义
        let desk = head.get("root").and_then(Value::as_str);
        let desk = desk.and_then(|root| entities.get(root)?["object"].as_str());
        let has_panel = objects.iter().any(|(name, object)| {
            let mut slots = object["slots"]
                .as_object()
                .into_iter()
                .flat_map(Map::values);
            Some(name.as_str()) != desk && slots.any(|slot| view_of(slot).is_some())
        });
        if !has_panel {
            objects.insert("octable-panel".into(), default_panel());
        }
        let table = Self {
            head: Arc::new(head),
            assets: Arc::new(list_assets(&objects, &assets)),
            objects: Arc::new(objects),
            entities: Arc::new(entities),
        };
        Ok((table, assets))
    }

    pub fn root(&self) -> Option<&str> {
        self.head.get("root")?.as_str()
    }

    pub fn to_value(&self) -> Value {
        let mut state = (*self.head).clone();
        state.insert("objects".into(), (*self.objects).clone().into());
        state.insert("entities".into(), (*self.entities).clone().into());
        state.into()
    }

    /// 换上新的定义，开局时读不出来、现在有了的也补上；`assets` 里要已经有新旧所有图片。
    pub fn replace_objects(&mut self, objects: &Object, assets: &Assets) {
        let mut next = (*self.objects).clone();
        for (name, object) in objects {
            next.insert(name.clone(), object.clone());
        }
        self.assets = Arc::new(list_assets(&next, assets));
        self.objects = Arc::new(next);
    }
}

/// 取出一项容器，里面不是对象的都当成空的；没换成定义的引用也在这里去掉，不会把项目路径发出去。
fn take_entries(head: &mut Object, key: &str) -> Object {
    let Some(Value::Object(mut entries)) = head.shift_remove(key) else {
        return Map::new();
    };
    for entry in entries.values_mut().filter(|entry| !entry.is_object()) {
        *entry = Map::new().into();
    }
    entries
}

fn check_names(objects: &Object, entities: &Object) -> Result<(), String> {
    let keys = |value: &Value, key: &str| -> Vec<String> {
        let entries = value.get(key).and_then(Value::as_object);
        entries.into_iter().flat_map(Map::keys).cloned().collect()
    };
    let mut names: Vec<String> = objects.keys().chain(entities.keys()).cloned().collect();
    for object in objects.values() {
        names.extend(keys(object, "slots"));
        names.extend(keys(object, "faces"));
        for face in object
            .get("faces")
            .and_then(Value::as_object)
            .into_iter()
            .flat_map(Map::values)
        {
            names.extend(keys(face, "layout"));
        }
    }
    for entity in entities.values() {
        names.extend(keys(entity, "slots"));
    }
    match names.iter().find(|name| !is_name(name)) {
        Some(name) => Err(format!("Table has an invalid name: {name:?}")),
        None => Ok(()),
    }
}

fn faces_mut(objects: &mut Object) -> impl Iterator<Item = &mut Object> {
    objects
        .values_mut()
        .filter_map(|object| object.get_mut("faces")?.as_object_mut())
        .flat_map(Map::values_mut)
        .filter_map(Value::as_object_mut)
}

/// 把图片的本机路径换成哈希，读不到的去掉；`source` 写着来源文档的路径，也不对外给。
fn resolve_images(objects: &mut Object) -> Assets {
    let mut assets = Assets::new();
    let mut read = HashMap::<String, Option<String>>::new();
    for object in objects.values_mut().filter_map(Value::as_object_mut) {
        object.shift_remove("source");
    }
    for face in faces_mut(objects) {
        let hash = face.get("image").and_then(Value::as_str).and_then(|path| {
            read.entry(path.to_owned())
                .or_insert_with(|| {
                    let (hash, asset) = read_image(path)?;
                    assets.insert(hash.clone(), asset);
                    Some(hash)
                })
                .clone()
        });
        match hash {
            Some(hash) => face["image"] = hash.into(),
            None => {
                face.shift_remove("image");
            }
        }
    }
    assets
}

fn list_assets(objects: &Object, assets: &Assets) -> Vec<Value> {
    let mut seen = HashSet::new();
    objects
        .values()
        .filter_map(|object| object.get("faces")?.as_object())
        .flat_map(Map::values)
        .filter_map(|face| face.get("image")?.as_str())
        .filter(|hash| seen.insert(*hash))
        .filter_map(|hash| {
            let asset = assets.get(hash)?;
            Some(json!({ "hash": hash, "type": asset.mime, "bytes": asset.bytes.len() }))
        })
        .collect()
}
