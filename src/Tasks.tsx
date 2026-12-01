import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useSettings } from "./settings";
import type { ScanTask } from "./types";

export default function Tasks() {
  const { t } = useSettings();
  const [tasks, setTasks] = useState<ScanTask[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);

  const [name, setName] = useState("");
  const [target, setTarget] = useState("");
  const [dailyTime, setDailyTime] = useState("09:00");
  const [timeoutMs, setTimeoutMs] = useState(800);
  const [concurrency, setConcurrency] = useState(48);

  const load = useCallback(async () => {
    try {
      setTasks(await invoke<ScanTask[]>("list_tasks"));
      setError(null);
    } catch (e) {
      setError(String(e));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    let alive = true;
    let unlisten: (() => void) | undefined;
    void listen("task-finished", () => {
      void load();
    }).then((u) => {
      if (alive) unlisten = u;
      else u();
    });
    return () => {
      alive = false;
      unlisten?.();
    };
  }, [load]);

  const createTask = async () => {
    setError(null);
    setNotice(null);
    if (!name.trim()) {
      setError(t("tasks.name"));
      return;
    }
    if (!target.trim()) {
      setError(t("common.target"));
      return;
    }
    setCreating(true);
    try {
      await invoke("create_task", {
        name: name.trim(),
        targetExpr: target.trim(),
        timeoutMs,
        concurrency,
        dailyTime,
      });
      setName("");
      setTarget("");
      setNotice(t("tasks.created"));
      await load();
    } catch (e) {
      setError(String(e));
    } finally {
      setCreating(false);
    }
  };

  const toggle = async (task: ScanTask) => {
    try {
      await invoke("set_task_enabled", { id: task.id, enabled: !task.enabled });
      await load();
    } catch (e) {
      setError(String(e));
    }
  };

  const remove = async (task: ScanTask) => {
    if (!window.confirm(`${t("tasks.delete")}: ${task.name}?`)) return;
    try {
      await invoke("delete_task", { id: task.id });
      await load();
    } catch (e) {
      setError(String(e));
    }
  };

  const runNow = async (task: ScanTask) => {
    setBusyId(task.id);
    setError(null);
    setNotice(null);
    try {
      await invoke("run_task_now", { id: task.id });
      setNotice(`${task.name} · ${t("tasks.runNow")}`);
      await load();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h2>{t("tasks.title")}</h2>
          <p className="subtitle">{t("tasks.subtitle")}</p>
        </div>
      </div>

      <div className="scan-form">
        <div className="field">
          <label htmlFor="t-name">{t("tasks.name")}</label>
          <input
            id="t-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="LAN daily check"
            disabled={creating}
          />
        </div>
        <div className="field grow">
          <label htmlFor="t-target">{t("common.target")}</label>
          <input
            id="t-target"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            placeholder="192.168.1.0/24"
            disabled={creating}
            spellCheck={false}
          />
        </div>
        <div className="field">
          <label htmlFor="t-time">{t("tasks.time")}</label>
          <input
            id="t-time"
            type="time"
            value={dailyTime}
            onChange={(e) => setDailyTime(e.target.value)}
            disabled={creating}
          />
        </div>
        <div className="field">
          <label htmlFor="t-timeout">{t("common.timeout")}</label>
          <input
            id="t-timeout"
            type="number"
            min={100}
            max={10000}
            step={100}
            value={timeoutMs}
            onChange={(e) => setTimeoutMs(Math.max(100, Math.min(10000, Number(e.target.value))))}
            disabled={creating}
          />
        </div>
        <div className="field">
          <label htmlFor="t-conc">{t("common.concurrency")}</label>
          <input
            id="t-conc"
            type="number"
            min={1}
            max={256}
            value={concurrency}
            onChange={(e) => setConcurrency(Math.max(1, Math.min(256, Number(e.target.value))))}
            disabled={creating}
          />
        </div>
        <button className="btn primary" onClick={() => void createTask()} disabled={creating}>
          {creating ? t("common.running") : t("tasks.create")}
        </button>
      </div>

      {error && <div className="alert error">{error}</div>}
      {notice && <div className="alert success">{notice}</div>}

      <div className="result-list task-list">
        <table>
          <thead>
            <tr>
              <th>{t("tasks.name")}</th>
              <th>{t("common.target")}</th>
              <th>{t("tasks.time")}</th>
              <th>{t("common.status")}</th>
              <th>{t("tasks.lastRun")}</th>
              <th>{t("tasks.actions")}</th>
            </tr>
          </thead>
          <tbody>
            {tasks.map((task) => (
              <tr key={task.id}>
                <td>{task.name}</td>
                <td className="mono">{task.target}</td>
                <td className="mono">{task.dailyTime}</td>
                <td>
                  <span className={task.enabled ? "status online" : "status offline"}>
                    {task.enabled ? t("tasks.enable") : t("tasks.disable")}
                  </span>
                </td>
                <td className="mono">{task.lastRunAt ?? "—"}</td>
                <td className="row-actions">
                  <button
                    className="link-btn"
                    onClick={() => void runNow(task)}
                    disabled={busyId === task.id}
                  >
                    {busyId === task.id ? t("common.running") : t("tasks.runNow")}
                  </button>
                  <button className="link-btn" onClick={() => void toggle(task)}>
                    {task.enabled ? t("tasks.disable") : t("tasks.enable")}
                  </button>
                  <button className="link-btn danger" onClick={() => void remove(task)}>
                    {t("tasks.delete")}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {tasks.length === 0 && <div className="empty">{t("tasks.empty")}</div>}
      </div>

      <p className="hint" style={{ marginTop: 12 }}>
        {t("tasks.hint")}
      </p>
    </section>
  );
}
