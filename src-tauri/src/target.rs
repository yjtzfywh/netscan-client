/// 与前端保持一致的 IP 段解析（Rust 侧，供定时任务使用）
pub const MAX_HOSTS: usize = 1024;

fn ip_to_u32(ip: &str) -> Result<u32, String> {
    let parts: Vec<&str> = ip.trim().split('.').collect();
    if parts.len() != 4 {
        return Err(format!("无效的 IPv4 地址: {}", ip));
    }
    let mut n: u32 = 0;
    for p in parts {
        let v: u32 = p.parse().map_err(|_| format!("无效的 IPv4 地址: {}", ip))?;
        if v > 255 {
            return Err(format!("无效的 IPv4 地址: {}", ip));
        }
        n = (n << 8) | v;
    }
    Ok(n)
}

fn u32_to_ip(n: u32) -> String {
    format!(
        "{}.{}.{}.{}",
        (n >> 24) & 255,
        (n >> 16) & 255,
        (n >> 8) & 255,
        n & 255
    )
}

fn expand(start: u32, end: u32, skip_edge: bool, max: usize) -> Result<Vec<String>, String> {
    if end < start {
        return Err("范围结束地址小于起始地址".into());
    }
    let count = (end - start + 1) as usize;
    if count > max {
        return Err(format!("地址数 {} 超过上限 {}", count, max));
    }
    let mut out = Vec::with_capacity(count);
    for i in start..=end {
        if skip_edge && (i == start || i == end) && count > 2 {
            continue;
        }
        out.push(u32_to_ip(i));
    }
    Ok(out)
}

/// 解析目标表达式：CIDR / 通配 / 起止范围 / 末位范围 / 逗号列表 / 单个 IP
pub fn parse_target(input: &str) -> Result<Vec<String>, String> {
    let t = input.trim();
    if t.is_empty() {
        return Err("目标为空".into());
    }

    // CIDR
    if let Some((base, prefix)) = t.split_once('/') {
        if !prefix.is_empty() && prefix.chars().all(|c| c.is_ascii_digit()) {
            let p: u32 = prefix.parse().map_err(|_| "CIDR 掩码无效".to_string())?;
            if p > 32 {
                return Err("CIDR 掩码必须在 0-32 之间".into());
            }
            let b = ip_to_u32(base)?;
            let mask = if p == 0 { 0 } else { u32::MAX << (32 - p) };
            return expand(b & mask, (b & mask) | !mask, true, MAX_HOSTS);
        }
    }

    // 通配 a.b.c.*
    if let Some(prefix) = t.strip_suffix(".*") {
        if prefix.split('.').count() == 3 {
            let mut out = Vec::with_capacity(256);
            for i in 0..=255u32 {
                out.push(format!("{}.{}", prefix, i));
            }
            return Ok(out);
        }
    }

    // 起止均为完整 IP
    if let Some((a, b)) = split_range(t) {
        if a.contains('.') && b.contains('.') && a.split('.').count() == 4 && b.split('.').count() == 4 {
            return expand(ip_to_u32(a)?, ip_to_u32(b)?, false, MAX_HOSTS);
        }
    }

    // 前缀 + 末位范围，如 192.168.1.1-254
    if let Some((left, right)) = split_range(t) {
        if left.split('.').count() == 4 && !right.contains('.') {
            let parts: Vec<&str> = left.split('.').collect();
            let prefix = format!("{}.{}.{}", parts[0], parts[1], parts[2]);
            let from: u32 = parts[3].parse().map_err(|_| "末位 octet 无效".to_string())?;
            let to: u32 = right.parse().map_err(|_| "末位范围无效".to_string())?;
            if from > 255 || to > 255 || from > to {
                return Err("末位范围无效".into());
            }
            let mut out = Vec::new();
            for i in from..=to {
                out.push(format!("{}.{}", prefix, i));
            }
            return Ok(out);
        }
    }

    // 列表
    let list: Vec<&str> = t
        .split(|c: char| c == ',' || c == '，' || c == ';' || c.is_whitespace())
        .filter(|s| !s.is_empty())
        .collect();
    if list.len() > 1 {
        let mut out = Vec::new();
        for ip in list {
            ip_to_u32(ip)?;
            out.push(ip.trim().to_string());
        }
        return Ok(out);
    }

    // 单个 IP
    ip_to_u32(t)?;
    Ok(vec![t.to_string()])
}

fn split_range(t: &str) -> Option<(&str, &str)> {
    for sep in ['-', '~'] {
        if let Some((a, b)) = t.split_once(sep) {
            return Some((a.trim(), b.trim()));
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cidr_24_excludes_edges() {
        let v = parse_target("192.168.1.0/24").unwrap();
        assert_eq!(v.len(), 254);
        assert_eq!(v.first().unwrap(), "192.168.1.1");
        assert_eq!(v.last().unwrap(), "192.168.1.254");
    }

    #[test]
    fn last_octet_range() {
        let v = parse_target("10.0.0.1-5").unwrap();
        assert_eq!(v, vec!["10.0.0.1", "10.0.0.2", "10.0.0.3", "10.0.0.4", "10.0.0.5"]);
    }

    #[test]
    fn wildcard_and_list() {
        assert_eq!(parse_target("10.0.1.*").unwrap().len(), 256);
        assert_eq!(parse_target("1.1.1.1, 8.8.8.8").unwrap().len(), 2);
        assert_eq!(parse_target("192.168.1.9").unwrap().len(), 1);
    }

    #[test]
    fn oversized_rejected() {
        assert!(parse_target("10.0.0.0/8").is_err());
    }
}
