use serde::Serialize;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use tauri::ipc::Channel;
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

pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            get_network_interfaces,
            scan_ip_addresses,
            scan_ports,
            greet
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
