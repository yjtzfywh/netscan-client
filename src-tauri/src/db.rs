use rusqlite::{params, Connection};
use serde::Serialize;
use std::path::Path;
use std::sync::Mutex;

/// 全局数据库状态，由 Tauri 托管
pub struct DbState(pub Mutex<Connection>);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: i64,
    pub name: String,
    pub target: String,
    pub timeout_ms: i64,
    pub concurrency: i64,
    pub daily_time: String,
    pub enabled: bool,
    pub last_run_at: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunSummary {
    pub id: i64,
    pub task_id: i64,
    pub task_name: String,
    pub started_at: String,
    pub total: i64,
    pub online: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IpRank {
    pub ip: String,
    pub online_times: i64,
    pub total_runs: i64,
    pub last_seen: Option<String>,
}

/// 打开数据库并建表
pub fn open(path: &Path) -> rusqlite::Result<Connection> {
    let conn = Connection::open(path)?;
    init_schema(&conn)?;
    Ok(conn)
}

/// 建表（测试用内存库时也可单独调用）
pub fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        r#"
        PRAGMA journal_mode = WAL;
        PRAGMA foreign_keys = ON;

        CREATE TABLE IF NOT EXISTS tasks (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            name        TEXT NOT NULL,
            target      TEXT NOT NULL,
            timeout_ms  INTEGER NOT NULL DEFAULT 800,
            concurrency INTEGER NOT NULL DEFAULT 48,
            daily_time  TEXT NOT NULL,
            enabled     INTEGER NOT NULL DEFAULT 1,
            created_at  TEXT NOT NULL,
            last_run_at TEXT
        );

        CREATE TABLE IF NOT EXISTS runs (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            task_id     INTEGER NOT NULL,
            started_at  TEXT NOT NULL,
            finished_at TEXT,
            total       INTEGER NOT NULL DEFAULT 0,
            online      INTEGER NOT NULL DEFAULT 0,
            FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS results (
            id      INTEGER PRIMARY KEY AUTOINCREMENT,
            run_id  INTEGER NOT NULL,
            task_id INTEGER NOT NULL,
            ip      TEXT NOT NULL,
            alive   INTEGER NOT NULL,
            rtt_ms  REAL,
            ttl     INTEGER,
            run_at  TEXT NOT NULL,
            FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_results_task_time ON results(task_id, run_at);
        CREATE INDEX IF NOT EXISTS idx_results_ip ON results(ip);
        CREATE INDEX IF NOT EXISTS idx_runs_task_time ON runs(task_id, started_at);
        "#,
    )?;
    Ok(())
}

pub fn list_tasks(conn: &Connection) -> rusqlite::Result<Vec<Task>> {
    let mut stmt = conn.prepare(
        "SELECT id, name, target, timeout_ms, concurrency, daily_time, enabled, last_run_at
         FROM tasks ORDER BY id DESC",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(Task {
            id: r.get(0)?,
            name: r.get(1)?,
            target: r.get(2)?,
            timeout_ms: r.get(3)?,
            concurrency: r.get(4)?,
            daily_time: r.get(5)?,
            enabled: r.get::<_, i64>(6)? != 0,
            last_run_at: r.get(7)?,
        })
    })?;
    rows.collect()
}

pub fn create_task(
    conn: &Connection,
    name: &str,
    target: &str,
    timeout_ms: i64,
    concurrency: i64,
    daily_time: &str,
    now: &str,
) -> rusqlite::Result<i64> {
    conn.execute(
        "INSERT INTO tasks (name, target, timeout_ms, concurrency, daily_time, enabled, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, 1, ?6)",
        params![name, target, timeout_ms, concurrency, daily_time, now],
    )?;
    Ok(conn.last_insert_rowid())
}

pub fn delete_task(conn: &Connection, id: i64) -> rusqlite::Result<()> {
    conn.execute("DELETE FROM tasks WHERE id = ?1", params![id])?;
    Ok(())
}

