//! `.ocpack` 归档的读取与校验：条目表的安全检查、清单、指纹。
//!
//! 只依赖标准库和几个小 crate，不碰 Tauri 和应用里的其他模块：官方集市仓库
//! （OpenC4rd/packages 的 `validator/src/package_archive.rs`）放着这个文件的原样副本，
//! 投稿校验和应用安装因此是同一套规则。改了这里要把副本一起换掉。

use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::fs::File;
use std::io::Read;
use std::path::Path;
use unicode_normalization::UnicodeNormalization;
use zip::ZipArchive;

pub(crate) const MAX_ARCHIVE_BYTES: u64 = 64 * 1024 * 1024;
const MAX_UNPACKED_BYTES: u64 = 256 * 1024 * 1024;
pub(crate) const MAX_FILE_BYTES: u64 = 64 * 1024 * 1024;
const MAX_ENTRIES: usize = 10_000;
pub(crate) const MAX_PATH_BYTES: usize = 512;
const MAX_PATH_DEPTH: usize = 32;
const MAX_COMPRESSION_RATIO: u64 = 200;
pub(crate) const MANIFEST_PATH: &str = ".opencard/manifest.json";
/// 指纹纸条：一行裸的 64 位十六进制（包内所有文件内容算出来的 sha256）。
/// 它自己必须被排除在内容哈希之外，否则纸条的内容会改变它自己声称的那个值。
pub(crate) const FINGERPRINT_PATH: &str = ".opencard/fingerprint.txt";
const MAX_MANIFEST_BYTES: u64 = 1024 * 1024;
const MAX_FINGERPRINT_BYTES: u64 = 4096;

/// 内容哈希的域分隔标签。标签尾的版本位随哈希输入集合的改变而递增：
/// 指纹纸条从"不存在"变为"存在但被排除"，因此这里是 v3。
pub(crate) const CONTENT_HASH_TAG: &[u8] = b"opencard-resource-package-content\0v3\n";

#[derive(Debug, Clone)]
pub(crate) struct ArchiveEntry {
    pub(crate) index: usize,
    pub(crate) path: String,
    pub(crate) size: u64,
}

pub(crate) struct ArchiveProjection {
    pub(crate) archive: ZipArchive<File>,
    pub(crate) entries: Vec<ArchiveEntry>,
    manifest_index: usize,
    fingerprint_index: Option<usize>,
}

fn portable_segment(segment: &str) -> bool {
    if segment.is_empty()
        || segment == "."
        || segment == ".."
        || segment.ends_with(['.', ' '])
        || segment.chars().any(|character| {
            character.is_control()
                || matches!(character, '<' | '>' | ':' | '"' | '\\' | '|' | '?' | '*')
        })
    {
        return false;
    }
    let stem = segment
        .split('.')
        .next()
        .unwrap_or(segment)
        .to_ascii_uppercase();
    !matches!(
        stem.as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    )
}

pub(crate) fn normalize_archive_path(raw: &[u8]) -> Result<String, String> {
    let path = std::str::from_utf8(raw).map_err(|_| "Package paths must use UTF-8".to_string())?;
    if path.is_empty()
        || path.starts_with('/')
        || path.contains('\\')
        || path.len() > MAX_PATH_BYTES
    {
        return Err(format!("Unsafe package archive path: {path}"));
    }
    let normalized = path.nfc().collect::<String>();
    if normalized != path {
        return Err(format!("Package path is not Unicode NFC: {path}"));
    }
    let segments = path.split('/').collect::<Vec<_>>();
    if segments.len() > MAX_PATH_DEPTH || segments.iter().any(|segment| !portable_segment(segment))
    {
        return Err(format!("Unsafe package archive path: {path}"));
    }
    Ok(path.to_string())
}

