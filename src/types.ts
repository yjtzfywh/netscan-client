export interface InterfaceInfo {
  name: string;
  ip: string;
  netmask: string;
  broadcast: string | null;
  isLoopback: boolean;
  isIpv6: boolean;
}

export interface PingResult {
  ip: string;
  alive: boolean;
  rttMs: number | null;
  ttl: number | null;
}

export interface ScanEvent {
  kind: "result" | "done";
  scanned: number;
  total: number;
  result: PingResult | null;
}

export interface ScanTask {
  id: number;
  name: string;
  target: string;
  timeoutMs: number;
  concurrency: number;
  dailyTime: string;
  enabled: boolean;
  lastRunAt: string | null;
}

export interface RunSummary {
  id: number;
  taskId: number;
  taskName: string;
  startedAt: string;
  total: number;
  online: number;
}

export interface IpRank {
  ip: string;
  onlineTimes: number;
  totalRuns: number;
  lastSeen: string | null;
}
