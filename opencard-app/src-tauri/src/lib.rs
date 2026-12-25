use notify::{Event, EventKind, RecursiveMode, Watcher};
use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::{Emitter, State};

#[cfg(target_os = "windows")]
use std::os::windows::ffi::OsStrExt;
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
#[cfg(target_os = "windows")]
use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};

mod app_storage;
mod external_open;
mod file_type_icons;
mod git_service;
mod mcp;
mod network_resource;
mod package_archive;
mod project_directory;
mod resource_package;
mod resource_package_builder;
pub mod table_host;
mod table_host_commands;

/// 文件变化合并窗口：这段时间内的变化合成一次通知，避免一次提交/装包产生成百上千次前端回调。
const FILE_CHANGE_BATCH_MS: u64 = 120;
/// 一批最多带多少条路径，超过就先发出去。
const FILE_CHANGE_BATCH_MAX: usize = 256;
static WATCHER_ID: AtomicU64 = AtomicU64::new(1);

/*
 * 递归监听项目根会把版本库内部也报上来，而界面不关心：版本控制自己读仓库。
 * 放它们过去只会让前端白跑扫描。
 *
 * `.opencard/packages/` 不再被过滤：项目里的包就是那几个 `.ocpack` 文件，
 * 用户拖进去一个、或者 `git pull` 拉回来一个，界面都必须看见。
 */
fn is_ignored_change(path: &str) -> bool {
    let normalized = path.replace('\\', "/").to_lowercase();
    normalized.ends_with("/.git") || normalized.contains("/.git/") || normalized.contains("/._")
}

// 存储 watcher 的全局状态
struct WatcherState {
    watchers: Mutex<HashMap<String, notify::RecommendedWatcher>>,
}

/// 字面对用户展示与引用的家族名：优先本地化名称（如“宋体-简”），没有再取第一个名称。
/// 设置里的字体下拉与项目字体的系统导入共用它，两处看到的是同一个名字。
fn display_family(face: &fontdb::FaceInfo) -> Option<&str> {
    let usable = |name: &&str| !name.is_empty() && !name.starts_with('@');
    face.families
        .iter()
        .filter(|(_, language)| *language != fontdb::Language::English_UnitedStates)
        .map(|(name, _)| name.trim())
        .find(usable)
        .or_else(|| {
            face.families
                .iter()
                .map(|(name, _)| name.trim())
                .find(usable)
        })
}

#[tauri::command]
async fn list_system_font_families() -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let mut database = fontdb::Database::new();
        database.load_system_fonts();
        database
            .faces()
            .filter_map(|face| display_family(face).map(str::to_owned))
            .collect::<BTreeSet<_>>()
            .into_iter()
            .collect()
    })
    .await
    .map_err(|error| format!("Failed to enumerate system fonts: {error}"))
}

/// 系统已安装字体的一个字面：前端用它把系统字体归类到项目字体槽位并复制进项目。
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct SystemFontFace {
    family: String,
    face_name: String,
    path: String,
    index: u32,
    weight: u16,
    italic: bool,
}

#[tauri::command]
async fn list_system_fonts() -> Result<Vec<SystemFontFace>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let mut database = fontdb::Database::new();
        database.load_system_fonts();
        database
            .faces()
            .filter_map(|face| {
                let path = match &face.source {
                    fontdb::Source::File(path) => path.to_string_lossy().into_owned(),
                    _ => return None,
                };
                let family = display_family(face)?;
                Some(SystemFontFace {
                    family: family.to_owned(),
                    face_name: face.post_script_name.clone(),
                    path,
                    index: face.index,
                    weight: face.weight.0,
                    italic: !matches!(face.style, fontdb::Style::Normal),
                })
            })
            .collect()
    })
    .await
    .map_err(|error| format!("Failed to enumerate system fonts: {error}"))
}