/// 打开归档并把条目表读出来，但不解压任何内容。安全检查在这里一次做完，
/// 后面的读取与解开都基于这张已经验证过的表。
pub(crate) fn open_archive(source_path: &Path) -> Result<ArchiveProjection, String> {
    let metadata = std::fs::symlink_metadata(source_path)
        .map_err(|error| format!("Cannot access package: {error}"))?;
    if metadata.file_type().is_symlink() || !metadata.is_file() {
        return Err("Package source must be a regular file".to_string());
    }
    if metadata.len() > MAX_ARCHIVE_BYTES {
        return Err("Package archive is too large".to_string());
    }
    let file = File::open(source_path).map_err(|error| format!("Cannot read package: {error}"))?;
    let mut archive =
        ZipArchive::new(file).map_err(|_| "Package archive is corrupt".to_string())?;
    if archive.len() == 0 || archive.len() > MAX_ENTRIES {
        return Err("Package archive has an invalid entry count".to_string());
    }

    let mut identities = HashSet::new();
    let mut entries = Vec::with_capacity(archive.len());
    let mut manifest_index = None;
    let mut fingerprint_index = None;
    let mut unpacked_bytes = 0_u64;
    for index in 0..archive.len() {
        let file = archive
            .by_index(index)
            .map_err(|error| format!("Cannot inspect ZIP entry: {error}"))?;
        if file.is_dir() {
            return Err("Package archives must not contain explicit directory entries".to_string());
        }
        if file
            .unix_mode()
            .is_some_and(|mode| mode & 0o170000 == 0o120000)
        {
            return Err("Package archives must not contain symbolic links".to_string());
        }
        let path = normalize_archive_path(file.name_raw())?;
        let identity = path.to_lowercase();
        if !identities.insert(identity.clone()) {
            return Err(format!("Duplicate package archive path: {path}"));
        }
        let size = file.size();
        if size > MAX_FILE_BYTES {
            return Err(format!("Package file is too large: {path}"));
        }
        if size > 1024 * 1024
            && (file.compressed_size() == 0
                || size / file.compressed_size().max(1) > MAX_COMPRESSION_RATIO)
        {
            return Err(format!("Package compression ratio is unsafe: {path}"));
        }
        unpacked_bytes = unpacked_bytes
            .checked_add(size)
            .ok_or_else(|| "Package unpacked size overflowed".to_string())?;
        if unpacked_bytes > MAX_UNPACKED_BYTES {
            return Err("Unpacked package is too large".to_string());
        }
        if identity == MANIFEST_PATH {
            if size > MAX_MANIFEST_BYTES {
                return Err("Package manifest is too large".to_string());
            }
            manifest_index = Some(index);
        } else if identity == FINGERPRINT_PATH {
            if size > MAX_FINGERPRINT_BYTES {
                return Err("Package fingerprint is too large".to_string());
            }
            fingerprint_index = Some(index);
        }
        entries.push(ArchiveEntry { index, path, size });
    }
    let manifest_index = manifest_index.ok_or_else(|| "Package manifest is missing".to_string())?;
    entries.sort_by(|left, right| left.path.cmp(&right.path));
    Ok(ArchiveProjection {
        archive,
        entries,
        manifest_index,
        fingerprint_index,
    })
}

pub(crate) fn read_zip_entry(
    archive: &mut ZipArchive<File>,
    index: usize,
    limit: u64,
) -> Result<Vec<u8>, String> {
    let mut file = archive
        .by_index(index)
        .map_err(|error| format!("Cannot read ZIP entry: {error}"))?;
    if file.size() > limit {
        return Err("Package entry exceeds its read limit".to_string());
    }
    let size = file.size();
    let mut bytes = Vec::with_capacity(size as usize);
    // 声明的大小可能是假的：最多多读一个字节，够看出对不上，又不会被撑爆内存。
    file.by_ref()
        .take(size + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| format!("Cannot read ZIP entry: {error}"))?;
    if bytes.len() as u64 != size {
        return Err("Package entry size changed while reading".to_string());
    }
    Ok(bytes)
}

