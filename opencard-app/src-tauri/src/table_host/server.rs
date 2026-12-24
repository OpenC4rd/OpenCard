//! 网络这一层：监听、HTTP 回应，以及每条 WebSocket 连接的收发。牌桌的事都交给房间。

use std::io;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::pin::Pin;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::task::{Context, Poll};
use std::time::Duration;

use axum::extract::connect_info::Connected;
use axum::extract::ws::{Message as Frame, WebSocket, WebSocketUpgrade};
use axum::extract::{ConnectInfo, Path, State};
use axum::http::{header, HeaderValue, StatusCode};
use axum::response::{Html, IntoResponse, Response};
use axum::routing::get;
use axum::serve::IncomingStream;
use axum::Router;
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use tokio::io::{AsyncRead, AsyncWrite, ReadBuf};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{mpsc, oneshot, watch, OwnedSemaphorePermit, Semaphore};
use tokio::task::JoinHandle;
use tokio::time::{interval_at, sleep, timeout, timeout_at, Instant};

use super::room::{Client, Message, Public, QUEUE_LIMIT, VERSION};

const MESSAGE_LIMIT: usize = 1 << 20;
/// 顺便量往返时间；第一次早一点，好让大家很快看到。
const PING_EVERY: Duration = Duration::from_secs(5);
const FIRST_PING: Duration = Duration::from_secs(1);
const SILENCE_LIMIT: Duration = Duration::from_secs(45);
/// 局域网里同时最多这么多条连接，再多的排队；16 个人各开几条下图片也够用，又不会耗尽应用能打开的文件。
pub const CONNECTION_LIMIT: usize = 128;
/// 连上后多久之内要加入。
const JOIN_LIMIT: Duration = Duration::from_secs(10);
const CLOSE_LIMIT: Duration = Duration::from_millis(500);
/// 请它关之后，积压的消息最多再写这么久。
const DRAIN_LIMIT: Duration = Duration::from_secs(2);

#[derive(Clone)]
pub struct Door {
    pub public: Arc<Public>,
    pub room: mpsc::Sender<Message>,
    /// 每条连接拿着一个接收端，全部放下就是都关完了。
    pub open: Arc<watch::Sender<()>>,
    /// 局域网还能进来几条连接；本机的不占。
    pub seats: Arc<Semaphore>,
    /// 从哪一批局域网监听进来的；0 是本机。
    pub lan: u64,
}

struct Entrance {
    listener: TcpListener,
    seats: Option<Arc<Semaphore>>,
}

/// 占着一个名额的连接，关掉时还回去。
struct Seated {
    stream: TcpStream,
    _seat: Option<OwnedSemaphorePermit>,
}

impl axum::serve::Listener for Entrance {
    type Io = Seated;
    type Addr = SocketAddr;

    async fn accept(&mut self) -> (Seated, SocketAddr) {
        let _seat = match &self.seats {
            Some(seats) => seats.clone().acquire_owned().await.ok(),
            None => None,
        };
        let (stream, address) = axum::serve::Listener::accept(&mut self.listener).await;
        // 操作都是小消息，不等着凑包
        let _ = stream.set_nodelay(true);
        (Seated { stream, _seat }, address)
    }

    fn local_addr(&self) -> io::Result<SocketAddr> {
        self.listener.local_addr()
    }
}

impl AsyncRead for Seated {
    fn poll_read(
        mut self: Pin<&mut Self>,
        context: &mut Context<'_>,
        buffer: &mut ReadBuf<'_>,
    ) -> Poll<io::Result<()>> {
        Pin::new(&mut self.stream).poll_read(context, buffer)
    }
}

impl AsyncWrite for Seated {
    fn poll_write(
        mut self: Pin<&mut Self>,
        context: &mut Context<'_>,
        buffer: &[u8],
    ) -> Poll<io::Result<usize>> {
        Pin::new(&mut self.stream).poll_write(context, buffer)
    }

    fn poll_flush(mut self: Pin<&mut Self>, context: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.stream).poll_flush(context)
    }

    fn poll_shutdown(mut self: Pin<&mut Self>, context: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.stream).poll_shutdown(context)
    }
}

#[derive(Clone)]
struct Address(IpAddr);

impl Connected<IncomingStream<'_, Entrance>> for Address {
    fn connect_info(stream: IncomingStream<'_, Entrance>) -> Self {
        Self(stream.remote_addr().ip())
    }
}

pub struct Listener {
    stop: oneshot::Sender<()>,
    task: JoinHandle<()>,
}

impl Listener {
    pub async fn bind(ip: Ipv4Addr, port: u16, door: Door) -> std::io::Result<(u16, Self)> {
        let listener = TcpListener::bind((ip, port)).await?;
        let port = listener.local_addr()?.port();
        let seats = (door.lan != 0).then(|| door.seats.clone());
        let listener = Entrance { listener, seats };
        let room = door.room.clone();
        let (stop, stopped) = oneshot::channel::<()>();
        let service = router(door).into_make_service_with_connect_info::<Address>();
        let task = tokio::spawn(async move {
            let ending = async move {
                tokio::select! {
                    _ = stopped => {}
                    () = room.closed() => {}
                }
            };
            let served = axum::serve(listener, service).with_graceful_shutdown(ending);
            if let Err(error) = served.await {
                eprintln!("Table host listener stopped: {error}");
            }
        });
        Ok((port, Self { stop, task }))
    }