#[tauri::command]
fn watch_directory(
    path: String,
    app_handle: tauri::AppHandle,
    state: State<WatcherState>,
) -> Result<String, String> {
    let id = WATCHER_ID.fetch_add(1, Ordering::Relaxed).to_string();
    let event_id = id.clone();
    let root = path.clone();

    // 创建新的 watcher
    let (tx, rx) = std::sync::mpsc::channel::<Result<Event, notify::Error>>();

    let mut watcher =
        notify::recommended_watcher(tx).map_err(|e| format!("创建监听器失败: {}", e))?;

    watcher
        .watch(std::path::Path::new(&path), RecursiveMode::Recursive)
        .map_err(|e| format!("监听目录失败: {}", e))?;

    // 在新线程中处理文件变化事件：过滤掉界面不关心的路径，并把爆发合并成一批。
    // 递归监听项目根意味着一次提交、一次装包都会产生成百上千个事件；逐个转发会让前端
    // 为每个事件跑一遍扫描，主线程被占住数秒（实测打开项目卡 5 秒）。
    let app_handle_clone = app_handle.clone();
    std::thread::spawn(move || {
        let mut pending = std::collections::BTreeMap::<String, serde_json::Value>::new();
        let mut last_emit = std::time::Instant::now();
        let emit = |pending: &mut std::collections::BTreeMap<String, serde_json::Value>| {
            if pending.is_empty() {
                return;
            }
            let changes: Vec<_> = std::mem::take(pending).into_values().collect();
            let payload = serde_json::json!({ "id": event_id, "root": root, "changes": changes });
            if let Err(e) = app_handle_clone.emit("file-changed", payload) {
                eprintln!("发送事件失败: {}", e);
            }
        };
        loop {
            match rx.recv_timeout(std::time::Duration::from_millis(FILE_CHANGE_BATCH_MS)) {
                Ok(Ok(event)) => {
                    let kind = match event.kind {
                        EventKind::Create(_)
                        | EventKind::Remove(_)
                        | EventKind::Modify(notify::event::ModifyKind::Name(_)) => "structure",
                        EventKind::Modify(notify::event::ModifyKind::Data(_)) => "content",
                        EventKind::Modify(_) | EventKind::Any | EventKind::Other => "unknown",
                        _ => continue,
                    };
                    let renamed = matches!(
                        event.kind,
                        EventKind::Modify(notify::event::ModifyKind::Name(_))
                    ) && event.paths.len() == 2;
                    for (index, path) in event.paths.iter().enumerate() {
                        if renamed && index == 0 {
                            continue;
                        }
                        let path = path.to_string_lossy().to_string();
                        if is_ignored_change(&path) {
                            continue;
                        }
                        let strongest = if pending
                            .get(&path)
                            .is_some_and(|change| change["kind"] != "content")
                        {
                            "structure"
                        } else {
                            kind
                        };
                        let mut change = serde_json::json!({ "path": path, "kind": strongest });
                        if renamed {
                            change["oldPath"] = event.paths[0].to_string_lossy().to_string().into();
                        }
                        pending.insert(path, change);
                    }
                }
                Ok(Err(e)) => eprintln!("监听错误: {}", e),
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
                    emit(&mut pending);
                    last_emit = std::time::Instant::now();
                }
                Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
                    emit(&mut pending);
                    break;
                }
            }
            if pending.len() >= FILE_CHANGE_BATCH_MAX
                || (!pending.is_empty()
                    && last_emit.elapsed()
                        >= std::time::Duration::from_millis(FILE_CHANGE_BATCH_MS))
            {
                emit(&mut pending);
                last_emit = std::time::Instant::now();
            }
        }
    });

    // 保存 watcher（防止被 drop）
    state.watchers.lock().unwrap().insert(id.clone(), watcher);
    Ok(id)
}

#[tauri::command]
fn stop_watching(id: String, state: State<WatcherState>) -> Result<String, String> {
    state.watchers.lock().unwrap().remove(&id);
    Ok("停止监听".to_string())
}

#[tauri::command]
fn trash_path(path: String) -> Result<(), String> {
    let target = Path::new(&path);
    std::fs::symlink_metadata(target)
        .map_err(|error| format!("Cannot trash '{}': {}", path, error))?;
    trash::delete(target).map_err(|error| format!("Failed to move '{}' to trash: {}", path, error))
}

#[cfg(target_os = "windows")]
fn create_windows_reveal_command(target: &Path) -> Command {
    let mut command = Command::new("explorer.exe");
    let windows_path = target.to_string_lossy().replace('/', "\\");
    // explorer.exe parses its own command line: when the whole `/select,<path>` argument
    // arrives wrapped in quotes, it drops the switch and opens the default folder instead.
    // Only the path may be quoted, so the argument is appended verbatim.
    command.raw_arg(format!("/select,\"{}\"", windows_path));
    command
}

