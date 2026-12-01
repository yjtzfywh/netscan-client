# NetScan Client

A lightweight desktop network toolbox for Windows, macOS and Linux — built with **Tauri 2 + React + TypeScript + Rust**.

**English** · [简体中文](#简体中文)

---

## English

### Overview

NetScan Client is a local-first network utility. It lists every address on your machine, sweeps an IP range with ICMP echo, probes TCP ports, and can run the whole routine on a daily schedule while recording results into SQLite for later analysis.

Everything runs locally. No telemetry, no cloud, no account.

### Features

1. **Network interfaces** — lists every IPv4 / IPv6 address with netmask and broadcast address, marks loopback adapters, and offers one-click scanning of the adapter's own subnet.
2. **IP range scan** — concurrent ICMP probing with live progress; shows online state, round-trip time and TTL; exportable to CSV.
3. **Scan from adapter** — pick an adapter and the subnet is derived from its netmask automatically (e.g. `/24` → 254 hosts) before scanning starts.
4. **Sortable results** — click any column header to sort by IP, state or latency; three-state toggle (ascending → descending → original order).
5. **Port probe** — TCP connect probing across an IP range × port list, distinguishing **open / closed (refused) / filtered (timeout)**; includes port presets and CSV export.
6. **Scheduled tasks** — run a fixed target daily at a chosen time; results are written to SQLite. The scheduler checks every 60 seconds and never runs the same task twice in one day.
7. **History & ranking** — filter by date range and task, then rank every IP by how many times it was online, with an online-rate bar and last-seen time.
8. **Themes** — Light, Dark, or Follow System; the choice persists and reacts to OS theme changes.
9. **Tray & background** — closing the window hides the app to the system tray so scheduled scans keep running. Left-click the tray icon to restore; the tray menu follows the selected language.
10. **Close behavior** — Settings lets you choose whether the close button quits the app or minimizes it. In quit mode the dialog offers **Minimize once** (current window only, settings untouched), **Always minimize** (saves minimize as the new default) or **Quit**.
11. **Launch at startup** — optional autostart, toggleable from Settings.
12. **10 languages** — English (default), Simplified Chinese, Spanish, Hindi, Arabic, Portuguese, Russian, Japanese, German and French. Arabic switches the layout to RTL automatically. The window title and tray menu follow the selected language.
13. **Read-only by design** — only ICMP echo and TCP connect requests are sent; no network configuration is ever modified.

### Input formats

**IP targets**

| Format | Example |
|--------|---------|
| CIDR | `192.168.1.0/24` |
| Last-octet range | `192.168.1.1-254` |
| Full range | `192.168.1.1-192.168.1.50` |
| Wildcard | `192.168.1.*` |
| Comma-separated list | `192.168.1.1,192.168.1.2,10.0.0.1` |
| Single address | `8.8.8.8` |

A single scan is capped at 1024 addresses to avoid flooding a network by accident.

**Ports**

| Format | Example |
|--------|---------|
| Single port | `443` |
| List | `22,80,443` |
| Range | `8000-8100` or `8000~8100` |
| Mixed | `22,80,443,8000-8100` |

Port probes are capped at 20,000 combinations per run.

### Data storage

| Item | Location |
|------|----------|
| Database | `%APPDATA%\com.netscan.client\netscan.db` (Windows) |
| Tables | `tasks`, `runs`, `results` |

SQLite runs in WAL mode with indexes on `(task_id, run_at)` and `ip`.

### Requirements

| Platform | Requirements |
|----------|--------------|
| Windows | Windows 10/11 x64, WebView2 Runtime (bundled with Windows 11) |
| macOS | Xcode Command Line Tools |
| Linux | `libwebkit2gtk-4.1-dev`, `libgtk-3-dev`, `librsvg2-dev`, `patchelf` |

### Development

```bash
npm install          # install dependencies
npm run tauri dev    # start Vite + desktop window
npm run tauri build  # production build with installers
```

Build artifacts:

- Frontend bundle: `dist/`
- Executable: `src-tauri/target/release/netscan-client(.exe)`
- Windows installers: `src-tauri/target/release/bundle/nsis/` and `.../msi/`
- macOS: `.../bundle/dmg/`
- Linux: `.../bundle/appimage/`

Cross-platform builds run on GitHub Actions (`.github/workflows/build.yml`) — Tauri does not support meaningful cross-compilation, so each platform is built natively on its own runner.

### Implementation notes

- **No administrator privileges.** Probing uses the system `ping` binary (ICMP echo) and plain TCP connect, both of which work as a normal user. Raw-socket ICMP libraries were deliberately avoided.
- **No console flash.** The `ping` child process is spawned with `CREATE_NO_WINDOW` on Windows.
- **Bounded concurrency.** `tokio::sync::Semaphore` caps in-flight requests (default 48 for ping, 128 for ports).
- **Encoding-tolerant parsing.** RTT parsing matches only ASCII fragments (`TTL=`, `ms`), so Chinese Windows GBK output does not break it. Both `时间=12ms` and `time=0.045 ms` (note the space before `ms` on Linux/macOS) are handled.
- **Tray lifetime.** The tray icon is stored via `app.manage()` — a `TrayIcon` dropped at the end of `setup` would silently disappear.
- **i18n type safety.** Every locale file is typed as `Record<MessageKey, string>`, so a missing key fails the TypeScript build instead of shipping an untranslated label.
- **WebView2 sandbox on Windows.** `additionalBrowserArgs` sets `--no-sandbox`. On machines where security software or a hardened policy blocks the WebView2 renderer sandbox, the WebView never finishes initializing: the window opens, stays blank, and Tauri never reaches `setup()` — with no error anywhere. This flag costs nothing here because the app only loads its own bundled local assets and renders no untrusted web content.
- **Pinned Tauri versions.** `tauri` is pinned to `2.12.7` and `@tauri-apps/api` to `2.12.5`. The 2.13 line introduced unbundled GStreamer plugin downloads during Linux packaging and is deliberately avoided.

### Project structure

```
netscan-client/
├── src/                          # React frontend
│   ├── App.tsx                   # Shell and tab routing
│   ├── PortScan.tsx              # Port probe panel
│   ├── Tasks.tsx                 # Scheduled task management
│   ├── Stats.tsx                 # History and ranking
│   ├── SettingsPanel.tsx         # Language / theme / autostart
│   ├── settings.tsx              # Settings context + i18n hook
│   ├── i18n/                     # One file per locale + registry
│   ├── ipRange.ts                # IP range parsing, adapter CIDR
│   ├── portRange.ts              # Port parsing and presets
│   ├── types.ts                  # Shared TypeScript types
│   └── index.css                 # Theme variables and layout
├── src-tauri/                    # Rust backend
│   ├── src/
│   │   ├── main.rs               # Entry point
│   │   ├── lib.rs                # Commands, scanners, scheduler, tray
│   │   ├── db.rs                 # SQLite layer (tasks / runs / results)
│   │   └── target.rs             # Target expression parser
│   ├── capabilities/default.json # Permissions (core + autostart)
│   ├── icons/                    # App icons (ico / icns / png)
│   ├── tauri.conf.json           # Base config (Windows)
│   ├── tauri.linux.conf.json     # Linux bundle overrides
│   ├── tauri.macos.conf.json     # macOS bundle overrides
│   └── Cargo.toml
├── .github/workflows/build.yml   # 4-job CI matrix
├── package.json
├── vite.config.ts
└── tsconfig.json
```

---

## 简体中文

### 概述

NetScan Client 是一个本地优先的网络工具。它能列出本机全部网络地址、用 ICMP 探测 IP 段、探测 TCP 端口，还可以把这些动作设为每日定时任务，结果写入 SQLite 以便后续分析。

一切都在本地运行：无遥测、无云端、无需账号。

### 功能

1. **本机网络** — 列出所有 IPv4 / IPv6 地址及子网掩码、广播地址，标记回环接口，并支持一键扫描该网卡所在网段。
2. **IP 段扫描** — 并发 ICMP 探测，实时显示进度；呈现在线状态、响应时间与 TTL，可导出 CSV。
3. **从网卡直接扫描** — 选择网卡后按掩码自动推算网段（如 `/24` → 254 个主机）并开始探测。
4. **结果排序** — 点击表头按 IP、状态、响应时间排序，三态切换（升序 → 降序 → 恢复原始顺序）。
5. **端口探测** — 对 IP 段 × 端口列表执行 TCP 连接探测，区分**开放 / 关闭（主机拒绝）/ 过滤（超时）**三态；内置端口预设，可导出 CSV。
6. **定时任务** — 为固定目标设定每日执行时间，结果自动写入 SQLite。调度器每 60 秒检查一次，同一天不会重复执行同一任务。
7. **历史统计** — 按日期范围与任务筛选，汇总每个 IP 的在线次数排行，附在线率进度条与最后在线时间。
8. **主题** — 浅色 / 深色 / 跟随系统三选一，选择持久化并响应系统配色变化。
9. **托盘常驻** — 关闭窗口后隐藏到系统托盘，定时任务继续运行；左键点击托盘图标恢复窗口，托盘菜单文字跟随当前语言。
10. **关闭行为** — 在设置页选择关闭按钮是「退出程序」还是「最小化」。选择退出模式时，关闭弹窗提供 **本次最小化**（仅当前窗口，不改设置）、**永久最小化**（把最小化保存为默认）与 **退出程序**。
11. **开机自启** — 可选，在设置页一键开关。
12. **10 种语言** — 英语（默认）、简体中文、西班牙语、印地语、阿拉伯语、葡萄牙语、俄语、日语、德语、法语；阿拉伯语会自动切换为 RTL 布局。窗口标题与托盘菜单均跟随所选语言。
13. **只读安全** — 仅发送 ICMP Echo 与 TCP 连接请求，不修改任何网络配置。

### 输入格式

**IP 目标**

| 格式 | 示例 |
|------|------|
| CIDR 网段 | `192.168.1.0/24` |
| 末位范围 | `192.168.1.1-254` |
| 完整起止 | `192.168.1.1-192.168.1.50` |
| 通配符 | `192.168.1.*` |
| 逗号分隔列表 | `192.168.1.1,192.168.1.2,10.0.0.1` |
| 单个 IP | `8.8.8.8` |

单次扫描上限 1024 个地址，防止误操作造成网络风暴。

**端口**

| 格式 | 示例 |
|------|------|
| 单个端口 | `443` |
| 列表 | `22,80,443` |
| 范围 | `8000-8100` 或 `8000~8100` |
| 混合 | `22,80,443,8000-8100` |

单次端口探测组合数上限 20000。

### 数据存储

| 项目 | 位置 |
|------|------|
| 数据库 | `%APPDATA%\com.netscan.client\netscan.db`（Windows） |
| 表 | `tasks`、`runs`、`results` |

SQLite 使用 WAL 模式，并在 `(task_id, run_at)` 与 `ip` 上建立索引。

### 环境要求

| 平台 | 依赖 |
|------|------|
| Windows | Windows 10/11 x64，WebView2 运行时（Windows 11 自带） |
| macOS | Xcode Command Line Tools |
| Linux | `libwebkit2gtk-4.1-dev`、`libgtk-3-dev`、`librsvg2-dev`、`patchelf` |

### 开发与构建

```bash
npm install          # 安装依赖
npm run tauri dev    # 启动 Vite + 桌面窗口
npm run tauri build  # 生产构建并产出安装包
```

构建产物位置：

- 前端静态文件：`dist/`
- 可执行文件：`src-tauri/target/release/netscan-client(.exe)`
- Windows 安装包：`src-tauri/target/release/bundle/nsis/` 与 `.../msi/`
- macOS：`.../bundle/dmg/`
- Linux：`.../bundle/appimage/`

跨平台构建由 GitHub Actions 完成（`.github/workflows/build.yml`）。Tauri 不支持有意义的交叉编译，因此每个平台都在各自的 runner 上原生构建。

### 实现说明

- **无需管理员权限**：探测使用系统 `ping` 命令（ICMP Echo）与普通 TCP 连接，普通用户即可执行；刻意避开了需要 RAW socket 提权的方案。
- **无黑窗弹出**：Windows 下通过 `CREATE_NO_WINDOW` 隐藏 ping 子进程的控制台窗口。
- **并发受限**：`tokio::sync::Semaphore` 限制在途请求数（ping 默认 48，端口默认 128）。
- **编码容错**：响应时间解析只匹配 ASCII 片段（`TTL=`、`ms`），因此中文 Windows 的 GBK 输出不会破坏解析；同时兼容 `时间=12ms` 与 `time=0.045 ms`（注意 Linux/macOS 的 `ms` 前有空格）。
- **托盘生命周期**：托盘对象通过 `app.manage()` 持有——若在 `setup` 末尾被 drop，图标会静默消失。
- **i18n 类型约束**：每个语言文件都声明为 `Record<MessageKey, string>`，漏译会直接导致 TypeScript 构建失败，而不是上线一个未翻译的标签。
- **Windows 上的 WebView2 沙箱**：`additionalBrowserArgs` 设置了 `--no-sandbox`。若本机安全软件或加固策略阻止 WebView2 渲染进程沙箱启动，WebView 会**永远停在初始化阶段**——窗口打开但一片空白，Tauri 也不会执行到 `setup()`，且没有任何报错。本应用仅加载自身打包的本地资源、不渲染任何不可信网页，因此该参数不构成额外风险。
- **Tauri 版本固定**：`tauri` 固定为 `2.12.7`，`@tauri-apps/api` 固定为 `2.12.5`。2.13 系列在 Linux 打包阶段引入了 GStreamer 插件的外部下载，因此刻意避开。

### 项目结构

```
netscan-client/
├── src/                          # React 前端
│   ├── App.tsx                   # 主界面与页签调度
│   ├── PortScan.tsx              # 端口探测面板
│   ├── Tasks.tsx                 # 定时任务管理
│   ├── Stats.tsx                 # 历史统计与排行
│   ├── SettingsPanel.tsx         # 语言 / 主题 / 自启设置
│   ├── settings.tsx              # 设置上下文与 i18n hook
│   ├── i18n/                     # 每种语言一个文件 + 注册表
│   ├── ipRange.ts                # IP 段解析与网卡 CIDR 推算
│   ├── portRange.ts              # 端口解析与预设
│   ├── types.ts                  # 共享类型定义
│   └── index.css                 # 主题变量与布局
├── src-tauri/                    # Rust 后端
│   ├── src/
│   │   ├── main.rs               # 程序入口
│   │   ├── lib.rs                # 命令注册、扫描、调度、托盘
│   │   ├── db.rs                 # SQLite 数据层（任务 / 执行 / 结果）
│   │   └── target.rs             # 目标表达式解析
│   ├── capabilities/default.json # 权限（core + autostart）
│   ├── icons/                    # 应用图标（ico / icns / png）
│   ├── tauri.conf.json           # 基础配置（Windows）
│   ├── tauri.linux.conf.json     # Linux 打包覆盖
│   ├── tauri.macos.conf.json     # macOS 打包覆盖
│   └── Cargo.toml
├── .github/workflows/build.yml   # 四任务 CI 矩阵
├── package.json
├── vite.config.ts
└── tsconfig.json
```
