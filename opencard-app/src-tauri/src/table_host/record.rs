//! 一次记录：`.ocrecord` 文件夹，`record.jsonl` 边玩边追加，图片一起存进去。

use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{self, ErrorKind, Write};
use std::path::{Path, PathBuf};

use serde_json::{json, Value};

use super::assets::Assets;

pub struct Recorder {
    pub name: String,
    folder: PathBuf,
    file: File,
    saved: HashSet<String>,
}

pub fn now() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

impl Recorder {
    /// `first` 是第一行：开始时的样子。
    pub fn start(records: &Path, table: &str, first: &Value, assets: &Assets) -> io::Result<Self> {
        fs::create_dir_all(records)?;
        let base = format!(
            "{}_{}",
            file_name(table),
            chrono::Local::now().format("%Y-%m-%d_%H%M")
        );
        let (name, folder) = create_folder(records, &base)?;
        let started = File::create(folder.join("record.jsonl")).and_then(|file| {
            let mut recorder = Self {
                name,
                folder: folder.clone(),
                file,
                saved: HashSet::new(),
            };
            recorder.write(first, assets)?;
            Ok(recorder)
        });
        if started.is_err() {
            // 没开始成的不留空壳；清不掉也不盖过真正的原因
            let _ = fs::remove_dir_all(&folder);
        }
        started
    }

    /// 追加一行；行里带图片清单时，先把没存过的图片存好。
    pub fn write(&mut self, line: &Value, assets: &Assets) -> io::Result<()> {
        for hash in line["assets"].as_array().into_iter().flatten() {
            let Some(hash) = hash["hash"]
                .as_str()
                .filter(|hash| !self.saved.contains(*hash))
            else {
                continue;
            };
            if let Some(asset) = assets.get(hash) {
                let folder = self.folder.join("assets");
                fs::create_dir_all(&folder)?;
                fs::write(
                    folder.join(format!("{hash}.{}", asset.extension)),
                    &asset.bytes,
                )?;
                self.saved.insert(hash.to_owned());
            }
        }
        // 一次写完整行，崩溃最多丢最后一行
        self.file.write_all(format!("{line}\n").as_bytes())
    }

    pub fn end(mut self) -> io::Result<()> {
        self.write(&json!({ "type": "end", "at": now() }), &Assets::new())
    }
}

/// 同一分钟里的第二次加上序号，不会写进前一次的文件夹。
fn create_folder(records: &Path, base: &str) -> io::Result<(String, PathBuf)> {
    let mut count = 1;
    loop {
        let name = match count {
            1 => format!("{base}.ocrecord"),
            _ => format!("{base}_{count}.ocrecord"),
        };
        let folder = records.join(&name);
        match fs::create_dir(&folder) {
            Err(error) if error.kind() == ErrorKind::AlreadyExists => count += 1,
            result => return result.map(|()| (name, folder)),
        }
    }
}

/// 去掉各系统文件名不允许的字符；长度按字节收，留出日期和后缀。
fn file_name(table: &str) -> String {
    let mut name: String = table
        .chars()
        .map(|char| {
            if char.is_control() || "<>:\"/\\|?*".contains(char) {
                '_'
            } else {
                char
            }
        })
        .collect();
    while name.len() > 150 {
        name.pop();
    }
    match name.trim_matches([' ', '.']) {
        "" => "table".into(),
        name => name.into(),
    }
}