#[tauri::command]
fn reveal_path(path: String) -> Result<(), String> {
    let target = Path::new(&path);
    let _metadata = std::fs::symlink_metadata(target)
        .map_err(|error| format!("Cannot reveal '{}': {}", path, error))?;

    #[cfg(target_os = "windows")]
    let mut command = create_windows_reveal_command(target);

    #[cfg(target_os = "macos")]
    let mut command = {
        let mut command = Command::new("open");
        command.arg("-R").arg(target);
        command
    };

    #[cfg(target_os = "linux")]
    let mut command = {
        let directory = if _metadata.is_dir() {
            target
        } else {
            target
                .parent()
                .ok_or_else(|| format!("Cannot resolve parent directory for '{}'", path))?
        };
        let mut command = Command::new("xdg-open");
        command.arg(directory);
        command
    };

    command
        .spawn()
        .map(|_| ())
        .map_err(|error| format!("Failed to reveal '{}': {}", path, error))
}

#[cfg(target_os = "windows")]
fn open_with_default_app(target: &Path) -> Result<(), String> {
    let operation = std::ffi::OsStr::new("open")
        .encode_wide()
        .chain(std::iter::once(0))
        .collect::<Vec<_>>();
    let target_path = target
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect::<Vec<_>>();
    let result = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            operation.as_ptr(),
            target_path.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            SW_SHOWNORMAL,
        )
    };
    if result as isize <= 32 {
        return Err(format!(
            "ShellExecuteW failed with code {}",
            result as isize
        ));
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn open_with_default_app(target: &Path) -> Result<(), String> {
    Command::new("open")
        .arg(target)
        .spawn()
        .map(|_| ())
        .map_err(|error| error.to_string())
}

#[cfg(target_os = "linux")]
fn open_with_default_app(target: &Path) -> Result<(), String> {
    Command::new("xdg-open")
        .arg(target)
        .spawn()
        .map(|_| ())
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn open_path(path: String) -> Result<(), String> {
    let target = Path::new(&path);
    std::fs::symlink_metadata(target)
        .map_err(|error| format!("Cannot open '{}': {}", path, error))?;

    open_with_default_app(target).map_err(|error| format!("Failed to open '{}': {}", path, error))
}

/// 用默认浏览器打开一个 GitHub 页面；别的地址不接受，免得成为启动任意程序的入口。
#[tauri::command]
fn open_github_page(url: String) -> Result<(), String> {
    if !url.starts_with("https://github.com/") || url.chars().any(|c| c.is_control() || c == ' ') {
        return Err(format!("Not a GitHub page: {url}"));
    }
    open_with_default_app(Path::new(&url))
        .map_err(|error| format!("Failed to open '{url}': {error}"))
}

#[cfg(all(test, target_os = "windows"))]
mod tests {
    use super::*;

    #[test]
    fn explorer_select_switch_stays_outside_the_quoted_path() {
        let target = Path::new("D:/My Cards/main.ocdocument");
        let command = create_windows_reveal_command(target);

        // explorer.exe keeps `/select,` working only while the quotes wrap the path alone.
        let arguments: Vec<_> = command.get_args().collect();
        assert_eq!(arguments, [r#"/select,"D:\My Cards\main.ocdocument""#]);

        // Guard the exact process command line: a fully quoted argument loses the switch and
        // makes explorer open its default folder instead of the requested file.
        let command_line = format!("{:?}", command);
        assert!(
            command_line.ends_with(r#"/select,"D:\My Cards\main.ocdocument""#),
            "unexpected command line: {command_line}"
        );
    }

    #[test]
    fn explorer_selects_a_directory_from_its_parent() {
        let target = Path::new("D:/My Cards/assets");
        let command = create_windows_reveal_command(target);

        let arguments: Vec<_> = command.get_args().collect();
        assert_eq!(arguments, [r#"/select,"D:\My Cards\assets""#]);
    }
}

/// 专用文件类型图标的路径：安装后取资源目录，开发构建回退到源码树，
/// 因为 dev 不会把 resources 复制到目标目录。
fn file_type_icon_path(app: &tauri::AppHandle, file_name: &str) -> Option<PathBuf> {
    use tauri::Manager;

    let installed = app
        .path()
        .resource_dir()
        .ok()
        .map(|directory| directory.join("icons").join(file_name))
        .filter(|path| path.is_file());
    installed.or_else(|| source_icon_path(file_name))
}

#[cfg(debug_assertions)]
fn source_icon_path(file_name: &str) -> Option<PathBuf> {
    Some(
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("icons")
            .join(file_name),
    )
}

#[cfg(not(debug_assertions))]
fn source_icon_path(_file_name: &str) -> Option<PathBuf> {
    None
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .manage(project_directory::DirectoryScans::default())
        .manage(external_open::ExternalOpenState::from_current_process())
        .manage(mcp::McpServer::default())
        .manage(table_host::TableHost::default());

    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
        external_open::enqueue_arguments(app, args, cwd);
    }));

    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build());

    builder
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .manage(WatcherState {
            watchers: Mutex::new(HashMap::new()),
        })
        .setup(|app| {
            // 文件类型图标是尽力而为的一步：注册失败只影响资源管理器里的图标，不应拦住启动。
            for (file_name, register, label) in [
                (
                    "ocblock.ico",
                    file_type_icons::register_custom_block_icon
                        as fn(&Path) -> Result<bool, String>,
                    "custom block",
                ),
                (
                    "ocpack.ico",
                    file_type_icons::register_resource_package_icon
                        as fn(&Path) -> Result<bool, String>,
                    "resource package",
                ),
            ] {
                match file_type_icon_path(app.handle(), file_name) {
                    Some(path) => match register(&path) {
                        Ok(true) => {
                            println!("Registered the {label} file icon: {}", path.display())
                        }
                        Ok(false) => {}
                        Err(error) => {
                            eprintln!("Could not register the {label} file icon: {error}")
                        }
                    },
                    None => eprintln!("The {label} icon asset is missing"),
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_system_font_families,
            list_system_fonts,
            watch_directory,
            project_directory::read_project_directory,
            project_directory::cancel_project_directory,
            stop_watching,
            trash_path,
            reveal_path,
            open_path,
            open_github_page,
            network_resource::download_network_resource,
            network_resource::download_market_package,
            git_service::git_inspect,
            git_service::git_initialize,
            git_service::git_status,
            git_service::git_stage,
            git_service::git_stage_all,
            git_service::git_unstage,
            git_service::git_unstage_all,
            git_service::git_discard,
            git_service::git_commit,
            git_service::git_amend,
            git_service::git_history,
            git_service::git_commit_summary,
            git_service::git_diff,
            git_service::git_branches,
            git_service::git_create_branch,
            git_service::git_delete_branch,
            git_service::git_rename_branch,
            git_service::git_tags,
            git_service::git_create_tag,
            git_service::git_delete_tag,
            git_service::git_stashes,
            git_service::git_create_stash,
            git_service::git_apply_stash,
            git_service::git_drop_stash,
            git_service::git_reset,
            git_service::git_restore_path,
            git_service::git_cherry_pick,
            git_service::git_revert,
            git_service::git_cleanup_state,
            git_service::git_remotes,
            git_service::git_add_remote,
            git_service::git_delete_remote,
            git_service::git_rename_remote,
            git_service::git_fetch,
            git_service::git_push,
            git_service::git_pull,
            git_service::git_clone,
            git_service::git_read_config,
            git_service::git_write_config,
            git_service::git_file_history,
            git_service::git_read_file_at_revision,
            git_service::git_materialize_revision,
            git_service::git_release_revision_snapshot,
            git_service::git_conflicts,
            git_service::git_merge,
            git_service::git_rebase_start,
            git_service::git_rebase_continue,
            git_service::git_abort_operation,
            external_open::take_external_open_requests,
            resource_package::read_resource_package,
            resource_package::read_resource_package_cover,
            resource_package::unpack_resource_package,
            resource_package::mark_resource_packages_used,
            resource_package::recover_resource_package_cache,
            app_storage::measure_directories_bytes,
            resource_package_builder::build_resource_package,
            mcp::start_mcp_server,
            mcp::stop_mcp_server,
            mcp::reply_mcp_request,
            table_host_commands::start_table_host,
            table_host_commands::update_table_host,
            table_host_commands::share_table_host,
            table_host_commands::stop_table_host,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|_app, _event| {
            if let tauri::RunEvent::Exit = _event {
                use tauri::Manager;
                // 等牌桌的记录写完、通知到在线的人；主机自己限了时，再兜一层免得卡住退出
                let host = _app.state::<table_host::TableHost>();
                tauri::async_runtime::block_on(async {
                    let limit = std::time::Duration::from_secs(5);
                    let _ = tokio::time::timeout(limit, host.stop()).await;
                });
            }
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = _event {
                let paths = urls
                    .into_iter()
                    .filter_map(|url| url.to_file_path().ok())
                    .map(|path| path.to_string_lossy().replace('\\', "/"))
                    .collect();
                external_open::enqueue_paths(_app, paths);
            }
        });
}
