---
name: context
description: Open the AGY Context dashboard to inspect current context composition, token/cost/timing stats, request timeline, file & command activity, Agent Fleet, and internal execution details of any DeepSeek Harness (DSH) MCP calls.
---

# `/context` — AGY Context & DSH MCP Inspector

When the user invokes `/context` or asks to inspect context usage, token cost, timeline, or what a `deepseek-harness` (`dsh_run` / `dsh_task_start`) MCP call did:

1. Call the `open_context_dashboard` tool on the `agy-context_context` MCP server (passing `conversationId` if known from `$ANTIGRAVITY_CONVERSATION_ID` or leaving arguments empty `{}`).
   - If the user specifically asks about cross-session statistics or overview, call `open_context_insights`.
   - If the user specifically asks to inspect a DSH MCP run, pass `tab: "dsh"` (and `dshSessionId` if known) to `open_context_dashboard`.
2. In your reply, summarize the concise metrics returned by the tool:
   - Current context window usage and percentage
   - Billed tokens, cache hit rate, and estimated cost
   - Turns, steps, tool calls, and compaction checkpoints
   - Any linked DSH MCP runs (`toolName`, `state`, `session_id`, and task summary)
