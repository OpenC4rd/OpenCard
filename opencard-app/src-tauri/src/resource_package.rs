//! 资源包归档的读取与解开。
//!
//! 一个 `.ocpack` 就是一个 zip。包在 `.opencard/manifest.json` 里自述身份，并带一张
//! `.opencard/fingerprint.txt` 指纹纸条：包内所有文件内容算出来的 sha256。纸条自己不算在内，
//! 所以"内容一样 → 指纹一样"，与压缩方式、写入时间、条目顺序无关。
//!
//! 两件事分开：
//! - [`read_resource_package`] 只随机访问 zip 中央目录里的两个小条目，**不解开**就知道包是谁、
//!   指纹是什么；它不需要知道缓存在哪。
//! - [`unpack_resource_package`] 才真正落到包缓存根下的 `<指纹>/`。目录名就是指纹，
//!   所以同一个包被多少个项目用到都只解一次；两个不同的包不可能撞进同一个目录。
//!
//! 解开是派生的：缓存删掉不影响任何东西，下次用到会重新解一遍。
//!
//! 缓存根由调用方（前端）传入 —— 布局只有一个出口（`src/shared/storage/appStoragePaths.ts`），
//! 这里不拼 `.opencard`。根**内部**的一切由本模块拥有，包括集合目录里的 `index.json`。

use crate::app_storage::directory_bytes;
use crate::package_archive::{
    declared_fingerprint, hash_projection, manifest_cover, manifest_text, open_archive,
    parse_fingerprint, read_zip_entry, ArchiveProjection, MANIFEST_PATH, MAX_FILE_BYTES,
};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::File;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

/// "最后一次用到"的印记：缓存根下一个 `.used.<指纹>` 文件，清理时按它的修改时间排序
/// 决定先删谁。放在根上、不放进包目录 —— 包目录里多一个文件会让"包内文件清单"这句话不准确。
const USED_PREFIX: &str = ".used.";

/// 解压到一半的目录以 `.` 开头，而指纹永远是十六进制，所以两者不会相撞。
const STAGING_PREFIX: &str = ".unpack-";