pub(crate) fn manifest_text(projection: &mut ArchiveProjection) -> Result<String, String> {
    let bytes = read_zip_entry(
        &mut projection.archive,
        projection.manifest_index,
        MAX_MANIFEST_BYTES,
    )?;
    String::from_utf8(bytes).map_err(|_| "Package manifest must be UTF-8".to_string())
}

pub(crate) fn declared_fingerprint(projection: &mut ArchiveProjection) -> Result<String, String> {
    let index = projection
        .fingerprint_index
        .ok_or_else(|| "Package fingerprint is missing".to_string())?;
    let bytes = read_zip_entry(&mut projection.archive, index, MAX_FINGERPRINT_BYTES)?;
    let text =
        String::from_utf8(bytes).map_err(|_| "Package fingerprint must be UTF-8".to_string())?;
    parse_fingerprint(&text).ok_or_else(|| "Package fingerprint is invalid".to_string())
}

/// 纸条的内容就是那一行 64 位十六进制。
pub(crate) fn parse_fingerprint(text: &str) -> Option<String> {
    let value = text.trim();
    (value.len() == 64 && value.bytes().all(|byte| byte.is_ascii_hexdigit()))
        .then(|| value.to_ascii_lowercase())
}

/// 内容哈希里一条条目的开头：`路径长度 u64 BE | 路径 | 内容长度 u64 BE`，后面接内容本身。
/// 打包与校验共用这一份 —— 规则要是两边各写一遍，迟早会算出两个不同的值。
pub(crate) fn hash_entry_preamble(digest: &mut Sha256, path: &str, size: u64) {
    let path = path.as_bytes();
    digest.update((path.len() as u64).to_be_bytes());
    digest.update(path);
    digest.update(size.to_be_bytes());
}

/// 这条条目参不参与内容哈希。指纹纸条按路径排除在外 —— 它记录的就是这个值。
pub(crate) fn is_hashed_entry(path: &str) -> bool {
    !path.eq_ignore_ascii_case(FINGERPRINT_PATH)
}

/// 包内所有文件内容的哈希。规则与打包侧完全一致：按包内路径排序，逐条喂入
/// [`hash_entry_preamble`] 与内容本身，并在最前面加上域分隔标签。
pub(crate) fn hash_projection(projection: &mut ArchiveProjection) -> Result<String, String> {
    let mut digest = Sha256::new();
    digest.update(CONTENT_HASH_TAG);
    let entries = projection.entries.clone();
    let mut buffer = [0_u8; 64 * 1024];
    for entry in entries {
        if !is_hashed_entry(&entry.path) {
            continue;
        }
        hash_entry_preamble(&mut digest, &entry.path, entry.size);
        let mut file = projection
            .archive
            .by_index(entry.index)
            .map_err(|error| format!("Cannot hash ZIP entry: {error}"))?;
        let mut read_bytes = 0_u64;
        loop {
            let count = file
                .read(&mut buffer)
                .map_err(|error| format!("Cannot hash ZIP entry: {error}"))?;
            if count == 0 {
                break;
            }
            read_bytes += count as u64;
            if read_bytes > entry.size {
                return Err(format!(
                    "Package entry exceeded its declared size: {}",
                    entry.path
                ));
            }
            digest.update(&buffer[..count]);
        }
        if read_bytes != entry.size {
            return Err(format!("Package entry size mismatch: {}", entry.path));
        }
    }
    Ok(format!("{:x}", digest.finalize()))
}

/// 清单自述的封面路径。只在**已经校验过的条目表**里按名字查，所以这里不需要再做路径校验：
/// 查不到就是没有封面（清单里那个路径指向不存在的文件，和缺失同义）。
pub(crate) fn manifest_cover(manifest_json: &str) -> Option<String> {
    let value: serde_json::Value = serde_json::from_str(manifest_json).ok()?;
    let cover = value.get("cover")?.as_str()?.trim();
    (!cover.is_empty()).then(|| cover.to_lowercase())
}
