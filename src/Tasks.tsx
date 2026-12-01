import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { ScanTask } from "./types";

export default function Tasks() {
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

  // 定时任务在后台执行完成后刷新列表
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
      setError("请填写任务名称");
      return;
    }
    if (!target.trim()) {
      setError("请填写扫描目标");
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
      setNotice("任务已创建");
      await load();
    } catch (e) {
      setError(String(e));
    } finally {
      setCreating(false);
    }
  };

  const toggle = async (t: ScanTask) => {
    try {
      await invoke("set_task_enabled", { id: t.id, enabled: !t.enabled });
      await load();
    } catch (e) {
      setError(String(e));
    }
  };

  const remove = async (t: ScanTask) => {
    if (!window.confirm(`确定删除任务「${t.name}」？其历史记录也会一并删除。`)) return;
    try {
      await invoke("delete_task", { id: t.id });
      await load();
    } catch (e) {
      setError(String(e));
    }
  };

  const runNow = async (t: ScanTask) => {
    setBusyId(t.id);
    setError(null);
    setNotice(null);
    try {
      await invoke("run_task_now", { id: t.id });
      setNotice(`「${t.name}」执行完成`);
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
          <h2>定时任务</h2>
          <p className="subtitle">
            应用运行期间，每天到设定时间自动扫描并把结果写入本地数据库
          </p>
        </div>
      </div>

      <div className="scan-form">
        <div className="field">
          <label htmlFor="t-name">任务名称</label>
          <input
            id="t-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="如 办公网巡检"
            disabled={creating}
          />
        </div>
        <div className="field grow">
          <label htmlFor="t-target">扫描目标</label>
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
          <label htmlFor="t-time">每天执行</label>
          <input
            id="t-time"
            type="time"
            value={dailyTime}
            onChange={(e) => setDailyTime(e.target.value)}
            disabled={creating}
          />
        </div>
        <div className="field">
          <label htmlFor="t-timeout">超时 (ms)</label>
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
          <label htmlFor="t-conc">并发</label>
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
          {creating ? "创建中…" : "创建任务"}
        </button>
      </div>

      {error && <div className="alert error">{error}</div>}
      {notice && <div className="alert success">{notice}</div>}

      <div className="result-list task-list">
        <table>
          <thead>
            <tr>
              <th>任务</th>
              <th>目标</th>
              <th>执行时间</th>
              <th>状态</th>
              <th>上次执行</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {tasks.map((t) => (
              <tr key={t.id}>
                <td>{t.name}</td>
                <td className="mono">{t.target}</td>
                <td className="mono">{t.dailyTime}</td>
                <td>
                  <span className={t.enabled ? "status online" : "status offline"}>
                    {t.enabled ? "启用" : "停用"}
                  </span>
                </td>
                <td className="mono">{t.lastRunAt ?? "—"}</td>
                <td className="row-actions">
                  <button
                    className="link-btn"
                    onClick={() => void runNow(t)}
                    disabled={busyId === t.id}
                  >
                    {busyId === t.id ? "执行中…" : "立即执行"}
                  </button>
                  <button className="link-btn" onClick={() => void toggle(t)}>
                    {t.enabled ? "停用" : "启用"}
                  </button>
                  <button className="link-btn danger" onClick={() => void remove(t)}>
                    删除
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {tasks.length === 0 && <div className="empty">还没有任务，先在上方创建一个</div>}
      </div>

      <p className="hint" style={{ marginTop: 12 }}>
        提示：定时任务依赖应用保持运行；若关闭应用，当天未到执行时间的任务会在下次启动后补执行。
      </p>
    </section>
  );
}
