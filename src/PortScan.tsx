import { useEffect, useMemo, useRef, useState } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import { ipToInt, parseIpRange } from "./ipRange";
import { PORT_PRESETS, parsePorts } from "./portRange";
import { useSettings } from "./settings";

export interface PortResult {
  ip: string;
  port: number;
  state: "open" | "closed" | "filtered";
  latencyMs: number | null;
}

interface PortScanEvent {
  kind: "result" | "done";
  scanned: number;
  total: number;
  result: PortResult | null;
}

type SortKey = "ip" | "port" | "state";
type SortDir = "asc" | "desc";

const STATE_ORDER: Record<PortResult["state"], number> = {
  open: 0,
  closed: 1,
  filtered: 2,
};

const MAX_ROWS = 2000;

export default function PortScan() {
  const { t } = useSettings();
  const [targetInput, setTargetInput] = useState("");
  const [portInput, setPortInput] = useState("22,80,443");
  const [timeoutMs, setTimeoutMs] = useState(1500);
  const [concurrency, setConcurrency] = useState(128);
  const [results, setResults] = useState<PortResult[]>([]);
  const [total, setTotal] = useState(0);
  const [scanned, setScanned] = useState(0);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sortKey, setSortKey] = useState<SortKey | null>(null);
  const [sortDir, setSortDir] = useState<SortDir>("asc");
  const runningRef = useRef(false);
  const listRef = useRef<HTMLDivElement>(null);

  const stateLabel = (s: PortResult["state"]) =>
    s === "open" ? t("ports.open") : s === "closed" ? t("ports.closed") : t("ports.filtered");

  const startScan = async () => {
    if (runningRef.current) return;
    setError(null);

    let targets: string[];
    let ports: number[];
    try {
      targets = parseIpRange(targetInput);
      ports = parsePorts(portInput);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return;
    }

    setResults([]);
    setScanned(0);
    setTotal(targets.length * ports.length);
    setRunning(true);
    runningRef.current = true;

    try {
      const channel = new Channel<PortScanEvent>();
      channel.onmessage = (event) => {
        setScanned(event.scanned);
        if (event.kind === "result" && event.result) {
          setResults((prev) => [...prev, event.result as PortResult]);
        }
      };
      await invoke("scan_ports", {
        targets,
        ports,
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

  const sorted = useMemo(() => {
    if (!sortKey) return results;
    const dir = sortDir === "asc" ? 1 : -1;
    const arr = [...results];
    arr.sort((a, b) => {
      if (sortKey === "ip") {
        const d = ipToInt(a.ip) - ipToInt(b.ip);
        return (d !== 0 ? d : a.port - b.port) * dir;
      }
      if (sortKey === "port") {
        return (a.port - b.port) * dir;
      }
      const d = STATE_ORDER[a.state] - STATE_ORDER[b.state];
      return (d !== 0 ? d : a.port - b.port) * dir;
    });
    return arr;
  }, [results, sortKey, sortDir]);

  const openCount = useMemo(() => results.filter((r) => r.state === "open").length, [results]);
  const progress = total ? Math.round((scanned / total) * 100) : 0;
  const shown = sorted.slice(0, MAX_ROWS);

  const sortArrow = (key: SortKey) => {
    if (sortKey !== key) return "↕";
    return sortDir === "asc" ? "▲" : "▼";
  };

  const exportCsv = () => {
    if (results.length === 0) return;
    const header = "IP,Port,State,Latency(ms)\n";
    const rows = sorted
      .map(
        (r) =>
          `${r.ip},${r.port},${r.state},${r.latencyMs !== null ? r.latencyMs.toFixed(1) : ""}`,
      )
      .join("\n");
    const blob = new Blob(["\uFEFF" + header + rows], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `ports-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  useEffect(() => {
    if (running && !sortKey && listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [results, running, sortKey]);

  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h2>{t("ports.title")}</h2>
          <p className="subtitle">{t("ports.subtitle")}</p>
        </div>
      </div>

      <div className="scan-form">
        <div className="field grow">
          <label htmlFor="port-target">{t("common.target")}</label>
          <input
            id="port-target"
            value={targetInput}
            onChange={(e) => setTargetInput(e.target.value)}
            placeholder="192.168.1.10 / 192.168.1.0/24"
            disabled={running}
            spellCheck={false}
          />
          <div className="hint">{t("scan.hint")}</div>
        </div>

        <div className="field grow">
          <label htmlFor="port-input">{t("common.ports")}</label>
          <input
            id="port-input"
            value={portInput}
            onChange={(e) => setPortInput(e.target.value)}
            placeholder="22,80,443,8000-8100"
            disabled={running}
            spellCheck={false}
          />
          <div className="port-presets">
            {PORT_PRESETS.map((p) => (
              <button
                key={p.key}
                type="button"
                className="preset-btn"
                disabled={running}
                onClick={() => setPortInput(p.value)}
              >
                {t(p.key)}
              </button>
            ))}
          </div>
        </div>

        <div className="field">
          <label htmlFor="port-timeout">{t("common.timeout")}</label>
          <input
            id="port-timeout"
            type="number"
            min={200}
            max={10000}
            step={100}
            value={timeoutMs}
            onChange={(e) => setTimeoutMs(Math.max(200, Math.min(10000, Number(e.target.value))))}
            disabled={running}
          />
        </div>

        <div className="field">
          <label htmlFor="port-concurrency">{t("common.concurrency")}</label>
          <input
            id="port-concurrency"
            type="number"
            min={1}
            max={512}
            value={concurrency}
            onChange={(e) => setConcurrency(Math.max(1, Math.min(512, Number(e.target.value))))}
            disabled={running}
          />
        </div>

        <button className="btn primary" onClick={() => void startScan()} disabled={running}>
          {running ? t("common.running") : t("common.start")}
        </button>
      </div>

      {error && <div className="alert error">{error}</div>}

      {total > 0 && (
        <>
          <div className="progress-wrap">
            <div className="progress-bar">
              <div className="progress-fill" style={{ width: `${progress}%` }} />
            </div>
            <span className="progress-text">
              {scanned} / {total} ({progress}%)
            </span>
          </div>

          <div className="stats">
            <div className="stat">
              <span className="stat-label">{t("ports.open")}</span>
              <strong className="stat-value online">{openCount}</strong>
            </div>
            <div className="stat">
              <span className="stat-label">{t("common.scanned")}</span>
              <strong className="stat-value">{scanned}</strong>
            </div>
            <div className="stat">
              <span className="stat-label">{t("common.total")}</span>
              <strong className="stat-value">{total}</strong>
            </div>
            <button className="btn secondary small" onClick={exportCsv} disabled={results.length === 0}>
              {t("common.export")}
            </button>
          </div>

          <div className="result-list" ref={listRef}>
            <table>
              <thead>
                <tr>
                  <th className="sortable" onClick={() => toggleSort("ip")}>
                    IP <span className="sort-arrow">{sortArrow("ip")}</span>
                  </th>
                  <th className="sortable" onClick={() => toggleSort("port")}>
                    {t("common.ports")} <span className="sort-arrow">{sortArrow("port")}</span>
                  </th>
                  <th className="sortable" onClick={() => toggleSort("state")}>
                    {t("common.status")} <span className="sort-arrow">{sortArrow("state")}</span>
                  </th>
                  <th>{t("common.latency")}</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r, idx) => (
                  <tr key={`${r.ip}-${r.port}-${idx}`} className={r.state === "open" ? "row-online" : ""}>
                    <td className="mono">{r.ip}</td>
                    <td className="mono">{r.port}</td>
                    <td>
                      <span className={`status port-${r.state}`}>{stateLabel(r.state)}</span>
                    </td>
                    <td className="mono">
                      {r.latencyMs !== null ? `${r.latencyMs.toFixed(1)} ms` : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {results.length === 0 && <div className="empty">{t("common.waiting")}</div>}
            {sorted.length > MAX_ROWS && (
              <div className="empty">
                {sorted.length} / {MAX_ROWS} · {t("common.export")}
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}
