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
