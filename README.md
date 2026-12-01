# NetScan Client — 网络工具箱客户端

基于 **Tauri 2 + React + TypeScript + Rust** 构建的 Windows 桌面客户端，用于查看本机网络接口的 IP 地址，并对指定 IP 段执行批量 ICMP 探测（群 Ping），识别网段内在线主机。

## 功能

1. **本机网络**：列出所有网卡的 IPv4 / IPv6 地址、子网掩码、广播地址，区分回环接口；可从网卡卡片一键跳转到对应网段的扫描。
2. **IP 段扫描**：并发 Ping 探测，实时显示进度与结果（IP、在线状态、响应时间、TTL），统计在线主机数，支持导出 CSV。
3. **从网卡直接扫描**：扫描页内可直接选择网卡，按该网卡的子网掩码自动推算网段（如 /24 → 254 个主机）并自动开始探测；也可从"本机网络"卡片点击"扫描此网段"自动扫描。
4. **结果排序**：点击表头可按 IP、状态、响应时间排序，支持升序 / 降序 / 恢复原始顺序三态切换。
5. **主题切换**：支持浅色 / 深色 / 跟随系统三种模式，选择持久化保存，跟随系统时会响应系统配色变化。
6. **端口探测**：TCP 连接探测，支持 IP 段 × 端口范围组合（如 `192.168.1.0/24` 配 `22,80,443`），区分**开放 / 关闭（主机拒绝）/ 过滤（超时）**三态，可导出 CSV；内置常用端口预设。
7. **定时任务**：为固定目标设置每天执行时间和扫描，结果自动写入本地 SQLite（`%APPDATA%\com.netscan.client\netscan.db`）；应用运行期间每 60 秒检查一次到期任务，当天已执行则不重复。
8. **历史统计**：按日期范围（含近 7 天 / 近 30 天 / 今天快捷选择）与任务筛选，汇总**每个 IP 的在线次数排行**、在线率、最后在线时间，并列出每次执行记录。
9. **只读安全**：仅发送 ICMP Echo 与 TCP 连接请求，不修改任何网络配置。

## IP 段输入格式

| 格式 | 示例 |
|------|------|
| CIDR 网段 | `192.168.1.0/24` |
| 末位范围 | `192.168.1.1-254` |
| 完整起止 | `192.168.1.1-192.168.1.50` |
| 通配符 | `192.168.1.*` |
| 逗号分隔列表 | `192.168.1.1,192.168.1.2,10.0.0.1` |
| 单个 IP | `8.8.8.8` |

单次扫描上限 1024 个地址，防止误操作造成网络风暴。

## 开发环境

- Node.js 22.23.4 / npm 10.9.9
- Rust 1.100.0 / cargo 1.100.0
- Microsoft Visual Studio Build Tools 2022（MSVC）
- WebView2 Runtime 158（Windows 11 自带，Windows 10 需安装）

## 开发与构建

```bash
# 安装依赖
npm install

# 开发模式（启动 Vite + 桌面窗口）
npm run tauri dev

# 生产构建（产出安装包）
npm run tauri build
```

构建产物位置：

- 前端静态文件：`dist/`
- Rust 可执行文件：`src-tauri/target/release/netscan-client.exe`
- NSIS 安装包：`src-tauri/target/release/bundle/nsis/`
- MSI 安装包：`src-tauri/target/release/bundle/msi/`

## 实现说明

- **无需管理员权限**：Windows 系统自带的 `ping.exe` 使用 ICMP Echo，普通权限即可执行；未采用需要 RAW socket 提权的方案（如 surge-ping 在 Windows 上回退 RAW socket）。
- **无黑窗弹出**：通过 `CREATE_NO_WINDOW` 标志隐藏 Ping 子进程控制台窗口。
- **并发控制**：使用 `tokio::sync::Semaphore` 限制并发数（默认 48，可调 1-256），避免瞬时大量 ICMP 请求。
- **编码兼容**：Ping 输出解析只依赖 ASCII 片段（`TTL=`、`ms`），不受 Windows 中文版 GBK 编码影响。
- **编码容错**：RTT 解析兼容中文"时间=12ms"与英文"time=12ms"两种输出格式。

## 项目结构

```
netscan-client/
├── src/                      # React 前端
│   ├── App.tsx               # 主界面与页签调度
│   ├── PortScan.tsx          # 端口探测面板
│   ├── Tasks.tsx             # 定时任务管理
│   ├── Stats.tsx             # 历史统计与排行
│   ├── ipRange.ts            # IP 段解析与网卡 CIDR 推算
│   ├── portRange.ts          # 端口解析与预设
│   ├── types.ts              # TypeScript 类型定义
│   └── index.css             # 样式（主题变量）
├── src-tauri/                # Rust 后端
│   ├── src/
│   │   ├── main.rs           # 程序入口
│   │   ├── lib.rs            # 命令注册、IP/端口扫描、调度循环
│   │   ├── db.rs             # SQLite 数据层（任务/执行记录/结果）
│   │   └── target.rs         # 目标表达式解析（Rust 侧）
│   ├── tauri.linux.conf.json
│   ├── tauri.macos.conf.json
│   ├── capabilities/         # Tauri 权限配置
│   ├── icons/                # 应用图标
│   ├── tauri.conf.json       # Tauri 应用配置
│   └── Cargo.toml            # Rust 依赖
└── .github/workflows/build.yml  # 三平台 CI 构建
├── package.json
├── vite.config.ts
└── tsconfig.json
```
