![Social preview](./docs/social-preview.png)

# agy-context

简体中文 · [English](./README_en.md)

[![GitHub stars](https://img.shields.io/github/stars/godfatherqyx/agy-context?style=social)](https://github.com/godfatherqyx/agy-context)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](./LICENSE)
[![Node >= 22.15](https://img.shields.io/badge/Node.js-%3E%3D22.15-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Antigravity MCP App](https://img.shields.io/badge/Antigravity-MCP%20App-6366f1)](./plugin.json)

**面向 Antigravity 的 Agent 上下文洞察、执行轨迹回放与生命周期管理插件——原生内置 DeepSeek Harness (`deepseek-harness`) MCP 深度透视。**

> 💡 **参考与致谢**：本项目设计灵感与视觉架构深度参考并致敬了优秀的 DeepSeek Harness 开源插件 [**bowenliang123/dsh-context**](https://github.com/bowenliang123/dsh-context)（Apache-2.0 协议）。`agy-context` 基于 Antigravity 官方 **MCP App (`ui://`) + Lifecycle Hooks + Skill** 扩展体系完成原生复刻，并在此基础上新增了 **Execution Trajectory（执行轨迹回放）** 与 **DSH MCP 实时关联及内部执行透视** 能力。

`agy-context` 帮助你彻底看清 Agent 的上下文窗口里究竟装了什么、每一步如何膨胀与压缩、花了多少 Token 与费用，以及当你把任务委派给 `deepseek-harness` MCP 时，DSH 内部到底执行了哪些步骤：

- **上下文洞察页面（Context Insights）** — 左侧全局导航入口下的跨会话总览：汇总 KPI 栏、7 天用量与费用对比柱状图、8 周活动热力图、计费 Token 构成与耗时环形图、技能/工具/命令/工作区排行，以及可检索跳转的会话卡片。
- **上下文仪表板（AGY Context）** — 面向单个 Antigravity 或 DSH 会话的全量分析面板：当前上下文 7 分类构成条、交互式全量/增量时间线、上下文浏览器、上下文事件、文件活动与命令执行。
- **执行轨迹回放（Trajectory）** — 按时间线逐帧回放 `用户输入 → 模型思考 → 工具参数与输出 → 回复 → 压缩/事件 → DSH MCP`，支持原位点击展开 **DSH 内部执行子轨迹**。
- **DSH MCP 深度透视（DSH MCP）** — 自动关联 Antigravity 会话中发起的 `dsh_run`、`dsh_task_start`、`dsh_task_status`、`dsh_task_result` 调用，直接用 Node.js 22 内置 Zstd 解码本地 `~/.dsh/sessions/.../session.v4.jsonl.zstd`，完整还原 DSH 的提示词、思考、工具调用、上下文构成与文件/命令活动。
- **Agent 编队网络（Fleet）** — 将 Antigravity 主协调 Agent、`invoke_subagent` 子代理与所有 **DSH MCP Worker** 统一绘制为 SVG 贝塞尔谱系网络与跨 Agent 协作时间线。
- **`/context` 斜杠命令** — 对话中随时输入 `/context`，自动唤起右侧 **AGY Context** 面板并汇报当前上下文占用与最近委派摘要。

---

## 环境要求与安装

### 环境要求
- **Antigravity**（支持 MCP App `ui://` 资源、`aux_pane` / `global` 入口及 Lifecycle Hooks）
- **Node.js >= 22.15**（需包含内置 `zlib.zstdDecompressSync` 用于多帧解码 DSH V4 日志）

### 安装与构建

```bash
git clone https://github.com/godfatherqyx/agy-context.git
cd agy-context
npm install
npm run typecheck
npm run build
npm test
npm run install-plugin
```

`npm run install-plugin` 会自动编译打包单文件 UI 与 MCP 服务，并安装到 Antigravity 默认插件目录：

```text
~/.gemini/config/plugins/agy-context/
```

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `AGY_HOME` | `~/.gemini/antigravity` | 自定义 Antigravity `brain/` 日志根目录 |
| `DSH_HOME` | `~/.dsh` | 自定义 DeepSeek Harness `sessions/` 数据根目录 |
| `PLUGIN_DATA` | `~/.gemini/config/plugin-data/agy-context` | 存放 Hooks 写入的 `live-index.json` 与用户偏好设置 `preferences.json` |

---

## 使用入口一览

五种入口协同工作，讲述同一个故事——你的 Agent 正在携带什么、如何演进、委派了谁，以及花费在何处：

| 入口 | 打开方式 | 解答的问题 |
| --- | --- | --- |
| **上下文洞察（Insights）** | 左侧主导航 → **Context Insights** | 最近每天用了多少 Token 和费用、缓存命中率如何、哪些技能/工具/命令最高频，一键直达任意历史会话。 |
| **上下文（Context）** | 右侧辅助栏 `+` → **AGY Context** 或 `/context` | 当前窗口占用了多少、每一步请求增删了什么、哪些文件被读写、哪些 Shell 命令失败或最慢。 |
| **轨迹（Trajectory）** | 顶部 **轨迹** 标签页 | 从头到尾还原每一步思考、工具参数/返回与压缩事件；遇到 DSH 调用可原位展开子轨迹。 |
| **DSH 调用（DSH MCP）** | 顶部 **DSH 调用** 标签页 | 透视 `deepseek-harness` MCP 任务下发了什么 Prompt、内部跑了哪些步、用了多少 Token 与时间。 |
| **编队（Fleet）** | 顶部 **编队** 标签页 | 主 Agent、Antigravity 子代理与 DSH Worker 的家族谱系与跨 Agent 协作往来时间线。 |

---

## 🗂️ 上下文洞察页面（Context Insights）

点击左侧导航的 **Context Insights** 打开跨会话全局洞察视图，支持按 **今天 / 近 7 天 / 近 30 天 / 全部** 与 **全部来源 / 仅 Antigravity / 仅 DSH** 联动筛选：

![跨会话上下文洞察总览](./docs/context-insights.png)

| 区块 | 解答的问题 |
| --- | --- |
| **KPI 总览条** | 所选时间范围内 Antigravity 与 DSH 会话数、计费 Token 总量、预估费用（CNY/USD）、平均缓存命中率、轮次数、工具调用次数、活跃耗时以及 DSH MCP 调用总数。 |
| **近 7 天用量与费用** | 最近 7 天每天的计费 Token 与预估费用成对柱状图，直观对比不同工作日的模型消耗峰值。 |
| **8 周活动热力图** | 最近 56 天的每日工作强度分布（5 级色阶）；点击任意日期方块即可将会话列表与统计筛选锁定到当天，再次点击取消筛选。 |
| **计费 Token 构成 & 耗时环形图** | 跨会话汇总模型思考（Reasoning）、回复正文（Answers）、工具调用（Tool Calls）、系统提示词与工具定义等 8 类开销，并展示模型耗时 vs. 工具执行 vs. 其他开销比例。 |
| **技能 / 工具 / 命令 / 工作区排行** | 自动统计加载最多的技能、高频工具与 Shell 程序；点击工作区行即可筛选对应项目下的会话。 |
| **会话卡片列表** | 按最近活跃、Token 最多或上下文最大排序并支持全文检索；每张卡片内嵌迷你 7 分类构成条与占用百分比，点击直接跳转打开。 |

---

## 📊 Context 标签页

通过 `/context` 或右侧栏 `+ → AGY Context` 打开会话详情，首先呈现核心统计、构成条与上下文时间线：

![Context 标签页总览](./docs/context-overview.png)

| 卡片 | 解答的问题 |
| --- | --- |
| **上下文统计（Context Stats）** | 步数、轮次、模型回复数、DSH MCP 调用数、预估费用与缓存命中率，以及高频工具/命令筹码与 **编队** 快捷跳转。 |
| **Token 统计 & 耗时统计** | 计费 Token 用在了哪里（按 8 类环图拆分）以及活跃耗时如何在模型推理、工具执行与系统开销间分布。 |
| **当前上下文（Current Context）** | 此刻上下文窗口内 7 大类内容的 Token 占用与自动压缩触发线。 |
| **上下文时间线（Context Timeline）** | 每个请求或轮次的堆叠构成、全量/增量视图、耗时曲线、里程碑旗标与 ✨ 步骤摘要。 |
| **上下文浏览器（Context Browser）** | 7 个可折叠大类的逐项明细、Assistant 类型筛选、按需加载完整文本及 `视图 / Raw` 切换。 |
| **上下文事件（Context Events）** | 注入、压缩（`CHECKPOINT`）、技能加载、子智能体、DSH MCP 与错误事件流。 |
| **文件活动 & 命令执行** | Agent 读写搜了哪些文件、估计增删行数、运行了哪些命令与退出码统计。 |

> 费用映射明细与 DeepSeek 北京时间峰谷时段规则见：[docs/model-pricing-mapping.md](./docs/model-pricing-mapping.md)。

### Token 统计与耗时统计

![Token 统计与耗时统计卡片](./docs/token-timing-stats.png)

- **Token 统计**：将计费总量拆解为 **系统提示词、工具定义、用户消息、注入内容、技能注入、工具调用、模型思考、模型回复** 8 个环段，悬停任意图例会高亮对应扇区并淡化其余部分，底部同时展示 `未缓存输入 / 缓存读取 / 输出`。
- **耗时统计**：展示总活跃时长、模型耗时、工具执行、其他开销与平均输出吞吐速度（tok/s），并在底部绘制按真实时间戳投影的 **Timing Strip（模型 / 工具 / 开销时间带）**。

### 🧱 当前上下文 — 此刻窗口里的构成

![当前上下文 7 分类构成条](./docs/current-context.png)

7 种高对比色彩构成条严格对齐模型完整窗口上限：系统提示词、工具定义、用户消息、注入内容、技能注入、助手消息、工具结果——末端保留两段斜线预留区（**压缩预留 Headroom** 与 **最大输出预留 Output Reserve**）以及红色虚线标注的 **自动压缩触发线**。对话性能开始下降时，只需看一眼颜色比例就能立刻定位膨胀源。

### 📈 上下文时间线 — 全量 / 增量演进与步骤摘要

![上下文时间线 Delta 增量模式与耗时曲线](./docs/context-timeline-delta.png)

- **Step / Turn 粒度**：支持逐请求步骤或按轮次聚合查看。
- **全量（Total）/ 增量（Delta）**：Total 模式展示窗口累计高度；切换到 **Delta** 模式后，新增内容向上堆叠，而触发 **Compaction 压缩** 时（如图中 `#6` 步回收 `-42.8k`）会清晰向下延伸为负向柱体。
- **总览（Overview）、滚轮缩放与 4 路指标曲线**：一键将长会话压缩为连续比例带，在总览模式下支持 **鼠标滚轮水平缩放（`1×–16×`）**、`Shift+滚轮` 平移、`×N` 重置与 `0 / + / -` 快捷键；在柱状图模式下垂直滚轮直接横向滚动。右上角指标选择器支持在 **耗时（Duration）/ 输出速度（Throughput）/ 缓存命中（Cache）/ 无曲线** 之间切换，切换 **无曲线** 时保留右侧坐标留白保持排版稳定。
- **里程碑旗标与步骤摘要**：在关键步骤上方自动打上 **压缩、技能、子智能体、DSH MCP、最大增量、耗时最长、错误** 等彩色旗标；图表下方提供 **User / In / Response** 三行通俗摘要与服务商实际 `In / Cache / Out` 对照，支持一键跳转到 **执行轨迹**。

### 🧭 上下文浏览器 — 深入查看任意请求内容

![上下文浏览器与 Markdown / Raw 工具结果展开](./docs/context-browser.png)

- **按 7 大类色带分组**：每个分组标题栏带有对应类别色调，固定时间线某一步后还会显示该轮次相对于上一轮的 **`+Nk` 增量徽标**。
- **来源标签与类型过滤**：工具定义与工具结果自带来源芯片（如 `mcp:deepseek-harness`、`agy-runtime`、`skill:outbox-pattern`）；助手消息支持按 **Thinking / Tools / Answer** 一键筛选。
- **按需加载完整内容**：列表默认保持轻量；当你点击展开某一条（如工具结果或长回复）时，后台会从 `transcript_full.jsonl` 按需加载完整未截断参数与返回正文，并支持安全 **Markdown 视图 / Raw 原文** 切换，DSH 工具调用条目旁还提供 **查看 DSH 内部执行** 直达按钮。

### ⚡ 上下文事件 & 📁 文件活动 & 🖥️ 命令执行

![上下文事件日志](./docs/context-events.png)

- **上下文事件**：集中展示每次上下文结构变化——工作区规则注入、技能加载、子智能体派发、DSH MCP 委派、命令失败错误与 `CHECKPOINT` 压缩净变化量（如 `-42.8k`），支持按类型标签单选过滤并点击 `#step` 跳转至轨迹对应步。

![文件活动与命令执行](./docs/file-activity-commands.png)

- **文件活动（File Activity）**：每个被访问的文件汇总为一行，统计 `R 读取 / W 写入 / S 搜索 / 图片` 次数以及 `+新增 / -删除` 估算行数；展开行即可查看分步操作日志，**点击文件名** 会直接调用 Antigravity 原生协议在侧栏打开该文件源码。
- **命令执行（Command Executions）**：双栏布局。左栏展示全局汇总与可点击过滤的 **程序分布（Programs）** 排行榜（如 `npx / vitest / tsc / rg / git`）以及 **最慢 / 失败** 快捷视角；右栏在折叠行中优先展示该命令的 **执行意图说明（Description / `toolSummary`）** 与命令行、退出码状态，展开后可查看完整命令与输出。

---

## 🧭 执行轨迹回放（Trajectory Tab）

**轨迹** 标签页将零散的工具调用与文本消息重新串联为可读的 **端到端时间顺序执行流**：

![执行轨迹回放与原位嵌套 DSH 子轨迹](./docs/trajectory-replay.png)

- **完整执行链**：使用垂直状态轨道清晰标示 `用户` → `思考` → `工具` → `DSH` → `事件（压缩/注入）` → `错误` → `回复`，带相对耗时（`+28.5s`）、轮次与步骤编号（`T2·#3`）及单步 Token/耗时。
- **灵活检索与筛选**：支持按步骤类型、轮次下拉框（`第 N 轮`）与关键字检索，并支持一键 **展开全部 / 收起全部** 与文本 **复制**。
- **原位嵌套展开 DSH 内部轨迹**：当主轨迹出现 **DSH** 委派节点时，只需点击 **「展开 DSH 内部执行轨迹」**，无需切换页面即可直接在当前节点下方展开并查看 DSH 内部每一步 `Reasoning`、`read_file`、`run_bash` 与最终输出！

---

## 🔌 DSH MCP 深度透视（DSH MCP Tab · 核心新增能力）

当 Antigravity 通过 `deepseek-harness` MCP 调起 DSH 干活时，以往外部宿主只能看到一个阻塞或异步的黑盒返回。`agy-context` 打通了从 Antigravity Hook 到 DSH 持久化日志的全链路透视：

![DSH MCP 深度透视视图](./docs/dsh-mcp-inspector.png)

- **支持全套 DSH MCP 工具形态**：无论调用同步的 `dsh_run`，还是异步的 `dsh_task_start` + `dsh_task_status` / `dsh_task_result`，都会按 `job_id` 与 `session_id` 自动合并去重（避免多次轮询刷屏）。
- **运行中实时追踪 + 历史日志解码**：`PreToolUse` / `PostToolUse` Hooks 将在途任务写入 `live-index.json`，配合 Node.js 22 内置 `zlib.zstdDecompressSync` 对 `~/.dsh/sessions/.../session.v4.jsonl.zstd` 执行多帧实时解码，无需任何外部 `zstd` 二进制。
- **完整还原 DSH 内部细节**：
  - 顶部并排展示 **Antigravity 派发任务 Prompt** 与 **DSH 返回结果 Answer**；
  - 展示 DSH 使用的 `provider · model`、内部步数、Tool Calls、缓存命中率、费用与 **7 分类当前上下文构成条**；
  - 提供 DSH 专属 **Token / 耗时环形图** 与 **分步上下文时间线**；
  - 下方支持切换查看 DSH 的 **内部执行轨迹 / DSH 上下文构成 / DSH 文件活动 / DSH 命令执行**，或点击 **「在主上下文视图打开」** 将任意本地 DSH 会话提升为主视图深入分析。

---

## 🚢 Agent 编队网络（Fleet Tab）

当一次任务同时动用 **Antigravity 主协调 Agent**、内置子代理（`invoke_subagent`）以及多个 **DSH MCP Worker** 时，**编队** 页面提供全家族视角的监控体验：

![Agent 编队网络与跨 Agent 协作时间线](./docs/fleet-overview.png)

- **SVG 贝塞尔谱系连线图**：主协调 Agent 居中/置顶，通过高对比谱系色弧线连接所有 Antigravity 子代理（琥珀金）与 DSH MCP Worker（青绿色）；每张成员卡片展示实时状态胶囊、模型、窗口占用进度条、消耗 Token、费用与执行耗时。
- **聚焦联动与一键钻取**：点击任意节点卡片即可将下方 **跨 Agent 协作时间线** 过滤为只看该成员的委派与回报往来；DSH Worker 卡片内置 **「查看 DSH 内部执行」** 按钮直接钻取日志。

---

## ⌨️ `/context` 命令与 ⚙️ 偏好设置

- **斜杠命令 `/context`**：在 Antigravity 对话中随时输入 `/context`，插件会立即唤起 **AGY Context** 侧边栏面板并在对话中输出简洁的上下文占比与活跃 DSH 调用概要。
- **偏好设置（Settings）**：点击右上角 **设置** 打开配置弹窗，所有偏好持久化于 `${PLUGIN_DATA}/preferences.json`，支持：
  - **界面语言**：简体中文 / English 实时切换；
  - **费用币种**：CNY (`¥`) / USD (`$`) 实时换算（含 DeepSeek 工作日峰谷倍价规则）；
  - **默认时间范围、时间线默认粒度/模式、耗时曲线开关、自动刷新间隔**（Off / 3s / 5s / 15s）。

![偏好设置弹窗](./docs/settings-modal.png)

---

## 注意事项与架构设计

- **100% 本地隐私安全**：所有解析、费用计算与可视化均在本地闭环完成，不发送任何外网请求或遥测数据；内置测试用例（`tests/agy-context.test.mjs`）及本 README 全部配图均由合成模拟数据生成，不含任何真实环境路径或会话内容。
- **按需加载、持久化摘要缓存与增量跳过**：列表扫描优先读取紧凑版 `transcript.jsonl`，仅在点击展开长条目时才从 `transcript_full.jsonl` 按需读取完整载荷（大分类与长轨迹自动分页）；跨会话洞察将轻量摘要持久化至 `${PLUGIN_DATA}/overview-cache.v1.json`，并通过 `revision` 指纹实现无变更秒级跳过与有界 LRU 缓存（DSH 128 / AGY 96）。
- **估算值与实际值对照**：上下文 7 分类采用启发式密度估算以便统一横向对比；当日志中存在模型返回 `actualInputTokens` / `actualCacheReadTokens` / `actualOutputTokens` 时，时间线与统计卡片会优先呈现实际计费数据。详细原理请查阅 [架构与数据流](./docs/architecture.md) 与 [模型定价映射说明](./docs/model-pricing-mapping.md)。

---

## 参考与致谢

- 深度参考上游仓库：[**bowenliang123/dsh-context**](https://github.com/bowenliang123/dsh-context)（Apache-2.0）。
  本项目借鉴并复刻了其优秀的 7 分类 / 8 环图视觉色板、上下文构成条与预留斜线区、时间线 Total/Delta/Overview/Duration 交互模型、以及文件/命令/编队双栏分析范式，并针对 **Antigravity MCP App + Hooks + Skill** 体系重做了完整工程实现，叠加了 **Execution Trajectory** 与 **DSH MCP 内部执行透视** 两大特色能力。

---

## 喜欢它？

如果 `agy-context` 帮你看清了 Agent 上下文窗口与 DSH MCP 调用里的每一个细节，欢迎在 [GitHub](https://github.com/godfatherqyx/agy-context) 点亮 ⭐——也欢迎提交 Issue 或 PR 一起完善它！

## 许可证

[Apache-2.0](./LICENSE)
