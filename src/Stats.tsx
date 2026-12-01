import { useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useSettings } from "./settings";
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
  const { t } = useSettings();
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
          <h2>{t("stats.title")}</h2>
          <p className="subtitle">{t("stats.subtitle")}</p>
        </div>
        <button className="btn secondary" onClick={() => void refresh()} disabled={loading}>
          {loading ? t("common.running") : t("common.refresh")}
        </button>
      </div>

      <div className="scan-form">
        <div className="field">
          <label htmlFor="s-from">{t("stats.from")}</label>
          <input id="s-from" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="s-to">{t("stats.to")}</label>
          <input id="s-to" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
        </div>
        <div className="field grow">
          <label htmlFor="s-task">{t("stats.taskFilter")}</label>
          <select id="s-task" value={taskId} onChange={(e) => setTaskId(e.target.value)}>
            <option value="">{t("common.all")}</option>
            {tasks.map((task) => (
              <option key={task.id} value={task.id}>
                {task.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field quick-range">
          <label>{t("stats.today")}</label>
          <div className="port-presets">
            <button
              type="button"
              className="preset-btn"
              onClick={() => {
                setFrom(daysAgo(6));
                setTo(ymd(new Date()));
              }}
            >
              {t("stats.last7")}
            </button>
            <button
              type="button"
              className="preset-btn"
              onClick={() => {
                setFrom(daysAgo(29));
                setTo(ymd(new Date()));
              }}
            >
              {t("stats.last30")}
            </button>
            <button
              type="button"
              className="preset-btn"
              onClick={() => {
                setFrom(daysAgo(0));
                setTo(ymd(new Date()));
              }}
            >
              {t("stats.today")}
            </button>
          </div>
        </div>
      </div>

      {error && <div className="alert error">{error}</div>}

      <h3 className="section-title">{t("stats.rank")}</h3>
      <div className="result-list">
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>IP</th>
              <th>{t("stats.onlineTimes")}</th>
              <th>{t("stats.totalRuns")}</th>
              <th>{t("stats.rate")}</th>
              <th>{t("stats.lastSeen")}</th>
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
        {ranks.length === 0 && <div className="empty">{t("stats.noData")}</div>}
      </div>

      <h3 className="section-title">{t("stats.runs")}</h3>
      <div className="result-list">
        <table>
          <thead>
            <tr>
              <th>{t("stats.startedAt")}</th>
              <th>{t("stats.task")}</th>
              <th>{t("common.total")}</th>
              <th>{t("common.online")}</th>
              <th>{t("stats.rate")}</th>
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
        {runs.length === 0 && <div className="empty">{t("stats.noData")}</div>}
      </div>
    </section>
  );
}
