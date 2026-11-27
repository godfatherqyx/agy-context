# agy-context

[简体中文](./README.md) · English

**A context insight and management plugin for Antigravity, with deep inspection of DeepSeek Harness (`deepseek-harness`) MCP runs.**

> 💡 **Reference & Attribution**: This project is inspired by and modeled after [**bowenliang123/dsh-context**](https://github.com/bowenliang123/dsh-context) (Apache-2.0), adapted for Antigravity's official **MCP App + Lifecycle Hooks + Skill** architecture, and extended with **live linking and deep inspection of `deepseek-harness` MCP executions**.

---

## Features

### 1. Context Insights (Global Left-Sidebar View)
- **Cross-Session KPIs**: Aggregate billed tokens, estimated cost (CNY / USD, including DeepSeek peak/off-peak pricing), cache hit rate, turns, tool calls, active wall time, and DSH MCP invocations across `Today`, `7d`, `30d`, or `All`, filterable by source (`All`, `Antigravity`, `DSH`).
- **7-Day Bar Chart & 8-Week Activity Heatmap**: Click any day on the heatmap to filter sessions active on that date.
- **Aggregate Token & Timing Donuts**: Compare reasoning, answers, tool calls, system prompt, and model vs. tool wall time.
- **Skills / Tools / Commands Tallies & Session Cards**: Search and sort all Antigravity and DSH sessions by recent activity, billed tokens, or context size.

### 2. AGY Context Dashboard (Aux Pane & `/context` Slash Command)
- **Current Context Stacked Bar**: 7-category color breakdown (`System Prompt`, `Tool Definitions`, `User Messages`, `Injected Context`, `Skill Injections`, `Assistant`, `Tool Results`) with compaction headroom and output reserve markers.
- **Interactive Context Timeline**: Supports **Step / Turn** granularity, **Total / Delta** mode, compressed **Overview** mode, and **Duration Curve** overlay, with clickable step briefs (`User / In / Response`) and milestone flags (`Compaction`, `Skill`, `Model`, `Error`, `Subagent`, `DSH MCP`).
- **Context Browser**: Grouped by the 7 categories with search, `Thinking / Tools / Answer` assistant filters, and lazy full-content loading from `transcript_full.jsonl` (`Raw` / `Formatted` toggle).
- **Context Events / File Activity / Command Executions**: Tracks `CHECKPOINT` compactions, injections, and errors; counts Read / Written / Searched / Images operations with `+added/-removed` lines and one-click file opening via `com.google.antigravity/toggle-aux-pane`; tracks executed shell programs and exit codes.

### 3. DSH MCP Deep Inspector (Dedicated `DSH MCP` Tab)
Whenever Antigravity delegates tasks via `deepseek-harness` MCP (`dsh_run`, `dsh_task_start`, `dsh_task_status`, `dsh_task_result`):
- **Automatic Linking & Live Matching**: `PreToolUse` / `PostToolUse` hooks track in-flight calls and match them to local `~/.dsh/sessions/.../session.v4.jsonl.zstd` logs, merging polling calls (`dsh_task_status` / `dsh_task_result`) by `job_id`.
- **Native Multi-Frame Zstd Decoding**: Decodes DSH V4 `.jsonl.zstd` frames directly via Node.js built-in `zlib.zstdDecompressSync`.
- **Full DSH Internal Visibility**:
  - Original dispatched `task` prompt and returned `answer`;
  - DSH model/provider, context window usage, billed tokens, cache hit rate, cost, and 7-category bar;
  - DSH internal step timeline, internal tool calls (with JSON arguments and outputs), internal Context Browser (System Prompt, Tool Schemas, Messages), File Activity, and Command Executions;
  - Switch seamlessly between **Current Session Calls** and **All DSH Sessions**.

### 4. Agent Fleet Network (`Fleet` Tab)
- Unifies the Antigravity root coordinator, Antigravity subagents (`invoke_subagent`), and all **DSH MCP workers** into a single node graph and cross-agent collaboration timeline.

---

## Requirements

- **Antigravity** (with MCP App `ui://` support, `aux_pane`/`global` entrypoints, and Lifecycle Hooks)
- **Node.js >= 22.15** (built-in `zlib.zstdDecompressSync` support)

---

## Installation

```bash
git clone https://github.com/godfatherqyx/agy-context.git
cd agy-context
npm install
npm run typecheck
npm run build
npm test
npm run install-plugin
```

`npm run install-plugin` bundles the server, hook script, and single-file MCP App HTML, then installs the plugin into `~/.gemini/config/plugins/agy-context/`.

> Optional environment variables: `DSH_HOME` (defaults to `~/.dsh`) and `AGY_HOME` (defaults to `~/.gemini/antigravity`).

---

## Reference & Acknowledgements

- Inspired by and adapted from [**bowenliang123/dsh-context**](https://github.com/bowenliang123/dsh-context) (Apache-2.0), the official context insight and lifecycle management plugin for DeepSeek Harness.

---

## License

[Apache-2.0](./LICENSE)
