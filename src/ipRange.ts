/** 将点分十进制 IPv4 转为 32 位无符号整数 */
export function ipToInt(ip: string): number {
  const parts = ip.trim().split(".").map(Number);
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) {
    throw new Error(`无效的 IPv4 地址: ${ip}`);
  }
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

/** 将 32 位无符号整数转回点分十进制 */
function intToIp(n: number): string {
  return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join(".");
}

/** 校验单个 IPv4 地址 */
export function isValidIpv4(ip: string): boolean {
  try {
    ipToInt(ip);
    return true;
  } catch {
    return false;
  }
}

export const MAX_HOSTS = 1024;

/**
 * 解析用户输入的 IP 段，返回待探测的 IP 列表。
 * 支持格式：
 *   - 192.168.1.0/24      CIDR 网段
 *   - 192.168.1.1-254     末位范围
 *   - 192.168.1.1-192.168.1.50  完整起止
 *   - 192.168.1.*         网段通配
 *   - 192.168.1.1,192.168.1.2   逗号分隔列表
 *   - 192.168.1.1         单个 IP
 */
export function parseIpRange(input: string): string[] {
  const text = input.trim();
  if (!text) throw new Error("请输入 IP 段");

  // CIDR
  const cidr = text.match(/^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/);
  if (cidr) {
    const base = ipToInt(cidr[1]);
    const prefix = Number(cidr[2]);
    if (prefix < 0 || prefix > 32) throw new Error("CIDR 掩码必须在 0-32 之间");
    const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
    const start = (base & mask) >>> 0;
    const end = (start | ~mask) >>> 0;
    return expand(start, end, true);
  }

  // 通配 *
  const wildcard = text.match(/^(\d{1,3}(?:\.\d{1,3}){2})\.\*$/);
  if (wildcard) {
    const prefix = wildcard[1];
    return Array.from({ length: 256 }, (_, i) => `${prefix}.${i}`);
  }

  // 范围：起止均为完整 IP
  const fullRange = text.match(/^(\d{1,3}(?:\.\d{1,3}){3})\s*[-~]\s*(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (fullRange) {
    return expand(ipToInt(fullRange[1]), ipToInt(fullRange[2]), false);
  }

  // 范围：前缀 + 末位区间，如 192.168.1.1-254
  const lastOctetRange = text.match(/^(\d{1,3}(?:\.\d{1,3}){2})\.(\d{1,3})\s*[-~]\s*(\d{1,3})$/);
  if (lastOctetRange) {
    const prefix = lastOctetRange[1];
    const from = Number(lastOctetRange[2]);
    const to = Number(lastOctetRange[3]);
    if (from > 255 || to > 255) throw new Error("末位 octet 必须在 0-255 之间");
    return Array.from({ length: to - from + 1 }, (_, i) => `${prefix}.${from + i}`);
  }

  // 逗号/空格/分号分隔的列表
  const list = text.split(/[,，;\s]+/).filter(Boolean);
  if (list.length > 1) {
    list.forEach((ip) => ipToInt(ip));
    return list;
  }

  // 单个 IP
  ipToInt(text);
  return [text];
}

function expand(start: number, end: number, skipNetworkBroadcast: boolean): string[] {
  if (end < start) throw new Error("范围结束地址小于起始地址");
  const count = end - start + 1;
  if (count > MAX_HOSTS) {
    throw new Error(`单次扫描上限 ${MAX_HOSTS} 个地址，当前 ${count} 个，请缩小范围`);
  }
  const result: string[] = [];
  for (let i = start; i <= end; i++) {
    if (skipNetworkBroadcast && (i === start || i === end) && count > 2) continue;
    result.push(intToIp(i));
  }
  return result;
}

/** 计算连续子网掩码的前缀长度；掩码不连续时返回 null */
function maskPrefixLength(mask: number): number | null {
  let prefix = 0;
  for (let i = 31; i >= 0; i--) {
    if ((mask >>> i) & 1) prefix++;
    else break;
  }
  const expected = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return expected === mask ? prefix : null;
}

/**
 * 根据网卡的 IP 与子网掩码，推算其所在网段的 CIDR 表示及可用主机数。
 * 用于“选择网卡后自动扫描该网卡所在网络”。
 */
export function ifaceToCidr(
  ip: string,
  netmask: string,
): { cidr: string; hostCount: number; prefix: number } {
  const ipN = ipToInt(ip);
  const maskN = ipToInt(netmask);
  const prefix = maskPrefixLength(maskN);

  // 掩码异常时回退为 /24，保证仍可得到合理的扫描范围
  if (prefix === null) {
    const network = (ipN & 0xffffff00) >>> 0;
    return { cidr: `${intToIp(network)}/24`, hostCount: 254, prefix: 24 };
  }

  const network = (ipN & maskN) >>> 0;
  const total = Math.pow(2, 32 - prefix);
  const hostCount = prefix >= 31 ? total : Math.max(total - 2, 0);
  return { cidr: `${intToIp(network)}/${prefix}`, hostCount, prefix };
}
