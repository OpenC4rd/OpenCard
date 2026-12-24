//! MCP 的 HTTP 入口：只监听本机，把请求交给界面，再把界面的回答写回去。协议和工具都在界面那边。

use std::collections::HashMap;
use std::net::Ipv4Addr;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::extract::{DefaultBodyLimit, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::post;
use axum::Router;
use serde::Serialize;
use tauri::Emitter;
use tokio::net::TcpListener;
use tokio::sync::oneshot;
use tokio::task::JoinHandle;

const REQUEST_EVENT: &str = "mcp-request";
const BODY_LIMIT: usize = 32 << 20;
const STOP_LIMIT: Duration = Duration::from_secs(1);

type Pending = Arc<Mutex<HashMap<u64, oneshot::Sender<(u16, String)>>>>;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Request {
    id: u64,
    body: String,
    protocol_version: Option<String>,
    method: Option<String>,
    name: Option<String>,
}

#[derive(Clone)]
struct Bridge {
    pending: Pending,
    next_id: Arc<AtomicU64>,
    send: Arc<dyn Fn(Request) + Send + Sync>,
}

/// 客户端断开时请求会被直接丢掉，等待记录要跟着清掉。
struct Waiting {
    pending: Pending,
    id: u64,
}

impl Drop for Waiting {
    fn drop(&mut self) {
        self.pending.lock().unwrap().remove(&self.id);
    }
}

struct Running {
    stop: oneshot::Sender<()>,
    task: JoinHandle<()>,
}

#[derive(Default)]
pub struct McpServer {
    running: tokio::sync::Mutex<Option<Running>>,
    pending: Pending,
}

fn text_header(headers: &HeaderMap, name: &str) -> Option<String> {
    headers.get(name)?.to_str().ok().map(str::to_owned)
}

fn is_local_host(authority: &str) -> bool {
    let host = authority
        .rsplit_once(':')
        .map_or(authority, |(host, _)| host);
    matches!(host, "127.0.0.1" | "localhost")
}

/// 网页不能借用户的浏览器操作项目：带外站 `Origin` 的、用别的域名解析到本机的，都不接。
fn is_local_request(headers: &HeaderMap) -> bool {
    let host = text_header(headers, header::HOST.as_str());
    let origin = text_header(headers, header::ORIGIN.as_str());
    host.is_some_and(|host| is_local_host(&host))
        && origin.is_none_or(|origin| {
            origin
                .split_once("://")
                .is_some_and(|(_, authority)| is_local_host(authority))
        })
}

async fn handle(State(bridge): State<Bridge>, headers: HeaderMap, body: String) -> Response {
    if !is_local_request(&headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let id = bridge.next_id.fetch_add(1, Ordering::Relaxed);
    let (reply, answer) = oneshot::channel();
    bridge.pending.lock().unwrap().insert(id, reply);
    let _waiting = Waiting {
        pending: bridge.pending.clone(),
        id,
    };
    (bridge.send)(Request {
        id,
        body,
        protocol_version: text_header(&headers, "mcp-protocol-version"),
        method: text_header(&headers, "mcp-method"),
        name: text_header(&headers, "mcp-name"),
    });
    // 不设时限：导出可以跑很久，停止服务时等待中的请求会一起结束
    let Ok((status, body)) = answer.await else {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    };
    let status = StatusCode::from_u16(status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
    if body.is_empty() {
        return status.into_response();
    }
    (status, [(header::CONTENT_TYPE, "application/json")], body).into_response()
}

impl McpServer {
    async fn start(
        &self,
        port: u16,
        send: Arc<dyn Fn(Request) + Send + Sync>,
    ) -> Result<u16, String> {
        let mut running = self.running.lock().await;
        self.end(running.take()).await;
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, port))
            .await
            .map_err(|error| error.to_string())?;
        let port = listener
            .local_addr()
            .map_err(|error| error.to_string())?
            .port();
        let router = Router::new()
            .route("/mcp", post(handle))
            .layer(DefaultBodyLimit::max(BODY_LIMIT))
            .with_state(Bridge {
                pending: self.pending.clone(),
                next_id: Arc::default(),
                send,
            });
        let (stop, stopped) = oneshot::channel::<()>();
        let task = tokio::spawn(async move {
            let ending = async {
                let _ = stopped.await;
            };
            if let Err(error) = axum::serve(listener, router)
                .with_graceful_shutdown(ending)
                .await
            {
                eprintln!("[mcp] {error}");
            }
        });
        *running = Some(Running { stop, task });
        Ok(port)
    }

    async fn stop(&self) {
        let mut running = self.running.lock().await;
        self.end(running.take()).await;
    }

    async fn end(&self, running: Option<Running>) {
        let Some(Running { stop, mut task }) = running else {
            return;
        };
        let _ = stop.send(());
        self.pending.lock().unwrap().clear();
        if tokio::time::timeout(STOP_LIMIT, &mut task).await.is_err() {
            task.abort();
        }
    }

    fn reply(&self, id: u64, status: u16, body: String) {
        if let Some(reply) = self.pending.lock().unwrap().remove(&id) {
            let _ = reply.send((status, body));
        }
    }
}

#[tauri::command]
pub async fn start_mcp_server(
    app: tauri::AppHandle,
    server: tauri::State<'_, McpServer>,
    port: u16,
) -> Result<(), String> {
    let send = move |request: Request| {
        if let Err(error) = app.emit(REQUEST_EVENT, request) {
            eprintln!("[mcp] {error}");
        }
    };
    server.start(port, Arc::new(send)).await.map(|_| ())
}

#[tauri::command]
pub async fn stop_mcp_server(server: tauri::State<'_, McpServer>) -> Result<(), String> {
    server.stop().await;
    Ok(())
}

#[tauri::command]
pub fn reply_mcp_request(server: tauri::State<'_, McpServer>, id: u64, status: u16, body: String) {
    server.reply(id, status, body);
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpStream;

    async fn post(port: u16, headers: &str, body: &str) -> String {
        let mut stream = TcpStream::connect((Ipv4Addr::LOCALHOST, port))
            .await
            .unwrap();
        let request = format!(
            "POST /mcp HTTP/1.1\r\n{headers}Connection: close\r\nContent-Length: {}\r\n\r\n{body}",
            body.len()
        );
        stream.write_all(request.as_bytes()).await.unwrap();
        let mut answer = String::new();
        stream.read_to_string(&mut answer).await.unwrap();
        answer
    }

    #[tokio::test]
    async fn forwards_local_requests_and_refuses_other_sites() {
        let server = Arc::new(McpServer::default());
        let replier = server.clone();
        let port = server
            .start(
                0,
                Arc::new(move |request| {
                    assert_eq!(request.protocol_version.as_deref(), Some("2025-11-25"));
                    let status = if request.body == "note" { 202 } else { 200 };
                    let body = if status == 202 {
                        String::new()
                    } else {
                        request.body
                    };
                    replier.reply(request.id, status, body);
                }),
            )
            .await
            .unwrap();
        let version = "MCP-Protocol-Version: 2025-11-25\r\n";

        let answer = post(port, &format!("Host: 127.0.0.1:{port}\r\n{version}"), "{}").await;
        assert!(answer.starts_with("HTTP/1.1 200"), "{answer}");
        assert!(answer.contains("application/json") && answer.ends_with("{}"));
        let note = post(port, &format!("Host: localhost\r\n{version}"), "note").await;
        assert!(note.starts_with("HTTP/1.1 202"), "{note}");

        for headers in [
            "Host: evil.example\r\n",
            "Host: 127.0.0.1\r\nOrigin: https://evil.example\r\n",
            "Host: 127.0.0.1\r\nOrigin: null\r\n",
            "Host: 127.0.0.1\r\nOrigin: http://127.0.0.1.evil.example\r\n",
        ] {
            assert!(post(port, headers, "{}").await.starts_with("HTTP/1.1 403"));
        }
    }

    #[tokio::test]
    async fn stopping_ends_waiting_requests_and_frees_the_port() {
        let server = Arc::new(McpServer::default());
        let port = server.start(0, Arc::new(|_| {})).await.unwrap();
        let waiting = tokio::spawn(async move { post(port, "Host: 127.0.0.1\r\n", "{}").await });
        while server.pending.lock().unwrap().is_empty() {
            tokio::task::yield_now().await;
        }
        server.stop().await;
        assert!(waiting.await.unwrap().starts_with("HTTP/1.1 503"));
        assert_eq!(server.start(port, Arc::new(|_| {})).await.unwrap(), port);
    }
}
