# Architecture & Data Flow

`agy-context` adapts the design principles of [`bowenliang123/dsh-context`](https://github.com/bowenliang123/dsh-context) to Antigravity's plugin architecture: **MCP App (`ui://`) + Lifecycle Hooks + Skill**, running 100% locally with zero network telemetry.

---

## High-Level Data Flow

```text
Antigravity Brain Logs                        DSH Session Store
~/.gemini/antigravity/brain/<id>/             ~/.dsh/sessions/<encoded-cwd>/<sid>/
  ├── .system_generated/logs/                   └── session.v4.jsonl.zstd
  │    ├── transcript.jsonl        (compact)         │
  │    └── transcript_full.jsonl   (on-demand)       │ multi-frame Zstd
  │                                                  │ (magic 28 B5 2F FD)
Antigravity Lifecycle Hooks                          ▼
(SessionStart / PreToolUse / PostToolUse / Stop)   [ dshParser.ts ]
  └─► track-context.mjs ──► ${PLUGIN_DATA}/live-index.json
                                 │                   │
                                 ▼                   ▼
                         [ agyParser.ts ] ◄── [ dshLinker.ts ]
                                 │
                                 ▼
                    [ overviewAggregator.ts ] + [ mcpServer.ts ]
                      ├── Entrypoint: open_context_dashboard (aux_pane)
                      ├── Entrypoint: open_context_insights  (global)
                      ├── Resource:   ui://agy-context/app.html (text/html;profile=mcp-app)
                      └── App-only:   agy_ctx_{overview,session_detail,step_content,dsh_session,preferences}
```

---

## Core Modules

### 1. Antigravity Transcript Parser (`src/server/agyParser.ts`)
- Reads compact `transcript.jsonl` (`scanAgySessions()` under `${AGY_HOME}/brain/<conversationId>/.system_generated/logs/`) for fast initial dashboard loads.
- Pairs parallel `tool_calls` emitted inside `PLANNER_RESPONSE` items with consecutive `GENERIC` execution steps in positional order and unwraps double-JSON-encoded argument strings.
- Parses `Created At:` / `Completed At:` timestamps and detects `CHECKPOINT` compaction boundaries, `invoke_subagent` delegations, file reads/writes/searches, and shell command executions (`run_command`).
- Builds both **Context Breakdown / Timeline / Browser** and the chronological **Execution Trajectory** (`trajectory: TrajectoryStep[]`).
- Loads full untruncated step payloads from `transcript_full.jsonl` lazily via `readAgyStepFullContent()` only when a user expands an item in Context Browser or Trajectory Replay.

### 2. Multi-Frame Zstd DSH Parser (`src/server/dshParser.ts`)
- DeepSeek Harness V4 durable session logs (`session.v4.jsonl.zstd`) are written as concatenated Zstd frames (often hundreds to thousands of frames per session).
- `decompressZstdFrames()` scans for the 4-byte Zstd frame magic (`0x28 0xb5 0x2f 0xfd`) and invokes Node.js 22+ built-in `zlib.zstdDecompressSync()` frame-by-frame—with lookahead retry for false-positive magic bytes inside payloads and tail-trim resilience when reading an actively growing log.
- **bounded LRU + persistent disk cache**:
  - Decoded `DshSessionDetail` objects are kept in a `MAX_CACHE = 128` in-memory LRU cache (`dshParser.ts`) while heavy `fullContentById` maps are kept in a separate `MAX_FULL_CONTENT_CACHE = 16` cache and skipped entirely during overview scans.
  - Compact per-session summaries (`SessionOverviewSummary`) are persisted to `${PLUGIN_DATA}/overview-cache.v1.json` (`CACHE_VERSION = 2`, 512-entry cap), keyed by `(size, mtimeMs, liveIndex)`.
  - `agy_ctx_overview` and `agy_ctx_session_detail` support a `revision` fast-path returning `{ unchanged: true, revision }` before parsing or serializing payloads when nothing on disk has changed.

### 3. Live & Historical DSH MCP Linker (`src/server/dshLinker.ts` & `src/hooks/trackContext.ts`)
- `hooks.json` registers `node ./dist/track-context.mjs` on:
  - `SessionStart`: records conversation metadata & workspace paths in `${PLUGIN_DATA}/live-index.json`.
  - `PreToolUse` (`call_mcp_tool|mcp_deepseek-harness_.*`): captures dispatched `task`, target `model`/`provider`/`cwd`, and start timestamp so in-flight DSH MCP calls appear immediately as `running`.
  - `PostToolUse` (`call_mcp_tool|mcp_deepseek-harness_.*`): captures returned `job_id`, `session_id`, `state`, and `elapsed_seconds`.
  - `Stop`: updates conversation completion timestamps.
- `dshLinker.ts` normalizes all `deepseek-harness` tool shapes (`dsh_run`, `dsh_task_start`, `dsh_task_status`, `dsh_task_result`), merges polling calls sharing the same `job_id`, and links each record to its decoded `DshSessionDetail` in `${DSH_HOME}/sessions/`.

### 4. MCP App Server & Single-File UI Bundle (`src/server/mcpServer.ts`, `scripts/build.mjs`)
- Built with `esbuild` into three standalone artifacts under `dist/`:
  - `dist/mcp-server.mjs`: stdio JSON-RPC MCP server.
  - `dist/track-context.mjs`: lightweight lifecycle hook handler.
  - `dist/app.html`: single-file React 18 MCP App bundle (`@modelcontextprotocol/ext-apps`) served as `ui://agy-context/app.html` (`mimeType: "text/html;profile=mcp-app"`).
- **Visibility Separation**:
  - Model/User-visible entrypoints: `open_context_dashboard` (`aux_pane`) and `open_context_insights` (`global`).
  - App-only backend data tools (`_meta.ui.visibility: ["app"]`): `agy_ctx_overview`, `agy_ctx_session_detail`, `agy_ctx_step_content`, `agy_ctx_dsh_session`, `agy_ctx_preferences`.
- **Host Integrations**: Adapts dynamically to Antigravity light/dark host themes via `applyDocumentTheme` & `applyHostStyleVariables`, and opens touched workspace files directly in Antigravity's side pane via `com.google.antigravity/toggle-aux-pane`.

---

## Privacy & Access Control Boundaries

- **Local-only**: `agy-context` makes no outbound network requests and embeds no analytics.
- **No protected files**: The parser only reads `${AGY_HOME}/brain/*/.system_generated/logs/transcript*.jsonl`, `${PLUGIN_DATA}/*.json`, and `${DSH_HOME}/sessions/**/*.jsonl.zstd`.
- **Configurable roots**: Override defaults using `AGY_HOME`, `DSH_HOME`, and `PLUGIN_DATA`.