pub fn set_enabled(conn: &Connection, id: i64, enabled: bool) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE tasks SET enabled = ?1 WHERE id = ?2",
        params![if enabled { 1 } else { 0 }, id],
    )?;
    Ok(())
}

/// 找出当前应执行的任务：已启用、已到设定时刻、且今天尚未执行
pub fn due_tasks(conn: &Connection, today: &str, hhmm: &str) -> rusqlite::Result<Vec<Task>> {
    let all = list_tasks(conn)?;
    Ok(all
        .into_iter()
        .filter(|t| t.enabled)
        .filter(|t| t.daily_time.as_str() <= hhmm)
        .filter(|t| match &t.last_run_at {
            // last_run_at 形如 "2026-12-01 09:30:12"，取日期部分比较
            Some(last) => !last.starts_with(today),
            None => true,
        })
        .collect())
}

pub fn start_run(conn: &Connection, task_id: i64, now: &str) -> rusqlite::Result<i64> {
    conn.execute(
        "INSERT INTO runs (task_id, started_at) VALUES (?1, ?2)",
        params![task_id, now],
    )?;
    Ok(conn.last_insert_rowid())
}

pub fn insert_result(
    conn: &Connection,
    run_id: i64,
    task_id: i64,
    ip: &str,
    alive: bool,
    rtt_ms: Option<f64>,
    ttl: Option<i64>,
    run_at: &str,
) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO results (run_id, task_id, ip, alive, rtt_ms, ttl, run_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![run_id, task_id, ip, if alive { 1 } else { 0 }, rtt_ms, ttl, run_at],
    )?;
    Ok(())
}

pub fn finish_run(
    conn: &Connection,
    run_id: i64,
    task_id: i64,
    now: &str,
    total: i64,
    online: i64,
) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE runs SET finished_at = ?1, total = ?2, online = ?3 WHERE id = ?4",
        params![now, total, online, run_id],
    )?;
    conn.execute(
        "UPDATE tasks SET last_run_at = ?1 WHERE id = ?2",
        params![now, task_id],
    )?;
    Ok(())
}

pub fn query_runs(
    conn: &Connection,
    from: &str,
    to: &str,
    task_id: Option<i64>,
) -> rusqlite::Result<Vec<RunSummary>> {
    let sql = "SELECT r.id, r.task_id, t.name, r.started_at, r.total, r.online
               FROM runs r JOIN tasks t ON t.id = r.task_id
               WHERE r.started_at >= ?1 AND r.started_at <= ?2
                 AND (?3 IS NULL OR r.task_id = ?3)
               ORDER BY r.started_at DESC LIMIT 500";
    let mut stmt = conn.prepare(sql)?;
    let rows = stmt.query_map(params![from, to, task_id], |r| {
        Ok(RunSummary {
            id: r.get(0)?,
            task_id: r.get(1)?,
            task_name: r.get(2)?,
            started_at: r.get(3)?,
            total: r.get(4)?,
            online: r.get(5)?,
        })
    })?;
    rows.collect()
}

