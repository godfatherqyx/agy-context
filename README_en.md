![Social preview](./docs/social-preview.png)

# agy-context

[简体中文](./README.md) · English

[![GitHub stars](https://img.shields.io/github/stars/godfatherqyx/agy-context?style=social)](https://github.com/godfatherqyx/agy-context)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](./LICENSE)
[![Node >= 22.15](https://img.shields.io/badge/Node.js-%3E%3D22.15-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Antigravity MCP App](https://img.shields.io/badge/Antigravity-MCP%20App-6366f1)](./plugin.json)

**A context insight, execution trajectory, and lifecycle management plugin for Antigravity — with built-in deep inspection of DeepSeek Harness (`deepseek-harness`) MCP runs.**

> 💡 **Reference & Attribution**: Designed after and inspired by [**bowenliang123/dsh-context**](https://github.com/bowenliang123/dsh-context) (Apache-2.0). `agy-context` adapts its visual language and analytics architecture to Antigravity's official **MCP App (`ui://`) + Lifecycle Hooks + Skill** system, while adding full **Execution Trajectory Replay** and **live + historical `deepseek-harness` MCP internal inspection**.

`agy-context` shows you exactly what your agent's context window is carrying, how it grows and compacts turn by turn, what it costs, and — whenever Antigravity delegates work to `deepseek-harness` MCP — everything that happened inside that DSH run:

- **Context Insights Page** — Cross-session global view in the left sidebar: KPI summary band, 7-day tokens & cost paired bars, 8-week activity heatmap, aggregate token/timing donuts, skill/tool/command/workspace tallies, and searchable session cards.
- **AGY Context Dashboard** — Per-session full dashboard for both Antigravity conversations and DSH sessions: 7-category composition bar, interactive Total/Delta timeline, Context Browser, Context Events, File Activity, and Command Executions.
- **Execution Trajectory Tab** — Chronological execution replay (`User → Thinking → Tool Args & Output → Reply → Compaction/Events → DSH MCP`) with inline **expandable nested DSH sub-trajectories**.
- **DSH MCP Deep Inspector** — Automatically links `dsh_run`, `dsh_task_start`, `dsh_task_status`, and `dsh_task_result` calls to `~/.dsh/sessions/.../session.v4.jsonl.zstd` via Node.js 22 native multi-frame Zstd decoding, exposing prompts, answers, internal steps, tool calls, context breakdown, and files/commands.
- **Agent Fleet Network** — Unifies the Antigravity coordinator, `invoke_subagent` workers, and all **DSH MCP workers** into a Bezier SVG lineage graph and cross-agent collaboration timeline.
- **`/context` Slash Command** — Type `/context` in chat to immediately open the **AGY Context** side pane and summarize current window occupancy.

---

## Requirements & Installation

### Requirements
- **Antigravity** (supporting MCP App `ui://` resources, `aux_pane` / `global` entrypoints, and Lifecycle Hooks)
- **Node.js >= 22.15** (includes built-in `zlib.zstdDecompressSync` for multi-frame DSH V4 logs)

### Build & Install

```bash
git clone https://github.com/godfatherqyx/agy-context.git
cd agy-context
npm install
npm run typecheck
npm run build
npm test
npm run install-plugin
```

`npm run install-plugin` bundles the single-file MCP App HTML, stdio server, and lifecycle hook handler, then installs the plugin to:

```text
~/.gemini/config/plugins/agy-context/
```

| Environment Variable | Default | Purpose |
| --- | --- | --- |
| `AGY_HOME` | `~/.gemini/antigravity` | Root directory for Antigravity `brain/` transcripts |
| `DSH_HOME` | `~/.dsh` | Root directory for DeepSeek Harness `sessions/` V4 logs |
| `PLUGIN_DATA` | `~/.gemini/config/plugin-data/agy-context` | Stores hook-written `live-index.json` and `preferences.json` |

---

## Five Entrypoints, One Story

| Surface | How to Open | The Question It Answers |
| --- | --- | --- |
| **Insights** | Left Sidebar → **Context Insights** | Daily usage & cost trends, cache hit rates, top skills/tools/commands, and quick jump into any session. |
| **Context** | Aux Pane `+` → **AGY Context** or `/context` | What fills the context window right now, how each request changed it, and what files/commands ran. |
| **Trajectory** | Top **Trajectory** Tab | Step-by-step chronological replay of thoughts, tool args/results, compactions, and inline DSH sub-trajectories. |
| **DSH MCP** | Top **DSH MCP** Tab | What prompt was sent to `deepseek-harness`, what DSH did internally step by step, and its token/cost breakdown. |
| **Fleet** | Top **Fleet** Tab | How the coordinator, subagents, and DSH MCP workers connect and exchange delegations/replies. |

---

## 🗂️ The Context Insights Page

Open **Context Insights** from the primary left navigation bar to inspect usage across **Today / 7d / 30d / All** and filter by **All Sources / Antigravity / DSH**:

![Context Insights Overview](./docs/context-insights.png)

| Section | The Question It Answers |
| --- | --- |
| **KPI Band** | Total active sessions (Antigravity + DSH), billed tokens, estimated cost (CNY/USD), cache hit rate, turns, tool calls, active wall time, and DSH MCP runs. |
| **7-Day Usage & Cost** | Paired daily bar chart showing billed tokens alongside estimated cost over the last 7 days. |
| **8-Week Activity Heatmap** | 56-day activity grid; click any day cell to scope the session list and stats to that day (click again to clear). |
| **Token Composition & Timing Donuts** | Cross-session split across the 8 billed ring categories (`System Prompt` through `Answers`) and wall time across Model, Tools, and Overhead. |
| **Skills / Tools / Commands / Workspaces** | Top tallies in the selected range; click a workspace item to filter sessions under that repository. |
| **Session Cards** | Searchable cards sortable by Recency, Billed Tokens, or Context Size, each displaying an inline 7-category bar and occupancy ratio. |

---

## 📊 The Context Tab

Open any session via `/context` or the side pane `+ → AGY Context`:

![Context Tab Overview](./docs/context-overview.png)

| Card | The Question It Answers |
| --- | --- |
| **Context Stats** | Steps, turns, answers, DSH MCP call count, estimated cost & cache hit rate, top tools/programs, and **Fleet** shortcut. |
| **Token Stats & Timing Stats** | Billed token split across 8 ring buckets and wall-time distribution across Model calls, Tool runs, and Overhead. |
| **Current Context** | What sits inside the context window right now across all 7 categories and reserve regions. |
| **Context Timeline** | Stacked per-step or per-turn evolution in Total/Delta/Overview modes, Duration curve, milestone flags, and ✨ Step Brief. |
| **Context Browser** | Collapsible 7-category breakdown with `Thinking / Tools / Answer` chips, search, lazy full-content loading, and `Formatted / Raw` toggle. |
| **Context Events** | Injections, `CHECKPOINT` compactions, skills, subagents, DSH MCP calls, and errors. |
| **File Activity & Command Executions** | Files read/written/searched with `+added / -removed` lines, and shell command rankings, exit codes, and output previews. |

> See [docs/model-pricing-mapping.md](./docs/model-pricing-mapping.md) for the exact rate catalog and DeepSeek peak/off-peak tariff rules.

### Token Stats & Timing Stats

![Token Stats and Timing Stats Cards](./docs/token-timing-stats.png)

- **Token Stats**: Breaks billed tokens down into 8 slices (`System Prompt`, `Tool Definitions`, `User Messages`, `Injected Context`, `Skill Injections`, `Tool Calls`, `Reasoning`, `Answers`) with hover-linked highlighting and an `Uncached Input / Cache Read / Output` strip.
- **Timing Stats**: Shows total active wall time, model inference time, tool execution time, overhead, average throughput (`tok/s`), and an execution **Timing Strip** plotting real timestamp spans.

### 🧱 Current Context — What's in the Window Now

![Current Context Stacked Bar](./docs/current-context.png)

A 7-color stacked composition bar scaled to the model's full context window, followed by two hatched reserve masks (**Compaction Headroom** and **Max Output Reserve**) and a red dashed **Auto-Compaction Trigger** line.

### 📈 Context Timeline — Growth, Delta Compactions & Step Brief

![Context Timeline in Delta Mode with Duration Curve](./docs/context-timeline-delta.png)

- **Step / Turn & Total / Delta**: Inspect every model request or aggregate by turn. In **Delta** mode, new tokens stack upward while compactions (e.g., Step `#6` reclaiming `-42.8k`) drop clearly below the baseline.
- **Overview, Wheel Zoom & 4-Way Metric Curve**: Squash long sessions to fit pane width; in Overview mode, use the **mouse wheel to zoom (`1×–16×`)**, `Shift+wheel` to pan, and `0 / + / -` or the `×N` chip to reset (in bar-chart mode, the vertical wheel pans horizontally). Switch the metric picker between **Duration**, **Throughput (`tok/s`)**, **Cache (`%`)**, and **None** (keeping the right-axis gutter stable).
- **Milestone Flags & Step Brief**: Flags highlight compactions, skills, subagents, DSH MCP delegations, max growth, longest step, and errors; click any bar to pin its **User / In / Response** brief and jump straight to **Trajectory**.

### 🧭 Context Browser — Open Any Request's Payload

![Context Browser with Expanded Markdown Tool Result](./docs/context-browser.png)

- **Hue-Tinted Categories & Delta Pills**: Group headers carry category accent hues and show signed per-turn delta badges when pinned to a step.
- **Source Chips & Assistant Kind Filters**: Rows surface source badges (`mcp:deepseek-harness`, `agy-runtime`, `skill:*`), and Assistant replies filter by `Thinking / Tools / Answer`.
- **Lazy Full-Content Loading**: Expanding an item fetches the untruncated payload from `transcript_full.jsonl` on demand with a **Formatted (Markdown) / Raw** toggle and direct **Inspect DSH Execution** links.

### ⚡ Context Events, 📁 File Activity & 🖥️ Command Executions

![Context Events Card](./docs/context-events.png)

- **Context Events**: Tracks workspace rule injections, skill loads, subagent spawns, DSH MCP dispatches, command failures, and `CHECKPOINT` compactions (`-42.8k`) with one-click trajectory step jumps.

![File Activity and Command Executions Cards](./docs/file-activity-commands.png)

- **File Activity**: Aggregates per-file `Read / Write / Search / Image` counts and `+added / -removed` line deltas. Expanding a row reveals every operation; clicking a file name opens it directly inside Antigravity via `com.google.antigravity/toggle-aux-pane`.
- **Command Executions**: Two-column layout pairing a clickable **Programs** distribution rail & **Slowest / Failing** shortcuts on the left with command intent descriptions (`description` / `toolSummary`), shell lines, exit codes, and previews on the right.

---

## 🧭 Execution Trajectory Replay (`Trajectory` Tab)

The **Trajectory** tab reassembles all events into a clean chronological trace:

![Execution Trajectory Replay with Inline DSH Sub-Trajectory](./docs/trajectory-replay.png)

- **End-to-End Trace**: Color-coded rail tracks `User` → `Thinking` → `Tools` → `DSH` → `Events` → `Errors` → `Answer`, complete with relative offsets (`+28.5s`), `T{turn}·#{step}`, durations, and tokens.
- **Inline Nested DSH Sub-Trajectory**: On any `DSH` node, click **Expand DSH Sub-Trajectory** to inspect DSH's internal `Reasoning`, `read_file`, `run_bash`, and final answer directly inside the main timeline.

---

## 🔌 DSH MCP Deep Inspector (`DSH MCP` Tab)

When Antigravity invokes `deepseek-harness` MCP, `agy-context` removes the black box completely:

![DSH MCP Deep Inspector](./docs/dsh-mcp-inspector.png)

- **Live Hook Tracking + Polling Consolidation**: `PreToolUse` / `PostToolUse` hooks capture in-flight calls in `${PLUGIN_DATA}/live-index.json`, automatically merging `dsh_run`, `dsh_task_start`, `dsh_task_status`, and `dsh_task_result` calls by `job_id` / `session_id`.
- **Native Multi-Frame Zstd Decoding**: Reads `~/.dsh/sessions/.../session.v4.jsonl.zstd` directly via Node.js 22+ built-in `zlib.zstdDecompressSync` with zero external binaries.
- **Full DSH Internal Breakdown**: Inspect dispatched **Task Prompt**, returned **Answer**, `provider · model`, 7-category context bar, Token/Timing donuts, internal Timeline, Internal Trajectory, DSH Context Browser (including System Prompts & Tool Schemas), DSH File Activity, and DSH Commands — or open any DSH session as a full primary session.

---

## 🚢 Agent Fleet Network (`Fleet` Tab)

Visualize multi-agent workflows combining the Antigravity coordinator, `invoke_subagent` subagents, and **DSH MCP Workers**:

![Agent Fleet Network and Collaboration Timeline](./docs/fleet-overview.png)

- **SVG Bezier Lineage Graph**: Connects parent coordinator nodes to Antigravity subagents (amber) and DSH workers (teal) with per-agent context occupancy bars, billed tokens, cost, and duration.
- **Cross-Agent Collaboration Timeline**: Filter delegations and replies per member and jump directly from any DSH worker card into the DSH Deep Inspector.

---

## ⌨️ `/context` Command & ⚙️ Settings

- **`/context` Command**: Run `/context` anytime in chat to open the **AGY Context** pane and output a concise window occupancy & active DSH call summary.
- **Settings**: Persist language (`简体中文` / `English`), currency (`CNY` / `USD`), default Insights range, Timeline granularity/mode, Duration Curve visibility, and live auto-refresh interval (`Off / 3s / 5s / 15s`) in `${PLUGIN_DATA}/preferences.json`.

![Preferences Settings Modal](./docs/settings-modal.png)

---

## Good to Know

- **100% Local & Privacy-Safe**: Zero telemetry or external network requests. All built-in tests (`tests/agy-context.test.mjs`) and every screenshot in this documentation are rendered from synthetic demo fixtures containing zero personal paths or real transcripts.
- **On-Demand Payloads, Disk Summary Cache & Revision Fast-Path**: Initial views parse compact `transcript.jsonl` and paginate long browser/trajectory lists, fetching full contents from `transcript_full.jsonl` only on row expansion. Overview summaries persist to `${PLUGIN_DATA}/overview-cache.v1.json` alongside a `revision` unchanged fast-path and bounded LRU caches (DSH 128 / AGY 96).
- **Further Technical Docs**: Read [docs/architecture.md](./docs/architecture.md) for data flow & parser internals, and [docs/model-pricing-mapping.md](./docs/model-pricing-mapping.md) for rate & peak/off-peak pricing rules.

---

## Reference & Acknowledgements

- Upstream Inspiration: [**bowenliang123/dsh-context**](https://github.com/bowenliang123/dsh-context) (Apache-2.0).
  `agy-context` adopts its 7-category / 8-ring color system, stacked composition bar with reserve hatches, Total/Delta/Overview timeline design, and multi-column Files/Commands/Fleet UX, re-engineered natively for **Antigravity MCP App + Hooks + Skill** with added **Execution Trajectory Replay** and **DSH MCP Deep Inspection**.

---

## Like It?

If `agy-context` helps you understand what your agent and DSH MCP calls are doing, a ⭐ on [GitHub](https://github.com/godfatherqyx/agy-context) is much appreciated — issues and PRs are welcome!

## License

[Apache-2.0](./LICENSE)