static PACKAGE_MUTATION_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadResourcePackageRequest {
    pub source_path: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeResourcePackageInspection {
    pub manifest_json: String,
    /// 包自己声明的指纹。它是声明，不是证明 —— 解开时才会重算一遍对账。
    pub fingerprint: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UnpackResourcePackageRequest {
    pub source_path: String,
    /// 调用方读到的指纹。归档在读取之后被换掉的话，这里就对不上了。
    pub fingerprint: String,
    /// 包缓存根（`<软件存储>/cache/snapshots`）。
    pub snapshots_root: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeResourcePackageUnpack {
    pub root_path: String,
}

/// 缓存根来自前端，所以这里确认它是绝对路径：相对路径会落在进程的工作目录上，
/// 那是"缓存跑到了谁都找不到的地方"，不是可以接受的降级。
fn absolute_snapshots_root(raw: &str) -> Result<PathBuf, String> {
    let path = PathBuf::from(raw);
    if !path.is_absolute() {
        return Err("The package cache root must be an absolute path".to_string());
    }
    Ok(path)
}

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn stamp_path(snapshots_root: &Path, fingerprint: &str) -> PathBuf {
    snapshots_root.join(format!("{USED_PREFIX}{fingerprint}"))
}

/// 记下"这个包刚被用到"。写在文件内容里而不是靠长度：非空写入才一定会刷新修改时间。
/// 写不进去不算失败 —— 最坏只是清理时先删它。
fn mark_used(snapshots_root: &Path, fingerprint: &str) {
    let _ = std::fs::write(
        stamp_path(snapshots_root, fingerprint),
        now_millis().to_string(),
    );
}

fn modified_at(path: &Path) -> SystemTime {
    std::fs::metadata(path)
        .and_then(|metadata| metadata.modified())
        .unwrap_or(UNIX_EPOCH)
}

/// 半个解压目录是进程被中断时留下的，直接删；用户手删缓存也不需要任何恢复。
fn recover_unpacking(snapshots_root: &Path) -> Result<(), String> {
    let entries = match std::fs::read_dir(snapshots_root) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(format!("Cannot read the package cache: {error}")),
    };
    for entry in entries {
        let path = entry.map_err(|error| error.to_string())?.path();
        let name = path
            .file_name()
            .and_then(|value| value.to_str())
            .unwrap_or("");
        if name.starts_with(STAGING_PREFIX) {
            let _ = retry_access_denied(|| std::fs::remove_dir_all(&path));
        }
    }
    Ok(())
}

/// 超过上限就按"最后一次用到"从旧到新删，直到降回上限以内。刚解开的那一份永远留下 ——
/// 它正是这次调用的目的。
///
/// "最后用到"取自 `.used.<指纹>` 的修改时间，没有印记的按最旧算（刚解开就盖了印记，
/// 所以没有印记只意味着印记被删了）。占用字节数现量一次：目录名是内容指纹，量出来的
/// 值不会变，而省这一次遍历不值得再维护一份必须和磁盘保持一致的清单。
fn prune_cache(snapshots_root: &Path, max_bytes: u64) -> Result<(), String> {
    let entries = match std::fs::read_dir(snapshots_root) {
        Ok(entries) => entries,
        // 还没有任何包被解开过：没有东西要清，这不是错误。
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(format!("Cannot read the package cache: {error}")),
    };
    let mut packages: Vec<(String, PathBuf, u64)> = Vec::new();
    let mut used_at = HashMap::new();
    for entry in entries {
        let path = entry.map_err(|error| error.to_string())?.path();
        let name = path
            .file_name()
            .and_then(|value| value.to_str())
            .unwrap_or("")
            .to_string();
        if path.is_dir() {
            // 半个解压目录以 `.` 开头，不是包。
            if name.starts_with('.') {
                continue;
            }
            let bytes = directory_bytes(&path);
            packages.push((name, path, bytes));
        } else if let Some(fingerprint) = name.strip_prefix(USED_PREFIX) {
            used_at.insert(fingerprint.to_string(), modified_at(&path));
        }
    }
    // 目录已经不在的印记留着只会攒垃圾，顺手清掉。
    for fingerprint in used_at.keys() {
        if !packages.iter().any(|(name, _, _)| name == fingerprint) {
            let _ = std::fs::remove_file(stamp_path(snapshots_root, fingerprint));
        }
    }
    let total = packages.iter().map(|(_, _, bytes)| *bytes).sum::<u64>();
    if total <= max_bytes {
        return Ok(());
    }
    packages.sort_by_key(|(name, _, _)| *used_at.get(name).unwrap_or(&UNIX_EPOCH));
    let mut remaining = total;
    for (name, path, bytes) in packages {
        if remaining <= max_bytes {
            break;
        }
        if retry_access_denied(|| std::fs::remove_dir_all(&path)).is_ok() {
            remaining = remaining.saturating_sub(bytes);
            let _ = std::fs::remove_file(stamp_path(snapshots_root, &name));
        }
    }
    Ok(())
}

/// Windows 上刚写出成百上千个文件后立刻换目录/删目录，会被杀毒软件或索引器的短暂占住挡成
/// "拒绝访问"（os error 5）；稍等重试通常就过去了。其它错误直接返回，不掩盖真实问题。
fn retry_access_denied<T>(mut operation: impl FnMut() -> std::io::Result<T>) -> std::io::Result<T> {
    let mut denied = None;
    for attempt in 0..5 {
        match operation() {
            Ok(value) => return Ok(value),
            Err(error) if error.kind() == std::io::ErrorKind::PermissionDenied => {
                denied = Some(error);
                std::thread::sleep(std::time::Duration::from_millis(50 * (attempt + 1)));
            }
            Err(error) => return Err(error),
        }
    }
    Err(denied.expect("a denied attempt was recorded"))
}

/// 解开一个包。
fn extract_into(projection: &mut ArchiveProjection, staging: &Path) -> Result<(), String> {
    std::fs::create_dir_all(staging)
        .map_err(|error| format!("Cannot create the package staging directory: {error}"))?;
    for entry in projection.entries.clone() {
        let mut zip_file = projection
            .archive
            .by_index(entry.index)
            .map_err(|error| format!("Cannot read {}: {error}", entry.path))?;
        let destination = staging.join(&entry.path);
        if let Some(parent) = destination.parent() {
            std::fs::create_dir_all(parent).map_err(|error| {
                format!("Cannot create the directory for {}: {error}", entry.path)
            })?;
        }
        let mut out = File::create(&destination)
            .map_err(|error| format!("Cannot write {}: {error}", entry.path))?;
        std::io::copy(&mut zip_file, &mut out)
            .map_err(|error| format!("Cannot write {}: {error}", entry.path))?;
    }
    Ok(())
}

fn unpack_blocking(
    request: &UnpackResourcePackageRequest,
) -> Result<NativeResourcePackageUnpack, String> {
    // 同一时刻只允许一次解开：两个项目同时开、各带同一个包时，两边会撞进同一个目标目录。
    let _guard = PACKAGE_MUTATION_LOCK
        .get_or_init(|| Mutex::new(()))
        .lock()
        .map_err(|_| "Package mutation lock is poisoned".to_string())?;

    let source = std::fs::canonicalize(&request.source_path)
        .map_err(|error| format!("Cannot access package: {error}"))?;
    let mut projection = open_archive(&source)?;
    let manifest = manifest_text(&mut projection)?;
    let declared = declared_fingerprint(&mut projection)?;
    if declared != request.fingerprint {
        return Err("Package changed since it was inspected".to_string());
    }
    // 纸条是声明，重算是核对：这一步才让"指纹 = 内容"成立，也正因为它成立，
    // 指纹才可以拿去做目录名。
    if hash_projection(&mut projection)? != declared {
        return Err("Package content does not match its fingerprint".to_string());
    }

    let root = absolute_snapshots_root(&request.snapshots_root)?;
    std::fs::create_dir_all(&root)
        .map_err(|error| format!("Cannot create the package cache: {error}"))?;
    recover_unpacking(&root)?;
    let target = root.join(&declared);
    if target.is_dir() {
        // 已经解过了。清单对不上说明有另一个内容不同的包自称同一个指纹 —— 那不是一个包。
        let installed = std::fs::read_to_string(target.join(MANIFEST_PATH)).unwrap_or_default();
        if installed != manifest {
            return Err("Package content does not match its fingerprint".to_string());
        }
        mark_used(&root, &declared);
        return Ok(NativeResourcePackageUnpack {
            root_path: target.to_string_lossy().to_string(),
        });
    }

    let staging = root.join(format!("{STAGING_PREFIX}{}", now_millis()));
    let _ = std::fs::remove_dir_all(&staging);
    if let Err(error) = extract_into(&mut projection, &staging) {
        let _ = std::fs::remove_dir_all(&staging);
        return Err(error);
    }
    if let Err(error) = std::fs::rename(&staging, &target) {
        let _ = std::fs::remove_dir_all(&staging);
        return Err(format!(
            "Cannot move the unpacked package into place: {error}"
        ));
    }
    mark_used(&root, &declared);
    // 这里不淘汰：会话中缓存是活的，另一个打开的项目可能正在读某个包目录；工作集超过上限时，
    // 「解开这份就淘汰那份」还会和前端的重新排队形成死循环。淘汰只在启动维护做一次。
    // ponytail: 上限是全局的，需要超过它的项目每次启动都要重解压；真有人抱怨再把上限做成设置。
    Ok(NativeResourcePackageUnpack {
        root_path: target.to_string_lossy().to_string(),
    })
}

/// 读出包是谁、指纹是什么 —— 不解开归档，也不需要知道缓存在哪。
#[tauri::command]
pub async fn read_resource_package(
    request: ReadResourcePackageRequest,
) -> Result<NativeResourcePackageInspection, String> {
    let source = std::fs::canonicalize(&request.source_path)
        .map_err(|error| format!("Cannot access package: {error}"))?;
    let mut projection = open_archive(&source)?;
    let manifest_json = manifest_text(&mut projection)?;
    let fingerprint = declared_fingerprint(&mut projection)?;
    Ok(NativeResourcePackageInspection {
        manifest_json,
        fingerprint,
    })
}

/// 详情视图要的是"这个文件自己长什么样"：只多读封面那一个条目，不解开、也不看项目里的包表。
/// 没有封面、封面比上限大、读不出来都不是错误 —— 返回空字节，界面自己留空。
#[tauri::command]
pub async fn read_resource_package_cover(
    request: ReadResourcePackageRequest,
) -> Result<tauri::ipc::Response, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let source = std::fs::canonicalize(&request.source_path)
            .map_err(|error| format!("Cannot access package: {error}"))?;
        let mut projection = open_archive(&source)?;
        let manifest_json = manifest_text(&mut projection)?;
        // 条目表在 open_archive 里已经过路径、大小、压缩比校验，所以匹配到的字节可以直读。
        let index = manifest_cover(&manifest_json).and_then(|cover| {
            projection
                .entries
                .iter()
                .find(|entry| entry.path.to_lowercase() == cover)
                .map(|entry| entry.index)
        });
        let Some(index) = index else {
            return Ok(tauri::ipc::Response::new(Vec::new()));
        };
        let bytes = read_zip_entry(&mut projection.archive, index, MAX_FILE_BYTES)?;
        Ok(tauri::ipc::Response::new(bytes))
    })
    .await
    .map_err(|error| format!("Cannot read the package cover: {error}"))?
}

