//! 图片：读进内存，用内容的 SHA-256 称呼。留在内存里是因为哈希对应的内容不能变，而原文件随时会被重新导出覆盖。

use std::collections::HashMap;
use std::path::Path;

use axum::body::Bytes;
use sha2::{Digest, Sha256};

#[derive(Clone)]
pub struct Asset {
    pub mime: &'static str,
    pub extension: &'static str,
    pub bytes: Bytes,
}

/// 键是哈希。
pub type Assets = HashMap<String, Asset>;

/// 再大就不像是一张牌面了。
const SIZE_LIMIT: u64 = 64 << 20;

/// 只收认得出的图片：牌桌文件可能来自别人，不能借它把随便哪个本机文件发到局域网。
pub fn read_image(path: &str) -> Option<(String, Asset)> {
    let path = Path::new(path);
    if !path.is_absolute() {
        return None;
    }
    // 管道之类的读起来不会结束
    let info = std::fs::metadata(path).ok()?;
    if !info.is_file() || info.len() > SIZE_LIMIT {
        return None;
    }
    let bytes = std::fs::read(path).ok()?;
    let (mime, extension) = match image::guess_format(&bytes) {
        Ok(format) => (
            format.to_mime_type(),
            format.extensions_str().first().copied()?,
        ),
        Err(_)
            if path.extension()?.eq_ignore_ascii_case("svg")
                && bytes.windows(4).any(|part| part == b"<svg") =>
        {
            ("image/svg+xml", "svg")
        }
        Err(_) => return None,
    };
    let hash = format!("{:x}", Sha256::digest(&bytes));
    let asset = Asset {
        mime,
        extension,
        bytes: bytes.into(),
    };
    Some((hash, asset))
}
