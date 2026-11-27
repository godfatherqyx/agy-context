# agy-context

简体中文 · [English](./README_en.md)

**面向 Antigravity 的上下文洞察与管理插件，内置对 DeepSeek Harness (`deepseek-harness`) MCP 调用的深度透视。**

> 💡 **参考与致谢**：本项目参考并致敬了优秀的 DeepSeek Harness 开源插件 [**bowenliang123/dsh-context**](https://github.com/bowenliang123/dsh-context)（Apache-2.0 协议），结合 Antigravity 官方 **MCP App + Lifecycle Hooks + Skill** 扩展体系进行适配与复刻，并在此基础上新增了 **DSH MCP 调用实时关联与内部执行透视** 能力。

---

## 核心功能

### 1. 上下文洞察（Context Insights / 左侧全局导航入口）
- **跨会话 KPI 总览**：按时间范围（今天 / 近 7 天 / 近 30 天 / 全部）与来源（全部 / Antigravity / DSH）汇总计费 Token、预估费用（支持人民币/美元及 DeepSeek 峰谷计价）、缓存命中率、轮次、工具调用数、活跃耗时与 DSH MCP 调用次数。
- **7 天柱状图与 8 周活动热力图**：点击热力图日期可直接筛选当天活跃会话。
- **计费 Token 构成与耗时环形图**：直观对比模型推理、回复、工具调用、系统提示词等占比。
- **技能 / 工具 / 命令排行与会话卡片**：支持按最近活跃、Token 总量或上下文大小排序和检索，点击卡片直接进入对应会话详情。

### 2. 上下文仪表板（AGY Context / 右侧辅助面板 & `/context` 命令）
- **当前上下文构成条**：7 类分类着色（系统提示词、工具定义、用户消息、注入内容、技能注入、助手消息、工具结果）及压缩/最大输出预留显示。
- **交互式上下文时间线**：支持 **Step / Turn** 粒度、**全量 / 增量（Delta）** 模式、**总览（Overview）** 压缩视图、**轮次色带** 与 **耗时曲线** 叠加，悬停或点击固定某一步的 `User / In / Response` 摘要与里程碑旗标（压缩、技能、切换模型、错误、子代理、DSH MCP）。
- **上下文浏览器（Context Browser）**：按 7 大类分组折叠，支持搜索、增量徽标与 Assistant `Thinking / Tools / Answer` 过滤；展开条目时按需从 `transcript_full.jsonl` 加载完整未截断内容（支持 Markdown 渲染 / Raw 切换）。
- **上下文事件 / 文件活动 / 命令执行**：追踪压缩 (`CHECKPOINT`)、注入、技能加载与错误事件；按 Read / Written / Searched / Images 统计文件增删行数，点击文件名可直接调用 `com.google.antigravity/toggle-aux-pane` 在 Antigravity 侧栏中打开对应文件；双栏展示命令统计、最慢/失败高亮、程序分布与退出码。

### 3. 执行轨迹回放（Trajectory Tab）
- **完整执行流回放**：按时间顺序展示 `用户输入 → 模型思考 → 工具调用与参数/结果 → 回复 → 压缩/注入事件 → DSH MCP 委派`，支持按类型与轮次筛选、关键字搜索、一键展开/收起及跳转上下文面板。
- **嵌套 DSH 子轨迹展开**：在轨迹中的任意 DSH MCP 节点上可直接点击「展开 DSH 内部执行轨迹」，原位查看 DSH 内部每一步思考与工具执行。

### 3. DSH MCP 深度透视（DSH MCP Tab · 本项目新增核心能力）
当你在 Antigravity 中通过 `deepseek-harness` MCP（`dsh_run`、`dsh_task_start`、`dsh_task_status`、`dsh_task_result`）委派任务给 DSH 干活时：
- **实时与历史自动关联**：通过 Antigravity `PreToolUse` / `PostToolUse` Hook 记录在途调用并匹配本地 `~/.dsh/sessions/.../session.v4.jsonl.zstd`（支持运行中任务实时追踪），同时自动合并同一 `job_id` 的轮询调用。
- **多帧 Zstd 日志直接解码**：使用 Node.js 内置 `zlib.zstdDecompressSync` 按帧解码 DSH V4 日志，无需依赖额外二进制工具。
- **完整透视 DSH 内部执行过程**：
  - 展示 Antigravity 下发的原始 `task` Prompt 与 DSH 返回的最终 `answer`；
  - 展示 DSH 使用的 `provider / model`、窗口占用、计费 Token、缓存命中率、预估费用与 7 类上下文构成条；
  - 提供 DSH 内部 **分步时间线**、**内部执行步骤与工具参数/输出**、**DSH 上下文构成（System Prompt / Tool Schemas / Messages）**、**DSH 文件活动** 与 **DSH 命令执行**；
  - 支持切换 **当前会话调用** 与 **全部 DSH 会话**，亦可一键将任意 DSH 会话作为主视图打开。

### 4. Agent 编队网络（Fleet Tab）
- 将当前 Antigravity 主协调 Agent、Antigravity 子代理（`invoke_subagent`）以及所有 **DSH MCP Worker** 统一呈现在编队节点图与跨 Agent 协作时间线上，清晰追踪每次委派与返回结果。

---

## 环境要求

- **Antigravity**（支持 MCP App `ui://`、`aux_pane` / `global` 入口及 Lifecycle Hooks）
- **Node.js >= 22.15**（需包含内置 `zlib.zstdDecompressSync` 用于解码 DSH V4 日志）

---

## 安装与构建

```bash
git clone https://github.com/godfatherqyx/agy-context.git
cd agy-context
npm install
npm run typecheck
npm run build
npm test
npm run install-plugin
```

`npm run install-plugin` 会自动构建产物并安装到：

```text
~/.gemini/config/plugins/agy-context/
```

> 可通过环境变量 `DSH_HOME` 指定自定义的 DSH 数据目录（默认 `~/.dsh`），通过 `AGY_HOME` 指定 Antigravity 数据目录（默认 `~/.gemini/antigravity`）。

---

## 使用方式

1. **斜杠命令 `/context`**：在 Antigravity 对话中输入 `/context`，即可唤起右侧 **AGY Context** 面板并输出当前会话上下文摘要。
2. **侧边栏 `+` 菜单**：在右侧辅助栏点击 `+` 并选择 **AGY Context**。
3. **左侧主导航**：点击 **Context Insights** 打开跨会话全局洞察视图。
4. **查看 DSH 调用详情**：点击顶部 **DSH 调用（DSH MCP）** 标签页，或在上下文浏览器 / Fleet 中点击 **查看 DSH 内部执行**。

---

## 参考与致谢

- 上游设计参考：[**bowenliang123/dsh-context**](https://github.com/bowenliang123/dsh-context)（DeepSeek Harness 官方推荐的上下文洞察与生命周期管理插件，本项目沿用了其仪表板结构、7 分类与 8 环色彩体系、时间线 Total/Delta 思路、以及部分文案与定价映射规则）。

---

## 许可证

[Apache-2.0](./LICENSE)