    /// 返回时端口已经放开；正在下载的图片最多再等一会儿。
    pub async fn close(mut self) {
        let _ = self.stop.send(());
        if timeout(CLOSE_LIMIT, &mut self.task).await.is_err() {
            self.task.abort();
        }
    }
}

fn router(door: Door) -> Router {
    Router::new()
        .route("/", get(page))
        .route("/octable", get(info))
        .route("/assets/{hash}", get(asset))
        .route("/ws", get(connect))
        .layer(axum::middleware::map_response(allow_any_origin))
        .with_state(door)
}

async fn allow_any_origin(mut response: Response) -> Response {
    response.headers_mut().insert(
        header::ACCESS_CONTROL_ALLOW_ORIGIN,
        HeaderValue::from_static("*"),
    );
    response
}

async fn page() -> impl IntoResponse {
    // 应用更新后网页也要跟着换新
    (
        [(header::CACHE_CONTROL, "no-cache")],
        Html(include_str!("client.html")),
    )
}

async fn info(State(door): State<Door>) -> impl IntoResponse {
    let info = json!({
        "protocol": "octable",
        "version": VERSION,
        "name": door.public.name,
        "players": door.public.online.load(Ordering::Relaxed),
    });
    (
        [(header::CONTENT_TYPE, "application/json")],
        info.to_string(),
    )
}

async fn asset(State(door): State<Door>, Path(hash): Path<String>) -> Response {
    let Some(asset) = door.public.asset(&hash) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let headers = [
        (header::CONTENT_TYPE, asset.mime),
        (header::CACHE_CONTROL, "public, max-age=31536000, immutable"),
        (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        // 直接打开 SVG 时，里面的脚本不能跑
        (header::CONTENT_SECURITY_POLICY, "sandbox"),
    ];
    (headers, asset.bytes).into_response()
}

async fn connect(
    State(door): State<Door>,
    ConnectInfo(Address(ip)): ConnectInfo<Address>,
    upgrade: WebSocketUpgrade,
) -> Response {
    upgrade
        .max_message_size(MESSAGE_LIMIT)
        .max_frame_size(MESSAGE_LIMIT)
        .on_upgrade(move |socket| talk(socket, door, ip))
}

async fn talk(socket: WebSocket, door: Door, ip: IpAddr) {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    let _open = door.open.subscribe();
    let (tx, mut outbox) = mpsc::channel(QUEUE_LIMIT);
    let (kill, killed) = oneshot::channel();
    let client = Client {
        tx,
        kill,
        ip,
        lan: door.lan,
    };
    if door.room.send(Message::Open(id, client)).await.is_err() {
        return;
    }
    let (mut sink, mut stream) = socket.split();
    let started = Instant::now();

    // 房间放下发送端，就是请我们写完积压的再关
    let write = async {
        let mut ping = interval_at(started + FIRST_PING, PING_EVERY);
        loop {
            let frame = tokio::select! {
                text = outbox.recv() => match text {
                    Some(text) => Frame::Text(text),
                    None => break,
                },
                _ = ping.tick() => {
                    let sent = started.elapsed().as_millis() as u64;
                    Frame::Ping(sent.to_be_bytes().to_vec().into())
                }
            };
            if sink.send(frame).await.is_err() {
                return;
            }
        }
        let _ = sink.send(Frame::Close(None)).await;
    };
    // 对方的 pong 也算有动静
    let read = async {
        let mut deadline = started + JOIN_LIMIT;
        let mut talking = false;
        while let Ok(Some(Ok(frame))) = timeout_at(deadline, stream.next()).await {
            talking |= matches!(frame, Frame::Text(_));
            // 只会回 pong 不算加入
            if talking {
                deadline = Instant::now() + SILENCE_LIMIT;
            }
            let message = match frame {
                Frame::Text(text) => {
                    Message::Text(id, serde_json::from_str(&text).unwrap_or(Value::Null))
                }
                Frame::Pong(sent) => {
                    let now = started.elapsed().as_millis() as u64;
                    let sent = <[u8; 8]>::try_from(&sent[..]).map(u64::from_be_bytes);
                    match sent.ok().and_then(|sent| now.checked_sub(sent)) {
                        Some(ping) => Message::Ping(id, ping),
                        None => continue,
                    }
                }
                _ => continue,
            };
            if door.room.send(message).await.is_err() {
                // 主机正在关，等写的那边收尾
                std::future::pending::<()>().await;
            }
        }
    };
    let kill = async {
        // 只是放下发送端，那是正常关闭，给它时间写完；对方一直不收就不等了
        if killed.await.is_err() {
            sleep(DRAIN_LIMIT).await;
        }
    };
    let finished = tokio::select! {
        () = write => true,
        () = read => false,
        () = kill => false,
    };
    if finished {
        // 等对方也关上再放手：还有没读的数据就断开，最后几条可能到不了对方
        let _ = timeout(CLOSE_LIMIT, async {
            while let Some(Ok(_)) = stream.next().await {}
        })
        .await;
    }
    let _ = door.room.send(Message::Gone(id)).await;
}
