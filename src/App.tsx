import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { MAX_HOSTS, ifaceToCidr, ipToInt, parseIpRange } from "./ipRange";
import PortScan from "./PortScan";
import SettingsPanel from "./SettingsPanel";
import Stats from "./Stats";
import Tasks from "./Tasks";
import { useSettings } from "./settings";
import type { InterfaceInfo, PingResult, ScanEvent } from "./types";

type Tab = "interfaces" | "scanner" | "ports" | "tasks" | "stats" | "settings";
type SortKey = "ip" | "status" | "rtt";
type SortDir = "asc" | "desc";

const ifaceKey = (i: InterfaceInfo) => `${i.name}|${i.ip}`;

function App() {
  const { t, setCloseBehavior } = useSettings();
  const [tab, setTab] = useState<Tab>("interfaces");
  const [interfaces, setInterfaces] = useState<InterfaceInfo[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [scanInput, setScanInput] = useState("");
  const [pendingScan, setPendingScan] = useState<string | null>(null);
  const [showCloseDialog, setShowCloseDialog] = useState(false);

  // 用户点击窗口关闭按钮时，由 Rust 侧发事件，前端弹窗询问
  useEffect(() => {
    let alive = true;
    let unlisten: (() => void) | undefined;
    void listen("close-requested", () => setShowCloseDialog(true)).then((u) => {
      if (alive) unlisten = u;
      else u();
    });
    return () => {
      alive = false;
      unlisten?.();
    };
  }, []);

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

  const ipv4Count = interfaces.filter((i) => !i.isIpv6).length;
  const ipv6Count = interfaces.filter((i) => i.isIpv6).length;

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
            <h1>{t("app.name")}</h1>
            <p>{t("app.subtitle")}</p>
          </div>
        </div>
        <nav className="tabs">
          <button
            className={tab === "interfaces" ? "tab active" : "tab"}
            onClick={() => setTab("interfaces")}
          >
            {t("tab.interfaces")}
          </button>
          <button
            className={tab === "scanner" ? "tab active" : "tab"}
            onClick={() => setTab("scanner")}
          >
            {t("tab.scanner")}
          </button>
          <button
            className={tab === "ports" ? "tab active" : "tab"}
            onClick={() => setTab("ports")}
          >
            {t("tab.ports")}
          </button>
          <button
            className={tab === "tasks" ? "tab active" : "tab"}
            onClick={() => setTab("tasks")}
          >
            {t("tab.tasks")}
          </button>
          <button
            className={tab === "stats" ? "tab active" : "tab"}
            onClick={() => setTab("stats")}
          >
            {t("tab.stats")}
          </button>
          <button
            className={tab === "settings" ? "tab active" : "tab"}
            onClick={() => setTab("settings")}
          >
            {t("tab.settings")}
          </button>
        </nav>
      </header>

      <main className="main">
        {tab === "interfaces" && (
          <section className="panel">
            <div className="panel-head">
              <div>
                <h2>{t("iface.title")}</h2>
                <p className="subtitle">
                  {t("iface.subtitle")} · IPv4 {ipv4Count} · IPv6 {ipv6Count}
                </p>
              </div>
              <button className="btn secondary" onClick={() => void loadInterfaces()} disabled={loading}>
                {loading ? t("common.running") : t("common.refresh")}
              </button>
            </div>

            {loadError && (
              <div className="alert error">
                {t("common.loadFailed")}: {loadError}
              </div>
            )}

            {loading ? (
              <div className="empty">{t("common.waiting")}</div>
            ) : interfaces.length === 0 ? (
              <div className="empty">{t("iface.none")}</div>
            ) : (
              <div className="card-grid">
                {interfaces.map((iface, idx) => (
                  <div className="iface-card" key={`${iface.name}-${iface.ip}-${idx}`}>
                    <div className="iface-head">
                      <span className="iface-name">{iface.name}</span>
                      <span className={iface.isLoopback ? "badge loopback" : "badge"}>
                        {iface.isLoopback ? t("iface.loopback") : iface.isIpv6 ? "IPv6" : "IPv4"}
                      </span>
                    </div>
                    <div className="iface-ip">{iface.ip}</div>
                    <dl className="iface-meta">
                      <div>
                        <dt>{t("iface.mask")}</dt>
                        <dd>{iface.netmask || "—"}</dd>
                      </div>
                      <div>
                        <dt>{t("iface.broadcast")}</dt>
                        <dd>{iface.broadcast || "—"}</dd>
                      </div>
                    </dl>
                    {!iface.isLoopback && !iface.isIpv6 && (
                      <button className="link-btn" onClick={() => scanFromInterface(iface)}>
                        {t("iface.scanSubnet")}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {tab === "scanner" && (
          <ScannerPanel
            interfaces={interfaces}
            scanInput={scanInput}
            setScanInput={setScanInput}
            pendingScan={pendingScan}
            onPendingConsumed={() => setPendingScan(null)}
          />
        )}

        {tab === "ports" && <PortScan />}
        {tab === "tasks" && <Tasks />}
        {tab === "stats" && <Stats />}
        {tab === "settings" && <SettingsPanel />}
      </main>

      <footer className="footer">
        <span>NetScan Client · Tauri 2</span>
        <span>{t("settings.trayHint")}</span>
      </footer>

      {showCloseDialog && (
        <div className="modal-mask">
          <div className="modal">
            <h3>{t("close.title")}</h3>
            <p className="modal-desc">{t("close.desc")}</p>
            <div className="modal-actions">
              <button className="btn secondary" onClick={() => setShowCloseDialog(false)}>
                {t("close.cancel")}
              </button>
              <button
                className="btn secondary"
                onClick={() => {
                  setShowCloseDialog(false);
                  void invoke("hide_main_window");
                }}
              >
                {t("close.minimizeOnce")}
              </button>
              <button
                className="btn secondary"
                onClick={() => {
                  setShowCloseDialog(false);
                  setCloseBehavior("minimize");
                  void invoke("hide_main_window");
                }}
              >
                {t("close.minimizeAlways")}
              </button>
              <button className="btn primary" onClick={() => void invoke("quit_app")}>
                {t("close.quit")}
              </button>
            </div>
          </div>
        </div>
      )}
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
  const { t } = useSettings();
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

  useEffect(() => {
    if (pendingScan) {
      onPendingConsumed();
      void startScan(pendingScan);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingScan]);

  const handleSelectInterface = (value: string) => {
    setSelectedIface(value);
    if (!value) return;

    const iface = ipv4Ifaces.find((i) => ifaceKey(i) === value);
    if (!iface) return;

    const { cidr, hostCount } = ifaceToCidr(iface.ip, iface.netmask);
    setScanInput(cidr);

    if (hostCount > MAX_HOSTS) {
      setError(`${cidr}: ${hostCount} > ${MAX_HOSTS}`);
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
    setSortKey(null);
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
    const header = "IP,Status,RTT(ms),TTL\n";
    const rows = sortedResults
      .map((r) => `${r.ip},${r.alive ? "online" : "offline"},${r.rttMs ?? ""},${r.ttl ?? ""}`)
      .join("\n");
    const blob = new Blob(["\uFEFF" + header + rows], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `scan-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  useEffect(() => {
    if (running && !sortKey && resultRef.current) {
      resultRef.current.scrollTop = resultRef.current.scrollHeight;
    }
  }, [results, running, sortKey]);

  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h2>{t("scan.title")}</h2>
          <p className="subtitle">{t("scan.subtitle")}</p>
        </div>
      </div>

      <div className="scan-form">
        <div className="field iface-field">
          <label htmlFor="iface">{t("scan.selectIface")}</label>
          <select
            id="iface"
            value={selectedIface}
            onChange={(e) => handleSelectInterface(e.target.value)}
            disabled={running || ipv4Ifaces.length === 0}
          >
            <option value="">{t("scan.manual")}</option>
            {ipv4Ifaces.map((i) => (
              <option key={ifaceKey(i)} value={ifaceKey(i)}>
                {i.name} · {i.ip}
              </option>
            ))}
          </select>
        </div>

        <div className="field grow">
          <label htmlFor="range">{t("common.target")}</label>
          <input
            id="range"
            value={scanInput}
            onChange={(e) => setScanInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !running) void startScan();
            }}
            placeholder="192.168.1.0/24"
            disabled={running}
            spellCheck={false}
          />
          <div className="hint">{t("scan.hint")}</div>
        </div>

        <div className="field">
          <label htmlFor="timeout">{t("common.timeout")}</label>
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
          <label htmlFor="concurrency">{t("common.concurrency")}</label>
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
          {running ? t("common.running") : t("common.start")}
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
              <span className="stat-label">{t("common.online")}</span>
              <strong className="stat-value online">{online.length}</strong>
            </div>
            <div className="stat">
              <span className="stat-label">{t("common.scanned")}</span>
              <strong className="stat-value">{scanned}</strong>
            </div>
            <div className="stat">
              <span className="stat-label">{t("common.total")}</span>
              <strong className="stat-value">{targets.length}</strong>
            </div>
            <button className="btn secondary small" onClick={exportCsv} disabled={results.length === 0}>
              {t("common.export")}
            </button>
          </div>

          <div className="result-list" ref={resultRef}>
            <table>
              <thead>
                <tr>
                  <th className="sortable" onClick={() => toggleSort("ip")}>
                    IP <span className="sort-arrow">{sortArrow("ip")}</span>
                  </th>
                  <th className="sortable" onClick={() => toggleSort("status")}>
                    {t("common.status")} <span className="sort-arrow">{sortArrow("status")}</span>
                  </th>
                  <th className="sortable" onClick={() => toggleSort("rtt")}>
                    {t("common.latency")} <span className="sort-arrow">{sortArrow("rtt")}</span>
                  </th>
                  <th>{t("common.ttl")}</th>
                </tr>
              </thead>
              <tbody>
                {sortedResults.map((r, idx) => (
                  <tr key={`${r.ip}-${idx}`} className={r.alive ? "row-online" : ""}>
                    <td className="mono">{r.ip}</td>
                    <td>
                      <span className={r.alive ? "status online" : "status offline"}>
                        {r.alive ? t("common.online") : t("common.offline")}
                      </span>
                    </td>
                    <td className="mono">{r.rttMs !== null ? `${r.rttMs.toFixed(1)} ms` : "—"}</td>
                    <td className="mono">{r.ttl ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {results.length === 0 && <div className="empty">{t("common.waiting")}</div>}
          </div>
        </>
      )}
    </section>
  );
}

export default App;