/// 按 IP 聚合在线次数排行
pub fn rank_ips(
    conn: &Connection,
    from: &str,
    to: &str,
    task_id: Option<i64>,
) -> rusqlite::Result<Vec<IpRank>> {
    let sql = "SELECT ip,
                      SUM(CASE WHEN alive = 1 THEN 1 ELSE 0 END) AS online_times,
                      COUNT(*) AS total_runs,
                      MAX(CASE WHEN alive = 1 THEN run_at END) AS last_seen
               FROM results
               WHERE run_at >= ?1 AND run_at <= ?2
                 AND (?3 IS NULL OR task_id = ?3)
               GROUP BY ip
               ORDER BY online_times DESC, ip ASC
               LIMIT 200";
    let mut stmt = conn.prepare(sql)?;
    let rows = stmt.query_map(params![from, to, task_id], |r| {
        Ok(IpRank {
            ip: r.get(0)?,
            online_times: r.get(1)?,
            total_runs: r.get(2)?,
            last_seen: r.get(3)?,
        })
    })?;
    rows.collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mem() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        init_schema(&c).unwrap();
        c
    }

    /// 造两天数据：第一天两台都在线，第二天只有 .1 在线
    fn seed(c: &Connection) -> i64 {
        let tid = create_task(c, "测试任务", "10.0.0.0/30", 800, 48, "09:00", "2026-12-01 08:00:00")
            .unwrap();

        let r1 = start_run(c, tid, "2026-12-01 09:00:00").unwrap();
        insert_result(c, r1, tid, "10.0.0.1", true, Some(1.2), Some(64), "2026-12-01 09:00:01").unwrap();
        insert_result(c, r1, tid, "10.0.0.2", true, Some(2.5), Some(64), "2026-12-01 09:00:01").unwrap();
        finish_run(c, r1, tid, "2026-12-01 09:00:05", 2, 2).unwrap();

        let r2 = start_run(c, tid, "2026-12-02 09:00:00").unwrap();
        insert_result(c, r2, tid, "10.0.0.1", true, Some(1.1), Some(64), "2026-12-02 09:00:01").unwrap();
        insert_result(c, r2, tid, "10.0.0.2", false, None, None, "2026-12-02 09:00:01").unwrap();
        finish_run(c, r2, tid, "2026-12-02 09:00:05", 2, 1).unwrap();

        tid
    }

    #[test]
    fn rank_sorts_by_online_times() {
        let c = mem();
        seed(&c);
        let ranks = rank_ips(&c, "2026-12-01 00:00:00", "2026-12-02 23:59:59", None).unwrap();
        assert_eq!(ranks.len(), 2);
        assert_eq!(ranks[0].ip, "10.0.0.1");
        assert_eq!(ranks[0].online_times, 2);
        assert_eq!(ranks[1].ip, "10.0.0.2");
        assert_eq!(ranks[1].online_times, 1);
        assert_eq!(ranks[1].total_runs, 2);
    }

    #[test]
    fn rank_respects_time_window() {
        let c = mem();
        seed(&c);
        let ranks = rank_ips(&c, "2026-12-01 00:00:00", "2026-12-01 23:59:59", None).unwrap();
        assert_eq!(ranks.len(), 2);
        assert_eq!(ranks[0].online_times, 1);
        assert_eq!(ranks[1].online_times, 1);
    }

    #[test]
    fn due_skips_already_run_today() {
        let c = mem();
        let tid = seed(&c);
        let due = due_tasks(&c, "2026-12-02", "09:30").unwrap();
        assert!(due.iter().all(|t| t.id != tid), "当天已执行，不应重复");

        let next_day = due_tasks(&c, "2026-12-03", "09:30").unwrap();
        assert!(next_day.iter().any(|t| t.id == tid), "次日应到期");
    }

    #[test]
    fn due_waits_until_scheduled_time() {
        let c = mem();
        let tid = seed(&c);
        let due = due_tasks(&c, "2026-12-03", "08:59").unwrap();
        assert!(due.iter().all(|t| t.id != tid), "未到设定时间不应执行");
    }

    #[test]
    fn disabled_task_is_not_due() {
        let c = mem();
        let tid = seed(&c);
        set_enabled(&c, tid, false).unwrap();
        let due = due_tasks(&c, "2026-12-03", "10:00").unwrap();
        assert!(due.iter().all(|t| t.id != tid));
    }

    #[test]
    fn query_runs_orders_desc() {
        let c = mem();
        seed(&c);
        let runs = query_runs(&c, "2026-12-01 00:00:00", "2026-12-02 23:59:59", None).unwrap();
        assert_eq!(runs.len(), 2);
        assert_eq!(runs[0].started_at, "2026-12-02 09:00:00");
        assert_eq!(runs[0].online, 1);
        assert_eq!(runs[1].online, 2);
    }
}