#[tauri::command]
pub async fn unpack_resource_package(
    request: UnpackResourcePackageRequest,
) -> Result<NativeResourcePackageUnpack, String> {
    tauri::async_runtime::spawn_blocking(move || unpack_blocking(&request))
        .await
        .map_err(|error| format!("Cannot unpack the package: {error}"))?
}

/// 盖使用印记。淘汰按"最后一次用到"从旧到新排序，而"用到"发生在项目加载环境那一次 ——
/// 已经解开的包不会再走 unpack，所以印记只能在这里补。指纹不合法就跳过，写不上也不报错：
/// 印记只影响淘汰顺序，不得阻止缓存使用。
#[tauri::command]
pub async fn mark_resource_packages_used(
    snapshots_root: String,
    fingerprints: Vec<String>,
) -> Result<(), String> {
    let root = absolute_snapshots_root(&snapshots_root)?;
    if !root.is_dir() {
        return Ok(());
    }
    for fingerprint in fingerprints
        .iter()
        .filter_map(|value| parse_fingerprint(value))
    {
        mark_used(&root, &fingerprint);
    }
    Ok(())
}

/// 应用启动时清一次：删掉中断留下的半个解压目录，并把缓存降回传入的上限以内。
/// 上限由设置决定，所以由前端传进来；它只影响淘汰顺序，不影响任何包能不能用。
#[tauri::command]
pub async fn recover_resource_package_cache(
    snapshots_root: String,
    max_bytes: u64,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = absolute_snapshots_root(&snapshots_root)?;
        recover_unpacking(&root)?;
        prune_cache(&root, max_bytes)
    })
    .await
    .map_err(|error| format!("Cannot clean the package cache: {error}"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::package_archive::{normalize_archive_path, CONTENT_HASH_TAG, FINGERPRINT_PATH};
    use sha2::{Digest, Sha256};

    #[test]
    fn portable_paths_reject_platform_traps() {
        for path in [
            b"../escape".as_slice(),
            b"fonts\\bad.ttf",
            b"CON",
            b"font.ttf.",
            b"a//b",
        ] {
            assert!(normalize_archive_path(path).is_err(), "accepted {:?}", path);
        }
        assert_eq!(
            normalize_archive_path(b".opencard/fonts/fonts.json").unwrap(),
            ".opencard/fonts/fonts.json"
        );
    }

    #[test]
    fn a_note_is_one_line_of_hex() {
        let value = "a".repeat(64);
        // 大小写不敏感：纸条是人能打开看的文件，十六进制的大小写不该决定它读不读得出来。
        assert_eq!(
            parse_fingerprint(&format!("{value}\n")).as_deref(),
            Some(value.as_str())
        );
        assert_eq!(
            parse_fingerprint(&value.to_uppercase()).as_deref(),
            Some(value.as_str())
        );
        for text in [
            "",
            &format!("sha256:{value}"),
            &"a".repeat(63),
            &"a".repeat(65),
            &"z".repeat(64),
        ] {
            assert!(parse_fingerprint(text).is_none(), "accepted {:?}", text);
        }
    }

    /// 按"包内路径排序 + 域标签 + 路径长度/路径/内容长度/内容、纸条除外"独立算一遍指纹。
    /// 这里**故意**把字节布局照抄一遍：它冻结的是包格式本身，改坏了这条测试就该红。
    fn expected_fingerprint(entries: &[(&str, &str)]) -> String {
        let mut hashed = entries
            .iter()
            .filter(|(path, _)| !path.eq_ignore_ascii_case(FINGERPRINT_PATH))
            .collect::<Vec<_>>();
        hashed.sort_by(|left, right| left.0.cmp(right.0));
        let mut digest = Sha256::new();
        digest.update(CONTENT_HASH_TAG);
        for (path, content) in hashed {
            digest.update((path.len() as u64).to_be_bytes());
            digest.update(path.as_bytes());
            digest.update((content.len() as u64).to_be_bytes());
            digest.update(content.as_bytes());
        }
        format!("{:x}", digest.finalize())
    }

    fn write_package(path: &Path, entries: &[(&str, &str)], note: Option<&str>) {
        use std::io::Write;
        use zip::write::SimpleFileOptions;
        use zip::{CompressionMethod, ZipWriter};

        let mut writer = ZipWriter::new(File::create(path).unwrap());
        let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        for (entry_path, content) in entries {
            writer.start_file(*entry_path, options).unwrap();
            writer.write_all(content.as_bytes()).unwrap();
        }
        if let Some(note) = note {
            writer.start_file(FINGERPRINT_PATH, options).unwrap();
            writer.write_all(note.as_bytes()).unwrap();
        }
        writer.finish().unwrap();
    }

    fn temp_package_path(name: &str) -> PathBuf {
        std::env::temp_dir().join(format!("opencard-{name}-{}.ocpack", now_millis()))
    }

    #[test]
    fn the_note_is_the_content_hash_of_everything_else_in_the_package() {
        let entries = [
            (MANIFEST_PATH, "{\"name\":\"t\"}"),
            (".opencard/fonts/fonts.json", "{}"),
            ("fonts/a.ttf", "aaaa"),
        ];
        let expected = expected_fingerprint(&entries);

        let path = temp_package_path("fingerprint");
        write_package(&path, &entries, Some(&format!("{expected}\n")));
        let mut projection = open_archive(&path).unwrap();
        assert_eq!(declared_fingerprint(&mut projection).unwrap(), expected);
        assert_eq!(hash_projection(&mut projection).unwrap(), expected);

        // 纸条换成别的值，算出来的还是同一个 —— 它自己被排除在内容之外。
        let rewritten = temp_package_path("fingerprint-rewritten");
        let zeroes = format!("{}\n", "0".repeat(64));
        write_package(&rewritten, &entries, Some(&zeroes));
        let mut rewritten_projection = open_archive(&rewritten).unwrap();
        assert_eq!(
            declared_fingerprint(&mut rewritten_projection).unwrap(),
            "0".repeat(64)
        );
        assert_eq!(
            hash_projection(&mut rewritten_projection).unwrap(),
            expected
        );

        // 写入顺序不影响值：按包内路径排序是规则的一部分。
        let shuffled = temp_package_path("fingerprint-shuffled");
        write_package(
            &shuffled,
            &[entries[2], entries[0], entries[1]],
            Some(&format!("{expected}\n")),
        );
        let mut shuffled_projection = open_archive(&shuffled).unwrap();
        assert_eq!(hash_projection(&mut shuffled_projection).unwrap(), expected);

        for path in [path, rewritten, shuffled] {
            let _ = std::fs::remove_file(path);
        }
    }

    #[test]
    fn a_package_without_a_readable_note_is_not_a_package() {
        let entries = [(MANIFEST_PATH, "{}")];
        let missing = temp_package_path("no-fingerprint");
        write_package(&missing, &entries, None);
        let mut missing_projection = open_archive(&missing).unwrap();
        assert!(declared_fingerprint(&mut missing_projection).is_err());

        let blank = temp_package_path("blank-fingerprint");
        write_package(&blank, &entries, Some("\n"));
        let mut blank_projection = open_archive(&blank).unwrap();
        assert!(declared_fingerprint(&mut blank_projection).is_err());

        for path in [missing, blank] {
            let _ = std::fs::remove_file(path);
        }
    }

    #[test]
    fn the_cover_note_comes_from_the_manifest_and_is_matched_case_insensitively() {
        assert_eq!(
            manifest_cover("{\"cover\":\" Covers/Cover.PNG \"}"),
            Some("covers/cover.png".to_string())
        );
        assert_eq!(manifest_cover("{}"), None);
        assert_eq!(manifest_cover("{\"cover\":\"   \"}"), None);
        assert_eq!(manifest_cover("not json"), None);
    }

    /// 造一个假缓存根：每个名字一个目录，里面一个若干字节的文件。
    fn temp_cache_root(name: &str, packages: &[(&str, u64)]) -> PathBuf {
        let root = std::env::temp_dir().join(format!("opencard-cache-{name}-{}", now_millis()));
        let _ = std::fs::remove_dir_all(&root);
        for (package, bytes) in packages {
            let directory = root.join(package);
            std::fs::create_dir_all(&directory).unwrap();
            std::fs::write(directory.join("payload"), vec![0_u8; *bytes as usize]).unwrap();
        }
        root
    }

    /// 印记的先后靠写文件内容，所以这里按给定顺序逐个盖，中间隔一下让修改时间能分辨。
    fn stamp_in_order(root: &Path, fingerprints: &[&str]) {
        for fingerprint in fingerprints {
            mark_used(root, fingerprint);
            std::thread::sleep(std::time::Duration::from_millis(2));
        }
    }

    /// 印记的名字按归一化后的指纹算：目录名是小写十六进制，印记大写了就永远对不上包目录，
    /// 会被当成"目录已不在"的垃圾清掉 —— 于是"最后用到"排序又退化回解压顺序。
    #[test]
    fn a_usage_stamp_is_written_for_a_valid_fingerprint_and_nothing_for_the_rest() {
        let root = temp_cache_root("stamp", &[("known", 4)]);
        let uppercase = "AB".repeat(32);

        for value in [uppercase.as_str(), "not-a-fingerprint", "../escape"] {
            if let Some(fingerprint) = parse_fingerprint(value) {
                mark_used(&root, &fingerprint);
            }
        }

        assert!(stamp_path(&root, &"ab".repeat(32)).exists());
        assert!(!root
            .join(format!("{USED_PREFIX}not-a-fingerprint"))
            .exists());
        assert!(!root.join(USED_PREFIX).exists());

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn prune_drops_the_least_recently_used_package() {
        let root = temp_cache_root("prune", &[("old", 400), ("middle", 400), ("recent", 400)]);
        stamp_in_order(&root, &["old", "middle", "recent"]);

        // 上限只够两份：最久没用到的 "old" 先走。
        prune_cache(&root, 800).unwrap();
        assert!(!root.join("old").exists());
        assert!(root.join("middle").is_dir());
        assert!(root.join("recent").is_dir());
        assert!(!stamp_path(&root, "old").exists());

        // 再降到只够一份：下一个最久没用到的 "middle" 走，最新的 "recent" 留下。
        prune_cache(&root, 400).unwrap();
        assert!(!root.join("middle").exists());
        assert!(root.join("recent").is_dir());

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn pruning_measures_the_packages_itself_and_clears_stamps_without_a_package() {
        let root = temp_cache_root("sizes", &[("known", 5), ("legacy", 7)]);

        // 没有任何印记时按体积照样算得出来，也照样不删东西。
        prune_cache(&root, u64::MAX).unwrap();
        assert!(root.join("known").is_dir());
        assert!(root.join("legacy").is_dir());

        // 目录已经不在了，印记留着只会攒垃圾。
        mark_used(&root, "vanished");
        prune_cache(&root, u64::MAX).unwrap();
        assert!(!stamp_path(&root, "vanished").exists());
        assert!(root.join("known").is_dir() && root.join("legacy").is_dir());

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn pruning_a_cache_that_does_not_exist_yet_is_not_a_failure() {
        let root = std::env::temp_dir().join(format!("opencard-cache-absent-{}", now_millis()));
        let _ = std::fs::remove_dir_all(&root);

        // 全新安装、或者刚被手工删掉缓存目录时，启动维护不该因此报错。
        assert!(prune_cache(&root, u64::MAX).is_ok());
        assert!(recover_unpacking(&root).is_ok());
    }

    /// 解开这一条路以前只能靠人手点一次界面来验证。现在 `unpack_blocking` 只吃请求，
    /// 所以"目录名就是指纹、目录里只有包自己的文件、用到过会留下印记"可以在测试里说清。
    #[test]
    fn unpacking_lands_on_the_fingerprint_and_leaves_a_usage_stamp_beside_it() {
        let entries = [(MANIFEST_PATH, "{\"name\":\"t\"}"), ("fonts/a.ttf", "aaaa")];
        let fingerprint = expected_fingerprint(&entries);
        let archive = temp_package_path("unpack");
        write_package(&archive, &entries, Some(&format!("{fingerprint}\n")));

        let root = std::env::temp_dir().join(format!("opencard-cache-unpack-{}", now_millis()));
        let _ = std::fs::remove_dir_all(&root);
        let request = || UnpackResourcePackageRequest {
            source_path: archive.to_string_lossy().to_string(),
            fingerprint: fingerprint.clone(),
            snapshots_root: root.to_string_lossy().to_string(),
        };

        let unpacked = unpack_blocking(&request()).unwrap();
        let package_root = root.join(&fingerprint);
        assert_eq!(
            unpacked.root_path,
            package_root.to_string_lossy().to_string()
        );
        assert!(package_root.join(MANIFEST_PATH).is_file());
        // 包目录里只有包自己的文件：印记在集合目录里，否则"包内文件清单"就不准确了。
        assert!(!package_root.join(USED_PREFIX).exists());
        let stamp = stamp_path(&root, &fingerprint);
        assert!(stamp.is_file());

        // 再解一次是幂等的：位置不变，印记照旧。
        let again = unpack_blocking(&request()).unwrap();
        assert_eq!(again.root_path, unpacked.root_path);
        assert!(stamp.is_file());

        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_file(&archive);
    }
}
