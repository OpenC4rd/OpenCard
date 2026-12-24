//! 牌桌主机的 Tauri 命令，只转手。

use serde_json::Value;
use tauri::State;

use crate::table_host::{Shared, Started, TableHost};

#[tauri::command]
pub async fn start_table_host(
    host: State<'_, TableHost>,
    name: String,
    state: Value,
    record_folder: String,
) -> Result<Started, String> {
    host.start(name, state, record_folder).await
}

#[tauri::command]
pub async fn update_table_host(
    host: State<'_, TableHost>,
    state: Value,
    restart: bool,
) -> Result<(), String> {
    host.update(state, restart).await
}

#[tauri::command]
pub async fn share_table_host(host: State<'_, TableHost>, lan: bool) -> Result<Shared, String> {
    host.share(lan).await
}

#[tauri::command]
pub async fn stop_table_host(host: State<'_, TableHost>) -> Result<(), String> {
    host.stop().await;
    Ok(())
}
