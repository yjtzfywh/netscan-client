mod db;
mod target;

use serde::Serialize;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tauri::ipc::Channel;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};
use tokio::process::Command;
use tokio::sync::Semaphore;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InterfaceInfo {
    pub name: String,
    pub ip: String,
    pub netmask: String,
    pub broadcast: Option<String>,
    pub is_loopback: bool,
    pub is_ipv6: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PingResult {
    pub ip: String,
    pub alive: bool,
    pub rtt_ms: Option<f64>,
    pub ttl: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanEvent {
    /// "result" 单个探测结果；"done" 扫描完成
    pub kind: String,
    pub scanned: usize,
    pub total: usize,
    pub result: Option<PingResult>,
}

/// 获取本机所有网卡的 IP 地址信息
#[tauri::command]
fn get_network_interfaces() -> Result<Vec<InterfaceInfo>, String> {
    let interfaces = if_addrs::get_if_addrs().map_err(|e| e.to_string())?;
    let mut result = Vec::new();

    for iface in interfaces {
        match iface.addr {
            if_addrs::IfAddr::V4(v4) => {
                result.push(InterfaceInfo {
                    name: iface.name.clone(),
                    ip: v4.ip.to_string(),
                    netmask: v4.netmask.to_string(),
                    broadcast: v4.broadcast.map(|b| b.to_string()),
                    is_loopback: v4.ip.is_loopback(),
                    is_ipv6: false,
                });
            }
            if_addrs::IfAddr::V6(v6) => {
                result.push(InterfaceInfo {
                    name: iface.name.clone(),
                    ip: v6.ip.to_string(),
                    netmask: v6.netmask.to_string(),
                    broadcast: v6.broadcast.map(|b| b.to_string()),
                    is_loopback: v6.ip.is_loopback(),
                    is_ipv6: true,
                });
            }
        }
    }

    // 非回环地址优先，IPv4 优先
    result.sort_by(|a, b| {
        a.is_loopback
            .cmp(&b.is_loopback)
            .then(a.is_ipv6.cmp(&b.is_ipv6))
            .then(a.name.cmp(&b.name))
    });

    Ok(result)
}

/// 对给定 IP 列表并发执行 ICMP 探测，通过 Channel 实时回传结果
#[tauri::command]
async fn scan_ip_addresses(
    targets: Vec<String>,
    timeout_ms: u32,
    concurrency: usize,
    on_event: Channel<ScanEvent>,
) -> Result<(), String> {
    if targets.is_empty() {
        return Err("IP 列表为空".into());
    }

    let total = targets.len();
    let semaphore = Arc::new(Semaphore::new(concurrency.clamp(1, 256)));
    let counter = Arc::new(AtomicUsize::new(0));
    let mut handles = Vec::with_capacity(total);

    for ip in targets {
        let permit = semaphore.clone();
        let counter = counter.clone();
        let channel = on_event.clone();
        let t = timeout_ms;

        handles.push(tokio::spawn(async move {
            let _guard = permit.acquire().await;
            let result = ping_one(&ip, t).await;
            let scanned = counter.fetch_add(1, Ordering::SeqCst) + 1;
            let _ = channel.send(ScanEvent {
                kind: "result".into(),
                scanned,
                total,
                result: Some(result),
            });
        }));
    }

    for handle in handles {
        let _ = handle.await;
    }

    let _ = on_event.send(ScanEvent {
        kind: "done".into(),
        scanned: total,
        total,
        result: None,
    });

    Ok(())
}

/// 调用系统 ping 命令探测单个 IP，无需管理员权限
/// 各平台参数差异：
///   Windows: `-n <次数> -w <超时毫秒>`
///   Linux:   `-c <次数> -W <超时秒数，整数>`
///   macOS:   `-c <次数> -W <超时毫秒>`
async fn ping_one(ip: &str, timeout_ms: u32) -> PingResult {
    let mut command = Command::new("ping");

    #[cfg(target_os = "windows")]
    command.args(["-n", "1", "-w", &timeout_ms.to_string(), ip]);

    #[cfg(target_os = "linux")]
    {
        let timeout_s = timeout_ms.div_ceil(1000).max(1).to_string();
        command.args(["-c", "1", "-W", &timeout_s, ip]);
    }

    #[cfg(target_os = "macos")]
    command.args(["-c", "1", "-W", &timeout_ms.to_string(), ip]);

    #[cfg(windows)]
    command.as_std_mut().creation_flags(CREATE_NO_WINDOW);

    let output = command.output().await;
    let stdout = match output {
        Ok(out) => String::from_utf8_lossy(&out.stdout).into_owned(),
        Err(_) => String::new(),
    };

    // Windows 中文/英文 ping 成功均包含 ASCII 的 "TTL=" 字段，不受 GBK 编码影响
    let alive = stdout.to_ascii_uppercase().contains("TTL=");

    PingResult {
        ip: ip.to_string(),
        alive,
        rtt_ms: if alive { parse_rtt(&stdout) } else { None },
        ttl: if alive { parse_ttl(&stdout) } else { None },
    }
}

/// 从 ping 输出中解析响应时间，兼容中文("时间=12ms")与英文("time=12ms")
/// 只依赖 ASCII 片段，因此 GBK 编码导致的中文乱码不影响解析
fn parse_rtt(stdout: &str) -> Option<f64> {
    let bytes = stdout.as_bytes();
    for i in 0..bytes.len().saturating_sub(1) {
        if bytes[i] != b'm' || bytes[i + 1] != b's' {
            continue;
        }

        // ms 前可能有空格（Linux/macOS 输出 "time=0.045 ms"）
        let mut num_end = i;
        while num_end > 0 && bytes[num_end - 1] == b' ' {
            num_end -= 1;
        }

        // 向前收集数字与小数点
        let mut start = num_end;
        while start > 0 && (bytes[start - 1].is_ascii_digit() || bytes[start - 1] == b'.') {
            start -= 1;
        }
        if start >= num_end || start < 2 {
            continue;
        }

        // 跳过数字前的空格，定位连接符
        let mut sep = start;
        while sep > 0 && bytes[sep - 1] == b' ' {
            sep -= 1;
        }
        if sep < 2 {
            continue;
        }

        // 连接符前必须是紧贴的字母，排除 "平均 = 0ms" 这类统计行
        if bytes[sep - 2] == b' ' || bytes[sep - 2] == b'\t' {
            continue;
        }

        match bytes[sep - 1] {
            // 常规格式："时间=12ms" / "time=12ms" / "time=0.045 ms"
            b'=' => {
                if let Ok(s) = std::str::from_utf8(&bytes[start..num_end]) {
                    if let Ok(v) = s.parse::<f64>() {
                        return Some(v);
                    }
                }
            }
            // 小于 1ms："时间<1ms" / "time<1ms"
            b'<' => return Some(0.0),
            _ => {}
        }
    }
    None
}

/// 从 ping 输出中解析 TTL
fn parse_ttl(stdout: &str) -> Option<u32> {
    let upper = stdout.to_ascii_uppercase();
    let pos = upper.find("TTL=")?;
    let rest = &stdout[pos + 4..];
    let num: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
    num.parse().ok()
}

#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hello, {name}!")
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PortResult {
    pub ip: String,
    pub port: u16,
    /// open = 端口开放；closed = 主机返回拒绝（端口关闭）；filtered = 超时或被过滤
    pub state: String,
    pub latency_ms: Option<f64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PortScanEvent {
    pub kind: String,
    pub scanned: usize,
    pub total: usize,
    pub result: Option<PortResult>,
}

const MAX_PROBES: usize = 20000;

/// 对 IP 与端口的笛卡尔组合执行 TCP 连接探测
#[tauri::command]
async fn scan_ports(
    targets: Vec<String>,
    ports: Vec<u16>,
    timeout_ms: u32,
    concurrency: usize,
    on_event: Channel<PortScanEvent>,
) -> Result<(), String> {
    if targets.is_empty() {
        return Err("目标列表为空".into());
    }
    if ports.is_empty() {
        return Err("端口列表为空".into());
    }

    let total = targets.len() * ports.len();
    if total > MAX_PROBES {
        return Err(format!(
            "探测组合数 {} 超过上限 {}，请缩小 IP 范围或端口范围",
            total, MAX_PROBES
        ));
    }

    let semaphore = Arc::new(Semaphore::new(concurrency.clamp(1, 512)));
    let counter = Arc::new(AtomicUsize::new(0));
    let mut handles = Vec::with_capacity(total);

    for ip in &targets {
        for port in &ports {
            let permit = semaphore.clone();
            let counter = counter.clone();
            let channel = on_event.clone();
            let ip = ip.clone();
            let port = *port;
            let t = timeout_ms;

            handles.push(tokio::spawn(async move {
                let _guard = permit.acquire().await;
                let result = probe_port(&ip, port, t).await;
                let scanned = counter.fetch_add(1, Ordering::SeqCst) + 1;
                let _ = channel.send(PortScanEvent {
                    kind: "result".into(),
                    scanned,
                    total,
                    result: Some(result),
                });
            }));
        }
    }

    for handle in handles {
        let _ = handle.await;
    }

    let _ = on_event.send(PortScanEvent {
        kind: "done".into(),
        scanned: total,
        total,
        result: None,
    });

    Ok(())
}

/// TCP 连接探测单个端口
async fn probe_port(ip: &str, port: u16, timeout_ms: u32) -> PortResult {
    let addr = format!("{}:{}", ip, port);
    let start = std::time::Instant::now();

    let outcome = tokio::time::timeout(
        std::time::Duration::from_millis(timeout_ms as u64),
        tokio::net::TcpStream::connect(&addr),
    )
    .await;

    let (state, latency) = match outcome {
        Ok(Ok(_stream)) => {
            let ms = start.elapsed().as_secs_f64() * 1000.0;
            ("open", Some(ms))
        }
        // 主机返回 RST：主机可达但端口关闭
        Ok(Err(e)) if e.kind() == std::io::ErrorKind::ConnectionRefused => ("closed", None),
        // 其余错误（不可达、被过滤等）
        Ok(Err(_)) => ("filtered", None),
        // 超时
        Err(_) => ("filtered", None),
    };

    PortResult {
        ip: ip.to_string(),
        port,
        state: state.to_string(),
        latency_ms: latency,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_rtt_less_than_one_ms() {
        // 中文 Windows 实际输出
        let out = "来自 127.0.0.1 的回复: 字节=32 时间<1ms TTL=128";
        assert_eq!(parse_rtt(out), Some(0.0));
    }

    #[test]
    fn parse_rtt_normal_ms() {
        let out = "Reply from 8.8.8.8: bytes=32 time=23ms TTL=53";
        assert_eq!(parse_rtt(out), Some(23.0));
    }

    #[test]
    fn parse_rtt_decimal_ms() {
        let out = "来自 192.168.1.1 的回复: 字节=32 时间=1.5ms TTL=64";
        assert_eq!(parse_rtt(out), Some(1.5));
    }

    #[test]
    fn parse_rtt_ignores_statistics_line() {
        // 统计行的 "平均 = 0ms" 中间有空格，不应被误解析为响应时间
        let out = "请求超时。\n最短 = 0ms，最长 = 0ms，平均 = 0ms";
        assert_eq!(parse_rtt(out), None);
    }

    #[test]
    fn parse_ttl_ok() {
        let out = "来自 127.0.0.1 的回复: 字节=32 时间<1ms TTL=128";
        assert_eq!(parse_ttl(out), Some(128));
    }

    #[test]
    fn parse_ttl_timeout_has_none() {
        let out = "请求超时。";
        assert_eq!(parse_ttl(out), None);
    }

    #[test]
    fn parse_rtt_linux_macos_format() {
        // Linux/macOS 输出：time 与 ms 之间有空格
        let out = "64 bytes from 8.8.8.8: icmp_seq=1 ttl=53 time=23.4 ms";
        assert_eq!(parse_rtt(out), Some(23.4));
    }

    #[test]
    fn parse_rtt_linux_sub_millisecond() {
        let out = "64 bytes from 127.0.0.1: icmp_seq=1 ttl=64 time=0.045 ms";
        assert_eq!(parse_rtt(out), Some(0.045));
    }

    #[test]
    fn parse_ttl_linux_lowercase() {
        let out = "64 bytes from 127.0.0.1: icmp_seq=1 ttl=64 time=0.045 ms";
        assert_eq!(parse_ttl(out), Some(64));
    }

    #[tokio::test]
    async fn probe_port_detects_open() {
        // 本地起一个监听，验证 open 判定与延迟采集
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let r = probe_port("127.0.0.1", port, 1000).await;
        assert_eq!(r.state, "open", "期望 open，实际 {}", r.state);
        assert!(r.latency_ms.is_some());
        drop(listener);
    }

    #[tokio::test]
    async fn probe_port_detects_unreachable_port() {
        // 绑定后立即释放，端口应无监听：结果应为 closed 或 filtered，绝不能是 open
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        drop(listener);
        let r = probe_port("127.0.0.1", port, 800).await;
        assert_ne!(r.state, "open", "端口已释放，不应判定为 open");
        assert!(r.latency_ms.is_none());
    }

    #[test]
    fn alive_detection_uses_ascii_ttl() {
        let reply = "来自 8.8.8.8 的回复: 字节=32 时间=20ms TTL=53";
        let timeout = "请求超时。";
        assert!(reply.to_ascii_uppercase().contains("TTL="));
        assert!(!timeout.to_ascii_uppercase().contains("TTL="));
    }
}

// ---------- 定时任务与历史记录 ----------

fn now_string() -> String {
    chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string()
}

fn validate_hhmm(s: &str) -> Result<(), String> {
    let (h, m) = s.split_once(':').ok_or("时间格式应为 HH:MM")?;
    let h: u32 = h.trim().parse().map_err(|_| "小时无效".to_string())?;
    let m: u32 = m.trim().parse().map_err(|_| "分钟无效".to_string())?;
    if h > 23 || m > 59 {
        return Err("时间超出范围（00:00 - 23:59）".into());
    }
    Ok(())
}

#[tauri::command]
fn list_tasks(state: tauri::State<'_, db::DbState>) -> Result<Vec<db::Task>, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    db::list_tasks(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
fn create_task(
    state: tauri::State<'_, db::DbState>,
    name: String,
    target_expr: String,
    timeout_ms: i64,
    concurrency: i64,
    daily_time: String,
) -> Result<i64, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("任务名称不能为空".into());
    }
    // 目标表达式必须能解析，避免存入无法执行的任务
    target::parse_target(&target_expr)?;
    validate_hhmm(&daily_time)?;

    let conn = state.0.lock().map_err(|e| e.to_string())?;
    db::create_task(
        &conn,
        name,
        target_expr.trim(),
        timeout_ms.clamp(100, 10000),
        concurrency.clamp(1, 256),
        &daily_time,
        &now_string(),
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
fn delete_task(state: tauri::State<'_, db::DbState>, id: i64) -> Result<(), String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    db::delete_task(&conn, id).map_err(|e| e.to_string())
}

#[tauri::command]
fn set_task_enabled(
    state: tauri::State<'_, db::DbState>,
    id: i64,
    enabled: bool,
) -> Result<(), String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    db::set_enabled(&conn, id, enabled).map_err(|e| e.to_string())
}

#[tauri::command]
fn query_runs(
    state: tauri::State<'_, db::DbState>,
    from: String,
    to: String,
    task_id: Option<i64>,
) -> Result<Vec<db::RunSummary>, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    db::query_runs(&conn, &from, &to, task_id).map_err(|e| e.to_string())
}

#[tauri::command]
fn rank_ips(
    state: tauri::State<'_, db::DbState>,
    from: String,
    to: String,
    task_id: Option<i64>,
) -> Result<Vec<db::IpRank>, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    db::rank_ips(&conn, &from, &to, task_id).map_err(|e| e.to_string())
}

#[tauri::command]
async fn run_task_now(app: AppHandle, id: i64) -> Result<(), String> {
    let task = {
        let state = app.state::<db::DbState>();
        let conn = state.0.lock().map_err(|e| e.to_string())?;
        let found = db::list_tasks(&conn)
            .map_err(|e| e.to_string())?
            .into_iter()
            .find(|t| t.id == id)
            .ok_or("任务不存在")?;
        found
    };
    execute_task(&app, task).await?;
    let _ = app.emit("task-finished", ());
    Ok(())
}

/// 单条结果落库（独立函数，避免 MutexGuard 与异步作用域交错）
fn record_result(app: &AppHandle, run_id: i64, task_id: i64, r: &PingResult, stamp: &str) {
    let state = app.state::<db::DbState>();
    let locked = state.0.lock();
    if let Ok(conn) = locked {
        let _ = db::insert_result(
            &conn,
            run_id,
            task_id,
            &r.ip,
            r.alive,
            r.rtt_ms,
            r.ttl.map(|t| t as i64),
            stamp,
        );
    }
}

/// 执行任务：解析目标 → 并发 ping → 逐条落库 → 汇总
async fn execute_task(app: &AppHandle, task: db::Task) -> Result<(), String> {
    let ips = target::parse_target(&task.target)?;
    let started = now_string();

    let run_id = {
        let state = app.state::<db::DbState>();
        let conn = state.0.lock().map_err(|e| e.to_string())?;
        let id = db::start_run(&conn, task.id, &started).map_err(|e| e.to_string())?;
        id
    };

    let semaphore = Arc::new(Semaphore::new(task.concurrency.clamp(1, 256) as usize));
    let mut handles = Vec::with_capacity(ips.len());
    for ip in ips.iter().cloned() {
        let permit = semaphore.clone();
        let timeout = task.timeout_ms.clamp(100, 10000) as u32;
        handles.push(tokio::spawn(async move {
            let _guard = permit.acquire().await;
            ping_one(&ip, timeout).await
        }));
    }

    let mut online: i64 = 0;
    for handle in handles {
        if let Ok(r) = handle.await {
            if r.alive {
                online += 1;
            }
            let stamp = now_string();
            record_result(app, run_id, task.id, &r, &stamp);
        }
    }

    let finished = now_string();
    let state = app.state::<db::DbState>();
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    db::finish_run(&conn, run_id, task.id, &finished, ips.len() as i64, online)
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// 每 60 秒检查一次到期任务
async fn scheduler_loop(app: AppHandle) {
    tokio::time::sleep(Duration::from_secs(10)).await;
    loop {
        let now = chrono::Local::now();
        let today = now.format("%Y-%m-%d").to_string();
        let hhmm = now.format("%H:%M").to_string();

        let due = {
            let state = app.state::<db::DbState>();
            let tasks = match state.0.lock() {
                Ok(conn) => db::due_tasks(&conn, &today, &hhmm).unwrap_or_default(),
                Err(_) => Vec::new(),
            };
            tasks
        };

        for task in due {
            let _ = execute_task(&app, task).await;
            let _ = app.emit("task-finished", ());
        }

        tokio::time::sleep(Duration::from_secs(60)).await;
    }
}

/// 设置主窗口标题（标题栏文字随语言切换）
#[tauri::command]
fn set_window_title(app: AppHandle, title: String) -> Result<(), String> {
    match app.get_webview_window("main") {
        Some(w) => w.set_title(&title).map_err(|e| e.to_string()),
        None => Err("window `main` not found".into()),
    }
}

/// 关闭行为诊断：仅当设置了 NETSCAN_CLOSE_TRACE 环境变量时才写盘，
/// 用于验证「按设置执行关闭行为」的分支是否正确，正常使用时不产生任何文件。
fn close_trace(msg: &str) {
    if std::env::var_os("NETSCAN_CLOSE_TRACE").is_none() {
        return;
    }
    use std::io::Write;
    if let Ok(mut f) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(std::env::temp_dir().join("netscan-close.txt"))
    {
        let _ = writeln!(f, "{} {msg}", chrono::Local::now().format("%H:%M:%S%.3f"));
    }
}

/// 托盘菜单项的句柄：语言切换时用于更新菜单文字
pub struct TrayHandles {
    pub show: MenuItem<tauri::Wry>,
    pub quit: MenuItem<tauri::Wry>,
}

#[tauri::command]
fn set_tray_labels(
    state: tauri::State<'_, TrayHandles>,
    show: String,
    quit: String,
) -> Result<(), String> {
    state.show.set_text(show).map_err(|e| e.to_string())?;
    state.quit.set_text(quit).map_err(|e| e.to_string())?;
    Ok(())
}

/// 关闭按钮的默认行为：quit = 弹窗询问，minimize = 直接最小化到托盘。
/// 由前端在启动时与设置变更时同步过来，默认 quit（最保守）。
pub struct CloseState(pub std::sync::Mutex<String>);

impl Default for CloseState {
    fn default() -> Self {
        CloseState(std::sync::Mutex::new("quit".to_string()))
    }
}

#[tauri::command]
fn set_close_behavior(state: tauri::State<'_, CloseState>, behavior: String) {
    if let Ok(mut b) = state.0.lock() {
        *b = if behavior == "minimize" {
            "minimize".to_string()
        } else {
            "quit".to_string()
        };
    }
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    app.exit(0);
}

#[tauri::command]
fn hide_main_window(app: AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.hide();
    }
}

/// 查询开机自启状态（直接调用 Rust 插件，前端不依赖 autostart 的 npm 包）
#[tauri::command]
fn get_autostart(app: AppHandle) -> Result<bool, String> {
    use tauri_plugin_autostart::ManagerExt;
    app.autolaunch().is_enabled().map_err(|e| e.to_string())
}

#[tauri::command]
fn set_autostart(app: AppHandle, enabled: bool) -> Result<(), String> {
    use tauri_plugin_autostart::ManagerExt;
    let launcher = app.autolaunch();
    let result = if enabled {
        launcher.enable()
    } else {
        launcher.disable()
    };
    result.map_err(|e| e.to_string())
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let conn = db::open(&dir.join("netscan.db"))?;
            app.manage(db::DbState(std::sync::Mutex::new(conn)));
            app.manage(CloseState::default());

            // 系统托盘：左键唤起窗口，右键菜单提供显示与退出
            let show_item = MenuItem::with_id(app, "show", "Show NetScan", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_item, &quit_item])?;

            let tray = TrayIconBuilder::new()
                .icon(app.default_window_icon().unwrap().clone())
                .tooltip("NetScan Client")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => {
                        if let Some(w) = app.get_webview_window("main") {
                            let _ = w.show();
                            let _ = w.unminimize();
                            let _ = w.set_focus();
                        }
                    }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        if let Some(w) = tray.app_handle().get_webview_window("main") {
                            let _ = w.show();
                            let _ = w.set_focus();
                        }
                    }
                })
                .build(app)?;

            // 托盘需由应用持有，否则会被释放
            app.manage(tray);
            // 菜单项句柄留给语言切换时更新文字
            app.manage(TrayHandles {
                show: show_item.clone(),
                quit: quit_item.clone(),
            });

            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move { scheduler_loop(handle).await });
            Ok(())
        })
        .on_window_event(|window, event| {
            // 按用户设置决定关闭行为：直接最小化，或交给前端弹窗询问
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let behavior = window
                    .app_handle()
                    .state::<CloseState>()
                    .0
                    .lock()
                    .map(|b| b.clone())
                    .unwrap_or_else(|_| "quit".to_string());
                if behavior == "minimize" {
                    close_trace("CloseRequested -> minimize -> hide to tray");
                    let _ = window.hide();
                } else {
                    close_trace("CloseRequested -> quit -> emit close-requested dialog");
                    let _ = window.emit("close-requested", ());
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_network_interfaces,
            scan_ip_addresses,
            scan_ports,
            list_tasks,
            create_task,
            delete_task,
            set_task_enabled,
            query_runs,
            rank_ips,
            run_task_now,
            quit_app,
            hide_main_window,
            set_close_behavior,
            set_tray_labels,
            set_window_title,
            get_autostart,
            set_autostart,
            greet
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
