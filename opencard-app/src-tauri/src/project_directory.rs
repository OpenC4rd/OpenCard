use serde::Serialize;
use std::{
    collections::HashMap,
    fs::ReadDir,
    path::Path,
    sync::{Arc, Mutex},
};
use tauri::State;

#[derive(Default)]
pub struct DirectoryScans(Arc<Mutex<HashMap<String, Arc<Mutex<ReadDir>>>>>);

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectoryEntry {
    name: String,
    is_directory: bool,
    is_file: bool,
    is_symlink: bool,
    /// 子文件夹里有几项，普通的和点开头的分开数；只在请求计数时有。
    #[serde(flatten, skip_serializing_if = "Option::is_none")]
    children: Option<ChildCounts>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct ChildCounts {
    visible_children: usize,
    hidden_children: usize,
}

/// 界面超过 99 就显示 99+，数到这里就够了，不必读完很大的文件夹。
const COUNT_LIMIT: usize = 100;

/// 读不了的文件夹返回 None：不知道有几项，和空的不是一回事。
fn count_children(path: &Path) -> Option<ChildCounts> {
    let mut counts = ChildCounts {
        visible_children: 0,
        hidden_children: 0,
    };
    for entry in std::fs::read_dir(path).ok()?.flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if name.starts_with("._") {
            continue;
        }
        if name.starts_with('.') {
            counts.hidden_children += 1
        } else {
            counts.visible_children += 1
        }
        if counts.visible_children >= COUNT_LIMIT {
            break;
        }
    }
    Some(counts)
}

#[derive(Serialize)]
pub struct DirectoryBatch {
    entries: Vec<DirectoryEntry>,
    done: bool,
}

impl DirectoryScans {
    fn read(&self, path: &str, request_id: &str, count: bool) -> Result<DirectoryBatch, String> {
        let existing = self.0.lock().unwrap().get(request_id).cloned();
        let cursor = if let Some(cursor) = existing {
            cursor
        } else {
            let cursor = Arc::new(Mutex::new(
                std::fs::read_dir(path).map_err(|e| e.to_string())?,
            ));
            self.0
                .lock()
                .unwrap()
                .insert(request_id.to_owned(), cursor.clone());
            cursor
        };
        let mut reader = cursor.lock().unwrap();
        let mut entries = Vec::with_capacity(256);
        let mut done = false;
        for _ in 0..256 {
            let Some(entry) = reader.next() else {
                done = true;
                break;
            };
            let entry = entry.map_err(|e| e.to_string())?;
            let kind = entry.file_type().map_err(|e| e.to_string())?;
            entries.push(DirectoryEntry {
                name: entry.file_name().to_string_lossy().into_owned(),
                is_directory: kind.is_dir(),
                is_file: kind.is_file(),
                is_symlink: kind.is_symlink(),
                children: if count && kind.is_dir() {
                    count_children(&entry.path())
                } else {
                    None
                },
            });
        }
        if done {
            self.0.lock().unwrap().remove(request_id);
        }
        Ok(DirectoryBatch { entries, done })
    }
}

#[tauri::command]
pub async fn read_project_directory(
    path: String,
    request_id: String,
    count_children: bool,
    state: State<'_, DirectoryScans>,
) -> Result<DirectoryBatch, String> {
    let scans = DirectoryScans(state.0.clone());
    tauri::async_runtime::spawn_blocking(move || scans.read(&path, &request_id, count_children))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn cancel_project_directory(request_id: String, state: State<'_, DirectoryScans>) {
    state.0.lock().unwrap().remove(&request_id);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enumerates_one_level_in_bounded_pages_and_releases_cursors() {
        let root = tempfile::tempdir().unwrap();
        for index in 0..513 {
            std::fs::write(root.path().join(format!("item-{index}")), "").unwrap();
        }
        std::fs::create_dir(root.path().join("nested")).unwrap();
        std::fs::write(root.path().join("nested/hidden"), "").unwrap();
        let scans = DirectoryScans::default();
        let mut names = Vec::new();
        loop {
            let page = scans
                .read(root.path().to_str().unwrap(), "one", false)
                .unwrap();
            assert!(page.entries.len() <= 256);
            names.extend(page.entries.into_iter().map(|entry| entry.name));
            if page.done {
                break;
            }
        }
        assert_eq!(names.len(), 514);
        assert!(!names.iter().any(|name| name.contains('/')));
        assert!(scans.0.lock().unwrap().is_empty());
        scans
            .read(root.path().to_str().unwrap(), "cancelled", false)
            .unwrap();
        scans.0.lock().unwrap().remove("cancelled");
        assert!(scans.0.lock().unwrap().is_empty());
    }

    #[test]
    fn counts_direct_children_of_listed_folders_only_when_asked() {
        let root = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(root.path().join("cards/deep")).unwrap();
        std::fs::create_dir(root.path().join("empty")).unwrap();
        std::fs::create_dir(root.path().join("many")).unwrap();
        for name in [
            "cards/a.png",
            "cards/.hidden",
            "cards/deep/b.png",
            "file.txt",
        ] {
            std::fs::write(root.path().join(name), "").unwrap();
        }
        for index in 0..150 {
            std::fs::write(root.path().join(format!("many/{index}")), "").unwrap();
        }
        let path = root.path().to_str().unwrap();
        let scans = DirectoryScans::default();
        let children = |name: &str, count: bool| {
            scans
                .read(path, name, count)
                .unwrap()
                .entries
                .into_iter()
                .find(|entry| entry.name == name)
                .unwrap()
                .children
                .map(|it| (it.visible_children, it.hidden_children))
        };
        assert_eq!(children("cards", true), Some((2, 1)));
        assert_eq!(children("empty", true), Some((0, 0)));
        assert_eq!(children("many", true), Some((COUNT_LIMIT, 0)));
        assert_eq!(children("file.txt", true), None);
        assert_eq!(children("cards", false), None);
    }
}
