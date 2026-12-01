import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import { MAX_HOSTS, ifaceToCidr, ipToInt, parseIpRange } from "./ipRange";
import PortScan from "./PortScan";
import Stats from "./Stats";
import Tasks from "./Tasks";
import type { InterfaceInfo, PingResult, ScanEvent } from "./types";

type Tab = "interfaces" | "scanner" | "ports" | "tasks" | "stats";
type SortKey = "ip" | "status" | "rtt";
type SortDir = "asc" | "desc";
type ThemeMode = "light" | "dark" | "system";

const THEME_OPTIONS: { value: ThemeMode; label: string; title: string }[] = [
  { value: "light", label: "浅色", title: "浅色主题" },
  { value: "dark", label: "深色", title: "深色主题" },
  { value: "system", label: "系统", title: "跟随系统主题" },
];

const ifaceKey = (i: InterfaceInfo) => `${i.name}|${i.ip}`;

function App() {
  const [tab, setTab] = useState<Tab>("interfaces");
  const [interfaces, setInterfaces] = useState<InterfaceInfo[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [scanInput, setScanInput] = useState("");
  const [pendingScan, setPendingScan] = useState<string | null>(null);
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => {
    const saved = localStorage.getItem("netscan-theme");
    return saved === "light" || saved === "dark" || saved === "system" ? saved : "system";
  });

  const loadInterfaces = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await invoke<InterfaceInfo[]>("get_network_interfaces");
      setInterfaces(data);
    } catch (e) {
      setLoadError(String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadInterfaces();
  }, [loadInterfaces]);

  // 应用主题：跟随系统时监听系统配色变化
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const resolved = themeMode === "system" ? (mq.matches ? "dark" : "light") : themeMode;
      document.documentElement.setAttribute("data-theme", resolved);
    };
    apply();
    localStorage.setItem("netscan-theme", themeMode);
    if (themeMode === "system") {
      mq.addEventListener("change", apply);
      return () => mq.removeEventListener("change", apply);
    }
    return undefined;
  }, [themeMode]);

  const ipv4Count = interfaces.filter((i) => !i.isIpv6).length;
  const ipv6Count = interfaces.filter((i) => i.isIpv6).length;

  // 从网卡卡片进入扫描：按网卡掩码推算网段并自动开始
  const scanFromInterface = (iface: InterfaceInfo) => {
    const { cidr } = ifaceToCidr(iface.ip, iface.netmask);
    setScanInput(cidr);
    setPendingScan(cidr);
    setTab("scanner");
  };

  return (
    <div className="app">
      <header className="header">
        <div className="header-title">
          <span className="logo">◈</span>
          <div>
            <h1>网络工具箱</h1>
            <p>本机 IP 查看 · IP 段批量探测</p>
          </div>
        </div>
        <div className="header-actions">
          <nav className="tabs">
            <button
              className={tab === "interfaces" ? "tab active" : "tab"}
              onClick={() => setTab("interfaces")}
            >
              本机网络
            </button>
            <button
              className={tab === "scanner" ? "tab active" : "tab"}
              onClick={() => setTab("scanner")}
            >
              IP 段扫描
            </button>
            <button
              className={tab === "ports" ? "tab active" : "tab"}
              onClick={() => setTab("ports")}
            >
              端口探测
            </button>
            <button
              className={tab === "tasks" ? "tab active" : "tab"}
              onClick={() => setTab("tasks")}
            >
              定时任务
            </button>
            <button
              className={tab === "stats" ? "tab active" : "tab"}
              onClick={() => setTab("stats")}
            >
              历史统计
            </button>
          </nav>

          <div className="theme-switch" role="group" aria-label="主题模式">
            {THEME_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                className={themeMode === opt.value ? "theme-btn active" : "theme-btn"}
                onClick={() => setThemeMode(opt.value)}
                title={opt.title}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </header>

      <main className="main">
        {tab === "interfaces" ? (
          <section className="panel">
            <div className="panel-head">
              <div>
                <h2>本机网络接口</h2>
                <p className="subtitle">
                  共 {interfaces.length} 条地址记录 · IPv4 {ipv4Count} 条 · IPv6 {ipv6Count} 条
                </p>
              </div>
              <button className="btn secondary" onClick={() => void loadInterfaces()} disabled={loading}>
                {loading ? "刷新中…" : "刷新"}
              </button>
            </div>

            {loadError && <div className="alert error">加载失败：{loadError}</div>}

            {loading ? (
              <div className="empty">正在读取网卡信息…</div>
            ) : interfaces.length === 0 ? (
              <div className="empty">未检测到网络接口</div>
            ) : (
              <div className="card-grid">
                {interfaces.map((iface, idx) => (
                  <div className="iface-card" key={`${iface.name}-${iface.ip}-${idx}`}>
                    <div className="iface-head">
                      <span className="iface-name">{iface.name}</span>
                      <span className={iface.isLoopback ? "badge loopback" : "badge"}>
                        {iface.isLoopback ? "回环" : iface.isIpv6 ? "IPv6" : "IPv4"}
                      </span>
                    </div>
                    <div className="iface-ip">{iface.ip}</div>
                    <dl className="iface-meta">
                      <div>
                        <dt>子网掩码</dt>
                        <dd>{iface.netmask || "—"}</dd>
                      </div>
                      <div>
                        <dt>广播地址</dt>
                        <dd>{iface.broadcast || "—"}</dd>
                      </div>
                    </dl>
                    {!iface.isLoopback && !iface.isIpv6 && (
                      <button className="link-btn" onClick={() => scanFromInterface(iface)}>
                        扫描此网段 →
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        ) : tab === "scanner" ? (
          <ScannerPanel
            interfaces={interfaces}
            scanInput={scanInput}
            setScanInput={setScanInput}
            pendingScan={pendingScan}
            onPendingConsumed={() => setPendingScan(null)}
          />
        ) : tab === "ports" ? (
          <PortScan />
        ) : tab === "tasks" ? (
          <Tasks />
        ) : (
          <Stats />
        )}
      </main>

      <footer className="footer">
        <span>NetScan Client · 基于 Tauri 2</span>
        <span>只读探测，不修改任何网络配置</span>
      </footer>
    </div>
  );
}

function ScannerPanel({
  interfaces,
  scanInput,
  setScanInput,
  pendingScan,
  onPendingConsumed,
}: {
  interfaces: InterfaceInfo[];
  scanInput: string;
  setScanInput: (v: string) => void;
  pendingScan: string | null;
  onPendingConsumed: () => void;
}) {
  const [timeoutMs, setTimeoutMs] = useState(800);
  const [concurrency, setConcurrency] = useState(48);
  const [targets, setTargets] = useState<string[]>([]);
  const [results, setResults] = useState<PingResult[]>([]);
  const [scanned, setScanned] = useState(0);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedIface, setSelectedIface] = useState("");
  const [sortKey, setSortKey] = useState<SortKey | null>(null);
  const [sortDir, setSortDir] = useState<SortDir>("asc");
  const resultRef = useRef<HTMLDivElement>(null);
  const runningRef = useRef(false);

  const ipv4Ifaces = useMemo(
    () => interfaces.filter((i) => !i.isIpv6 && !i.isLoopback),
    [interfaces],
  );

  const startScan = useCallback(
    async (inputArg?: string) => {
      if (runningRef.current) return;
      setError(null);

      const source = (inputArg ?? scanInput).trim();
      let list: string[];
      try {
        list = parseIpRange(source);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        return;
      }

      setTargets(list);
      setResults([]);
      setScanned(0);
      setRunning(true);
      runningRef.current = true;

      try {
        const channel = new Channel<ScanEvent>();
        channel.onmessage = (event) => {
          setScanned(event.scanned);
          if (event.kind === "result" && event.result) {
            setResults((prev) => [...prev, event.result as PingResult]);
          }
        };
        await invoke("scan_ip_addresses", {
          targets: list,
          timeoutMs,
          concurrency,
          onEvent: channel,
        });
      } catch (e) {
        setError(String(e));
      } finally {
        setRunning(false);
        runningRef.current = false;
      }
    },
    [scanInput, timeoutMs, concurrency],
  );

  // 从网卡卡片跳转过来时，自动开始扫描对应网段
  useEffect(() => {
    if (pendingScan) {
      onPendingConsumed();
      void startScan(pendingScan);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingScan]);

  // 选择网卡后，按掩码推算网段并自动扫描
  const handleSelectInterface = (value: string) => {
    setSelectedIface(value);
    if (!value) return;

    const iface = ipv4Ifaces.find((i) => ifaceKey(i) === value);
    if (!iface) return;

    const { cidr, hostCount } = ifaceToCidr(iface.ip, iface.netmask);
    setScanInput(cidr);

    if (hostCount > MAX_HOSTS) {
      setError(
        `该网卡所在网段含 ${hostCount} 个主机，超过单次上限 ${MAX_HOSTS}。已填入 ${cidr}，请手动缩小范围后再扫描。`,
      );
      return;
    }

    void startScan(cidr);
  };

  const toggleSort = (key: SortKey) => {
    if (sortKey !== key) {
      setSortKey(key);
      setSortDir("asc");
      return;
    }
    if (sortDir === "asc") {
      setSortDir("desc");
      return;
    }
    setSortKey(null); // 第三次点击恢复原始顺序
  };

  const sortedResults = useMemo(() => {
    if (!sortKey) return results;
    const dir = sortDir === "asc" ? 1 : -1;
    const arr = [...results];
    arr.sort((a, b) => {
      if (sortKey === "status") {
        return ((a.alive ? 0 : 1) - (b.alive ? 0 : 1)) * dir;
      }
      if (sortKey === "rtt") {
        const av = a.rttMs ?? Number.POSITIVE_INFINITY;
        const bv = b.rttMs ?? Number.POSITIVE_INFINITY;
        if (av === bv) return 0;
        return (av < bv ? -1 : 1) * dir;
      }
      return (ipToInt(a.ip) - ipToInt(b.ip)) * dir;
    });
    return arr;
  }, [results, sortKey, sortDir]);

  const online = useMemo(() => results.filter((r) => r.alive), [results]);
  const progress = targets.length ? Math.round((scanned / targets.length) * 100) : 0;

  const sortArrow = (key: SortKey) => {
    if (sortKey !== key) return "↕";
    return sortDir === "asc" ? "▲" : "▼";
  };

  const exportCsv = () => {
    if (results.length === 0) return;
    const header = "IP,状态,响应时间(ms),TTL\n";
    const rows = sortedResults
      .map((r) => `${r.ip},${r.alive ? "在线" : "离线"},${r.rttMs ?? ""},${r.ttl ?? ""}`)
      .join("\n");
    const blob = new Blob(["\uFEFF" + header + rows], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `scan-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // 仅在未排序且扫描进行中时自动滚动到底部
  useEffect(() => {
    if (running && !sortKey && resultRef.current) {
      resultRef.current.scrollTop = resultRef.current.scrollHeight;
    }
  }, [results, running, sortKey]);

  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h2>IP 段批量探测</h2>
          <p className="subtitle">手动填写 IP 段，或选择网卡自动探测其所在网络</p>
        </div>
      </div>

      <div className="scan-form">
        <div className="field iface-field">
          <label htmlFor="iface">选择网卡</label>
          <select
            id="iface"
            value={selectedIface}
            onChange={(e) => handleSelectInterface(e.target.value)}
            disabled={running || ipv4Ifaces.length === 0}
            title={ipv4Ifaces.length === 0 ? "未检测到可用的 IPv4 网卡" : undefined}
          >
            <option value="">手动填写</option>
            {ipv4Ifaces.map((i) => (
              <option key={ifaceKey(i)} value={ifaceKey(i)}>
                {i.name} · {i.ip}
              </option>
            ))}
          </select>
        </div>

        <div className="field grow">
          <label htmlFor="range">IP 段</label>
          <input
            id="range"
            value={scanInput}
            onChange={(e) => setScanInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !running) void startScan();
            }}
            placeholder="例如 192.168.1.0/24 或 192.168.1.1-254"
            disabled={running}
            spellCheck={false}
          />
          <div className="hint">支持 CIDR、起止范围、通配符 *、逗号分隔列表</div>
        </div>

        <div className="field">
          <label htmlFor="timeout">超时 (ms)</label>
          <input
            id="timeout"
            type="number"
            min={100}
            max={5000}
            step={100}
            value={timeoutMs}
            onChange={(e) => setTimeoutMs(Math.max(100, Math.min(5000, Number(e.target.value))))}
            disabled={running}
          />
        </div>

        <div className="field">
          <label htmlFor="concurrency">并发数</label>
          <input
            id="concurrency"
            type="number"
            min={1}
            max={256}
            value={concurrency}
            onChange={(e) => setConcurrency(Math.max(1, Math.min(256, Number(e.target.value))))}
            disabled={running}
          />
        </div>

        <button className="btn primary" onClick={() => void startScan()} disabled={running}>
          {running ? "扫描中…" : "开始扫描"}
        </button>
      </div>

      {error && <div className="alert error">{error}</div>}

      {targets.length > 0 && (
        <>
          <div className="progress-wrap">
            <div className="progress-bar">
              <div className="progress-fill" style={{ width: `${progress}%` }} />
            </div>
            <span className="progress-text">
              {scanned} / {targets.length} ({progress}%)
            </span>
          </div>

          <div className="stats">
            <div className="stat">
              <span className="stat-label">在线主机</span>
              <strong className="stat-value online">{online.length}</strong>
            </div>
            <div className="stat">
              <span className="stat-label">已探测</span>
              <strong className="stat-value">{scanned}</strong>
            </div>
            <div className="stat">
              <span className="stat-label">总数</span>
              <strong className="stat-value">{targets.length}</strong>
            </div>
            <button className="btn secondary small" onClick={exportCsv} disabled={results.length === 0}>
              导出 CSV
            </button>
          </div>

          <div className="result-list" ref={resultRef}>
            <table>
              <thead>
                <tr>
                  <th className="sortable" onClick={() => toggleSort("ip")}>
                    IP 地址 <span className="sort-arrow">{sortArrow("ip")}</span>
                  </th>
                  <th className="sortable" onClick={() => toggleSort("status")}>
                    状态 <span className="sort-arrow">{sortArrow("status")}</span>
                  </th>
                  <th className="sortable" onClick={() => toggleSort("rtt")}>
                    响应时间 <span className="sort-arrow">{sortArrow("rtt")}</span>
                  </th>
                  <th>TTL</th>
                </tr>
              </thead>
              <tbody>
                {sortedResults.map((r, idx) => (
                  <tr key={`${r.ip}-${idx}`} className={r.alive ? "row-online" : ""}>
                    <td className="mono">{r.ip}</td>
                    <td>
                      <span className={r.alive ? "status online" : "status offline"}>
                        {r.alive ? "在线" : "离线"}
                      </span>
                    </td>
                    <td className="mono">{r.rttMs !== null ? `${r.rttMs.toFixed(1)} ms` : "—"}</td>
                    <td className="mono">{r.ttl ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {results.length === 0 && <div className="empty">等待探测结果…</div>}
          </div>
        </>
      )}
    </section>
  );
}

export default App;
