//! 脱离应用运行牌桌主机，联调用。
//! 从 stdin 每行读一个 `{"id":1,"cmd":"start_table_host","args":{…}}`，stdout 每行回一个结果；stdin 关闭就退出。

use std::io::{self, BufRead, Write};

use opencard_app_lib::table_host::TableHost;
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::{json, Value};

#[derive(Deserialize)]
struct Request {
    #[serde(default)]
    id: Value,
    cmd: String,
    #[serde(default)]
    args: Value,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Start {
    name: String,
    state: Value,
    record_folder: String,
}

#[derive(Deserialize)]
struct Update {
    state: Value,
    restart: bool,
}

#[derive(Deserialize)]
struct Share {
    lan: bool,
}

fn parse<T: DeserializeOwned>(args: Value) -> Result<T, String> {
    serde_json::from_value(args).map_err(|error| error.to_string())
}

fn value(result: impl Serialize) -> Result<Value, String> {
    serde_json::to_value(result).map_err(|error| error.to_string())
}

async fn run(host: &TableHost, cmd: &str, args: Value) -> Result<Value, String> {
    match cmd {
        "start_table_host" => {
            let Start {
                name,
                state,
                record_folder,
            } = parse(args)?;
            value(host.start(name, state, record_folder).await?)
        }
        "update_table_host" => {
            let Update { state, restart } = parse(args)?;
            value(host.update(state, restart).await?)
        }
        "share_table_host" => value(host.share(parse::<Share>(args)?.lan).await?),
        "stop_table_host" => {
            host.stop().await;
            Ok(Value::Null)
        }
        _ => Err(format!("Unknown command: {cmd}")),
    }
}

fn main() -> io::Result<()> {
    // 在主线程上直接读 stdin：两条命令之间主机照常在运行时的线程上跑
    let runtime = tokio::runtime::Runtime::new()?;
    let host = TableHost::default();
    for line in io::stdin().lock().lines() {
        let line = line?;
        if line.trim().is_empty() {
            continue;
        }
        let (id, result) = match serde_json::from_str::<Request>(&line) {
            Ok(Request { id, cmd, args }) => (id, runtime.block_on(run(&host, &cmd, args))),
            Err(error) => (Value::Null, Err(error.to_string())),
        };
        let reply = match result {
            Ok(value) => json!({ "id": id, "ok": true, "value": value }),
            Err(error) => json!({ "id": id, "ok": false, "error": error }),
        };
        let mut stdout = io::stdout().lock();
        writeln!(stdout, "{reply}")?;
        stdout.flush()?;
    }
    runtime.block_on(host.stop());
    Ok(())
}
