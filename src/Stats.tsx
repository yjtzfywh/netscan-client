import { useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { IpRank, RunSummary, ScanTask } from "./types";

function ymd(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function daysAgo(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return ymd(d);
}

export default function Stats() {
  const [tasks, setTasks] = useState<ScanTask[]>([]);
  const [from, setFrom] = useState(daysAgo(6));
  const [to, setTo] = useState(ymd(new Date()));
  const [taskId, setTaskId] = useState<string>("");
  const [ranks, setRanks] = useState<IpRank[]>([]);
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    void invoke<ScanTask[]>("list_tasks")
      .then(setTasks)
      .catch((e) => setError(String(e)));
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const fromStr = `${from} 00:00:00`;
      const toStr = `${to} 23:59:59`;
      const tid = taskId === "" ? null : Number(taskId);
      const [r, h] = await Promise.all([
        invoke<IpRank[]>("rank_ips", { from: fromStr, to: toStr, taskId: tid }),
        invoke<RunSummary[]>("query_runs", { from: fromStr, to: toStr, taskId: tid }),
      ]);
      setRanks(r);
      setRuns(h);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, [from, to, taskId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const maxOnline = useMemo(
    () => ranks.reduce((m, r) => Math.max(m, r.onlineTimes), 0),
    [ranks],
  );

  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h2>历史统计</h2>
          <p className="subtitle">按时间范围汇总各 IP 的在线次数，用于识别长期在线与偶发在线设备</p>
        </div>
        <button className="btn secondary" onClick={() => void refresh()} disabled={loading}>
          {loading ? "查询中…" : "刷新"}
        </button>
      </div>

      <div className="scan-form">
        <div className="field">
          <label htmlFor="s-from">起始日期</label>
          <input id="s-from" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="s-to">结束日期</label>
          <input id="s-to" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
        </div>
        <div className="field grow">
          <label htmlFor="s-task">任务筛选</label>
          <select id="s-task" value={taskId} onChange={(e) => setTaskId(e.target.value)}>
            <option value="">全部任务</option>
            {tasks.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field quick-range">
          <label>快捷范围</label>
          <div className="port-presets">
            <button type="button" className="preset-btn" onClick={() => { setFrom(daysAgo(6)); setTo(ymd(new Date())); }}>
              近 7 天
            </button>
            <button type="button" className="preset-btn" onClick={() => { setFrom(daysAgo(29)); setTo(ymd(new Date())); }}>
              近 30 天
            </button>
            <button type="button" className="preset-btn" onClick={() => { setFrom(daysAgo(0)); setTo(ymd(new Date())); }}>
              今天
            </button>
          </div>
        </div>
      </div>

      {error && <div className="alert error">{error}</div>}

      <h3 className="section-title">在线次数排行（Top {Math.min(ranks.length, 200)}）</h3>
      <div className="result-list">
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>IP 地址</th>
              <th>在线次数</th>
              <th>探测次数</th>
              <th>在线率</th>
              <th>最后在线</th>
            </tr>
          </thead>
          <tbody>
            {ranks.map((r, i) => {
              const rate = r.totalRuns > 0 ? (r.onlineTimes / r.totalRuns) * 100 : 0;
              return (
                <tr key={r.ip} className={r.onlineTimes === maxOnline && maxOnline > 0 ? "row-online" : ""}>
                  <td className="mono">{i + 1}</td>
                  <td className="mono">{r.ip}</td>
                  <td className="mono">{r.onlineTimes}</td>
                  <td className="mono">{r.totalRuns}</td>
                  <td>
                    <div className="rate-bar">
                      <div className="rate-fill" style={{ width: `${rate.toFixed(0)}%` }} />
                    </div>
                    <span className="rate-text">{rate.toFixed(0)}%</span>
                  </td>
                  <td className="mono">{r.lastSeen ?? "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {ranks.length === 0 && <div className="empty">该时间段内没有记录</div>}
      </div>

      <h3 className="section-title">执行记录</h3>
      <div className="result-list">
        <table>
          <thead>
            <tr>
              <th>开始时间</th>
              <th>任务</th>
              <th>探测总数</th>
              <th>在线数</th>
              <th>在线率</th>
            </tr>
          </thead>
          <tbody>
            {runs.map((r) => {
              const rate = r.total > 0 ? (r.online / r.total) * 100 : 0;
              return (
                <tr key={r.id}>
                  <td className="mono">{r.startedAt}</td>
                  <td>{r.taskName}</td>
                  <td className="mono">{r.total}</td>
                  <td className="mono">{r.online}</td>
                  <td className="mono">{rate.toFixed(0)}%</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {runs.length === 0 && <div className="empty">该时间段内没有执行记录</div>}
      </div>
    </section>
  );
}
