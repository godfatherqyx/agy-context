import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import * as readline from 'node:readline'
import { fileURLToPath } from 'node:url'
import { fmtPct, fmtTokens } from '../shared/categories.js'
import { formatCost } from '../shared/pricing.js'
import type { DshSessionDetail, SessionSnapshot, UserPreferences } from '../shared/types.js'
import {
  getAgyRootDir,
  parseAgyTranscript,
  readAgyStepFullContent,
  scanAgySessions,
} from './agyParser.js'
import { getPluginDataDir, readLiveIndex } from './dshLinker.js'
import {
  findDshSessionFile,
  getDshHome,
  parseDshSessionWithContent,
} from './dshParser.js'
import { buildOverview, getCachedDshSummaries, getCachedSessionChoices } from './overviewAggregator.js'

const VERSION = '0.1.0'
const PROTOCOL_VERSION = '2024-11-05'
const APP_URI = 'ui://agy-context/app.html'
const HERE = dirname(fileURLToPath(import.meta.url))

const DEFAULT_PREFERENCES: UserPreferences = {
  locale: 'zh',
  currency: 'cny',
  defaultRange: '30d',
  defaultGranularity: 'step',
  defaultTimelineMode: 'total',
  showDurationCurve: true,
  autoRefreshMs: 5000,
}

function log(msg: string): void {
  process.stderr.write(`[agy-context] ${msg}\n`)
}

function readPreferences(pluginDataDir = getPluginDataDir()): UserPreferences {
  const fp = join(pluginDataDir, 'preferences.json')
  try {
    const raw = readFileSync(fp, 'utf8')
    return { ...DEFAULT_PREFERENCES, ...(JSON.parse(raw) as Partial<UserPreferences>) }
  } catch {
    return { ...DEFAULT_PREFERENCES }
  }
}

function writePreferences(patch: Partial<UserPreferences>, pluginDataDir = getPluginDataDir()): UserPreferences {
  const next = { ...readPreferences(pluginDataDir), ...patch }
  mkdirSync(pluginDataDir, { recursive: true })
  const fp = join(pluginDataDir, 'preferences.json')
  const tmp = `${fp}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8')
  renameSync(tmp, fp)
  return next
}

function loadAppHtml(): string {
  const override = process.env.AGY_CONTEXT_APP_HTML?.trim()
  const candidates = [
    ...(override ? [override] : []),
    join(HERE, 'app.html'),
    join(HERE, '..', '..', 'dist', 'app.html'),
  ]
  for (const p of candidates) {
    try {
      return readFileSync(p, 'utf8')
    } catch {
      // try next
    }
  }
  return '<!doctype html><html><body><p>agy-context app.html not built yet.</p></body></html>'
}

export const TOOLS = [
  {
    name: 'open_context_dashboard',
    title: 'AGY Context',
    description:
      'Open the AGY Context & DSH MCP dashboard in the side pane. Shows context window breakdown, token/cost/timing stats, request timeline, context browser, file activity, command executions, Agent Fleet network, and deep inspection of any DSH MCP calls.',
    inputSchema: {
      type: 'object',
      properties: {
        conversationId: {
          type: 'string',
          description: 'Optional Antigravity conversation ID to inspect (defaults to most recently active conversation).',
        },
        tab: {
          type: 'string',
          enum: ['insights', 'context', 'trajectory', 'dsh', 'fleet'],
          description: 'Optional initial tab to open.',
        },
        dshSessionId: {
          type: 'string',
          description: 'Optional DSH session ID to inspect directly.',
        },
      },
    },
    _meta: {
      ui: { resourceUri: APP_URI },
      'com.google.antigravity/ui': {
        entrypoints: [{ type: 'aux_pane', title: 'AGY Context' }],
      },
    },
  },
  {
    name: 'open_context_insights',
    title: 'Context Insights',
    description:
      'Open the cross-session Context Insights dashboard (7-day usage, 8-week heatmap, skill/tool/command tallies, and all Antigravity & DSH sessions).',
    inputSchema: {
      type: 'object',
      properties: {
        range: {
          type: 'string',
          enum: ['today', '7d', '30d', 'all'],
          description: 'Optional initial time range.',
        },
      },
    },
    _meta: {
      ui: { resourceUri: APP_URI },
      'com.google.antigravity/ui': {
        entrypoints: [{ type: 'global', title: 'Context Insights' }],
      },
    },
  },
  {
    name: 'agy_ctx_overview',
    title: 'Fetch Overview Data',
    description: 'App-only tool returning cross-session overview KPIs, heatmap, tallies, and session cards.',
    inputSchema: {
      type: 'object',
      properties: {
        range: { type: 'string', enum: ['today', '7d', '30d', 'all'] },
        sourceFilter: { type: 'string', enum: ['all', 'antigravity', 'dsh'] },
        day: { type: 'string' },
        revision: { type: 'string' },
      },
    },
    _meta: {
      ui: { visibility: ['app'] },
    },
  },
  {
    name: 'agy_ctx_session_detail',
    title: 'Fetch Session Telemetry',
    description: 'App-only tool returning full telemetry snapshot for an Antigravity or DSH session.',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string' },
        kind: { type: 'string', enum: ['antigravity', 'dsh'] },
        revision: { type: 'string' },
      },
    },
    _meta: {
      ui: { visibility: ['app'] },
    },
  },
  {
    name: 'agy_ctx_step_content',
    title: 'Fetch Full Step Content',
    description: 'App-only tool loading full untruncated content for a specific step or node.',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string' },
        kind: { type: 'string', enum: ['antigravity', 'dsh'] },
        itemId: { type: 'string' },
      },
      required: ['sessionId', 'itemId'],
    },
    _meta: {
      ui: { visibility: ['app'] },
    },
  },
  {
    name: 'agy_ctx_dsh_session',
    title: 'Inspect DSH Session',
    description: 'App-only tool decoding DSH V4 zstd session logs for deep internal execution inspection.',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string' },
        cwd: { type: 'string' },
        listOnly: { type: 'boolean' },
      },
    },
    _meta: {
      ui: { visibility: ['app'] },
    },
  },
  {
    name: 'agy_ctx_preferences',
    title: 'Manage Preferences',
    description: 'App-only tool to read or update agy-context UI preferences.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['get', 'set'] },
        patch: { type: 'object' },
      },
    },
    _meta: {
      ui: { visibility: ['app'] },
    },
  },
]

function dshDetailToSnapshot(d: DshSessionDetail): SessionSnapshot {
  return {
    id: d.id,
    kind: 'dsh',
    title: d.title || d.id,
    workspace: d.cwd,
    model: d.model,
    provider: d.provider,
    createdAt: d.createdAt,
    updatedAt: d.updatedAt,
    status: 'idle',
    turns: d.turns,
    steps: d.steps,
    humanInputs: d.turns,
    answers: d.requests.length,
    toolCalls: d.toolCalls,
    compactions: d.compactions,
    dshCallCount: 0,
    costUsd: d.costUsd,
    current: d.current,
    tokens: d.tokens,
    timing: d.timing,
    requests: d.requests,
    events: d.events,
    browserItems: d.browserItems,
    files: d.files,
    commands: d.commands,
    toolTally: d.toolTally,
    programTally: d.programTally,
    skillTally: {},
    fleet: {
      nodes: [
        {
          id: 'root',
          kind: 'dsh',
          label: d.title || d.id,
          role: 'DSH Session',
          model: d.model,
          provider: d.provider,
          status: 'idle',
          contextTokens: d.current.total,
          contextWindow: d.contextWindow,
          billedTokens: d.tokens.totalBilledTokens,
          costUsd: d.costUsd ?? undefined,
          steps: d.steps,
          durationMs: d.timing.wallMs,
          dshSessionId: d.id,
        },
      ],
      edges: [],
      events: [],
    },
    dshCalls: [],
    trajectory: d.trajectory,
  }
}

export interface ServerConfig {
  agyRoot?: string
  dshHome?: string
  pluginDataDir?: string
}

export function handleToolCall(
  name: string,
  args: Record<string, unknown>,
  cfg: ServerConfig = {},
): { content: Array<{ type: string; text: string }>; structuredContent?: unknown; isError?: boolean } {
  const agyRoot = cfg.agyRoot ?? getAgyRootDir()
  const dshHome = cfg.dshHome ?? getDshHome()
  const pluginDataDir = cfg.pluginDataDir ?? getPluginDataDir()
  const liveIndex = readLiveIndex(pluginDataDir)

  if (name === 'open_context_dashboard' || name === 'open_context_insights') {
    const agyEntries = scanAgySessions(agyRoot)
    const prefs = readPreferences(pluginDataDir)

    const requestedConvId = typeof args.conversationId === 'string' && args.conversationId.trim()
      ? args.conversationId.trim()
      : undefined
    const dshSessionId = typeof args.dshSessionId === 'string' && args.dshSessionId.trim()
      ? args.dshSessionId.trim()
      : undefined

    // Pick requested conversation, else most recent live conversation, else newest transcript
    let targetConv = requestedConvId ? agyEntries.find(e => e.conversationId === requestedConvId) : undefined
    if (!targetConv && agyEntries.length > 0) {
      const liveSorted = Object.values(liveIndex.conversations).sort((a, b) => b.updatedAt - a.updatedAt)
      for (const lc of liveSorted) {
        const hit = agyEntries.find(e => e.conversationId === lc.conversationId)
        if (hit) {
          targetConv = hit
          break
        }
      }
      if (!targetConv) targetConv = agyEntries[0]
    }

    const snap = targetConv ? parseAgyTranscript(targetConv, { liveIndex, dshHome }) : null
    const initialTab = name === 'open_context_insights'
      ? 'insights'
      : (typeof args.tab === 'string' ? args.tab : dshSessionId ? 'dsh' : 'context')

    const summaryLines: string[] = []
    if (name === 'open_context_insights') {
      const ov = buildOverview({
        range: (typeof args.range === 'string' ? args.range : prefs.defaultRange) as 'today' | '7d' | '30d' | 'all',
        agyRoot,
        dshHome,
        pluginDataDir,
      })
      if ('kpis' in ov) {
        summaryLines.push(
          `Context Insights opened: ${ov.kpis.sessionCount} sessions (${ov.kpis.antigravityCount} Antigravity, ${ov.kpis.dshCount} DSH).`,
          `Billed tokens: ${fmtTokens(ov.kpis.billedTokens)} | Cache hit: ${fmtPct(ov.kpis.cacheHitRate)} | Est. cost: ${formatCost(ov.kpis.costUsd, prefs.currency)} | DSH MCP runs: ${ov.kpis.dshMcpRuns}.`,
        )
      }
    } else if (snap) {
      const pct = snap.current.contextWindow > 0 ? snap.current.total / snap.current.contextWindow : 0
      summaryLines.push(
        `AGY Context opened for conversation ${snap.id} (${snap.title}).`,
        `Context window: ${fmtTokens(snap.current.total)} / ${fmtTokens(snap.current.contextWindow)} (${fmtPct(pct)}) | Model: ${snap.model ?? 'unknown'}.`,
        `Billed tokens: ${fmtTokens(snap.tokens.totalBilledTokens)} | Cache hit: ${fmtPct(snap.tokens.cacheHitRate)} | Est. cost: ${formatCost(snap.costUsd, prefs.currency)}.`,
        `Turns: ${snap.turns}, Steps: ${snap.steps}, Tool calls: ${snap.toolCalls}, Compactions: ${snap.compactions}, DSH MCP calls: ${snap.dshCallCount}.`,
      )
      if (snap.dshCalls.length > 0) {
        summaryLines.push(
          `DSH MCP calls: ${snap.dshCalls.map(c => `${c.toolName}(${c.state}${c.sessionId ? `, session=${c.sessionId}` : ''})`).join('; ')}.`,
        )
      }
    } else {
      summaryLines.push('AGY Context opened. No local conversation transcripts found yet.')
    }

    return {
      content: [{ type: 'text', text: summaryLines.join('\n') }],
      structuredContent: {
        initialTab,
        activeConversationId: snap?.id ?? null,
        activeDshSessionId: dshSessionId ?? null,
        preferences: prefs,
        availableSessions: getCachedSessionChoices(agyEntries, dshHome, pluginDataDir),
      },
    }
  }

  if (name === 'agy_ctx_overview') {
    const ov = buildOverview({
      range: (args.range as 'today' | '7d' | '30d' | 'all') || '30d',
      sourceFilter: (args.sourceFilter as 'all' | 'antigravity' | 'dsh') || 'all',
      day: typeof args.day === 'string' && args.day ? args.day : undefined,
      revision: typeof args.revision === 'string' && args.revision ? args.revision : undefined,
      agyRoot,
      dshHome,
      pluginDataDir,
    })
    if ('unchanged' in ov) {
      return {
        content: [{ type: 'text', text: 'Overview unchanged' }],
        structuredContent: ov,
      }
    }
    return {
      content: [{ type: 'text', text: `Overview: ${ov.kpis.sessionCount} sessions` }],
      structuredContent: ov,
    }
  }

  if (name === 'agy_ctx_session_detail') {
    const agyEntries = scanAgySessions(agyRoot)
    const reqId = typeof args.sessionId === 'string' && args.sessionId.trim() ? args.sessionId.trim() : undefined
    const reqKind = args.kind === 'dsh' ? 'dsh' : 'antigravity'
    const reqRev = typeof args.revision === 'string' && args.revision ? args.revision : undefined

    if (reqKind === 'dsh' && reqId) {
      const f = findDshSessionFile(reqId, undefined, dshHome)
      if (!f) {
        return { content: [{ type: 'text', text: `DSH session not found: ${reqId}` }], isError: true }
      }
      const revision = `dsh:${f.sessionId}:${f.size}:${f.mtimeMs}`
      if (reqRev && reqRev === revision) {
        return { content: [{ type: 'text', text: 'Session unchanged' }], structuredContent: { unchanged: true, revision } }
      }
      const parsed = parseDshSessionWithContent(f.filePath, { includeFullContent: false })
      if (!parsed) {
        return { content: [{ type: 'text', text: `DSH session not found: ${reqId}` }], isError: true }
      }
      const snap = { ...dshDetailToSnapshot(parsed.detail), revision }
      return {
        content: [{ type: 'text', text: `DSH session ${snap.id}` }],
        structuredContent: { snapshot: snap },
      }
    }

    const entry = reqId ? agyEntries.find(e => e.conversationId === reqId) : agyEntries[0]
    if (!entry) {
      return { content: [{ type: 'text', text: 'No Antigravity session found' }], isError: true }
    }
    const liveConv = liveIndex.conversations[entry.conversationId]
    const revision = `agy:${entry.conversationId}:${entry.size}:${entry.mtimeMs}:${liveConv?.updatedAt ?? 0}:${Object.keys(liveIndex.dshCalls).length}`
    if (reqRev && reqRev === revision) {
      return { content: [{ type: 'text', text: 'Session unchanged' }], structuredContent: { unchanged: true, revision } }
    }
    const snap = parseAgyTranscript(entry, { liveIndex, dshHome })
    if (!snap) {
      return { content: [{ type: 'text', text: `Failed to parse session ${entry.conversationId}` }], isError: true }
    }
    return {
      content: [{ type: 'text', text: `Session ${snap.id}` }],
      structuredContent: { snapshot: { ...snap, revision } },
    }
  }

  if (name === 'agy_ctx_step_content') {
    const sessionId = String(args.sessionId ?? '')
    const itemId = String(args.itemId ?? '')
    const kind = args.kind === 'dsh' ? 'dsh' : 'antigravity'

    if (kind === 'dsh') {
      const f = findDshSessionFile(sessionId, undefined, dshHome)
      const parsed = f ? parseDshSessionWithContent(f.filePath) : null
      const full = parsed?.fullContentById.get(itemId)
      const item = parsed?.detail.browserItems.find(b => b.id === itemId)
      if (!parsed || !full) {
        return { content: [{ type: 'text', text: `Item not found: ${itemId}` }], isError: true }
      }
      return {
        content: [{ type: 'text', text: `Loaded ${itemId}` }],
        structuredContent: {
          itemId,
          title: item?.title ?? itemId,
          cat: item?.cat ?? 'tool',
          tokens: item?.tokens ?? 0,
          content: full.content,
          args: full.args,
          output: full.output,
          status: full.status,
        },
      }
    }

    const stepMatch = itemId.match(/^agy-step-(\d+)$/)
    if (!stepMatch) {
      return { content: [{ type: 'text', text: `Unsupported itemId: ${itemId}` }], isError: true }
    }
    const res = readAgyStepFullContent(sessionId, Number(stepMatch[1]), agyRoot)
    if (!res) {
      return { content: [{ type: 'text', text: `Step not found: ${itemId}` }], isError: true }
    }
    return {
      content: [{ type: 'text', text: `Loaded ${itemId}` }],
      structuredContent: res,
    }
  }

  if (name === 'agy_ctx_dsh_session') {
    const listOnly = args.listOnly === true
    const sessionId = typeof args.sessionId === 'string' && args.sessionId.trim() ? args.sessionId.trim() : undefined
    const cwd = typeof args.cwd === 'string' && args.cwd.trim() ? args.cwd.trim() : undefined

    if (listOnly || !sessionId) {
      const summaries = getCachedDshSummaries(dshHome, pluginDataDir, 60)
      return {
        content: [{ type: 'text', text: `Found ${summaries.length} DSH sessions` }],
        structuredContent: { sessions: summaries },
      }
    }

    const found = findDshSessionFile(sessionId, cwd, dshHome)
    const parsed = found ? parseDshSessionWithContent(found.filePath) : null
    if (!parsed) {
      return {
        content: [{ type: 'text', text: `DSH session not found: ${sessionId}` }],
        structuredContent: { detail: null, missing: true, sessionId },
      }
    }
    return {
      content: [{ type: 'text', text: `DSH session ${parsed.detail.id} (${parsed.detail.steps} steps)` }],
      structuredContent: { detail: parsed.detail },
    }
  }

  if (name === 'agy_ctx_preferences') {
    const action = args.action === 'set' ? 'set' : 'get'
    const prefs =
      action === 'set' && args.patch && typeof args.patch === 'object'
        ? writePreferences(args.patch as Partial<UserPreferences>, pluginDataDir)
        : readPreferences(pluginDataDir)
    return {
      content: [{ type: 'text', text: JSON.stringify(prefs) }],
      structuredContent: { preferences: prefs },
    }
  }

  return {
    content: [{ type: 'text', text: `Unknown tool: ${name}` }],
    isError: true,
  }
}

export function handleJsonRpcMessage(
  msg: Record<string, unknown>,
  cfg: ServerConfig = {},
): Record<string, unknown> | null {
  const method = msg.method
  const id = msg.id
  const params = (msg.params && typeof msg.params === 'object' ? msg.params : {}) as Record<string, unknown>

  if (method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {
          tools: { listChanged: false },
          resources: { listChanged: false },
        },
        serverInfo: { name: 'agy-context', version: VERSION },
      },
    }
  }

  if (method === 'notifications/initialized' || method === 'initialized') {
    return null
  }

  if (method === 'ping') {
    return { jsonrpc: '2.0', id, result: {} }
  }

  if (method === 'resources/list') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        resources: [
          {
            uri: APP_URI,
            name: 'AGY Context Dashboard',
            mimeType: 'text/html;profile=mcp-app',
            _meta: {
              ui: {
                prefersBorder: false,
              },
            },
          },
        ],
      },
    }
  }

  if (method === 'resources/read') {
    const uri = String(params.uri ?? '')
    if (uri !== APP_URI) {
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32602, message: `Unknown resource URI: ${uri}` },
      }
    }
    const html = loadAppHtml()
    return {
      jsonrpc: '2.0',
      id,
      result: {
        contents: [
          {
            uri: APP_URI,
            mimeType: 'text/html;profile=mcp-app',
            text: html,
            _meta: {
              ui: {
                prefersBorder: false,
              },
            },
          },
        ],
      },
    }
  }

  if (method === 'tools/list') {
    return {
      jsonrpc: '2.0',
      id,
      result: { tools: TOOLS },
    }
  }

  if (method === 'tools/call') {
    const name = String(params.name ?? '')
    const args = (params.arguments && typeof params.arguments === 'object'
      ? params.arguments
      : {}) as Record<string, unknown>
    try {
      const res = handleToolCall(name, args, cfg)
      return {
        jsonrpc: '2.0',
        id,
        result: res,
      }
    } catch (err) {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: `Error: ${err instanceof Error ? err.message : String(err)}` }],
          isError: true,
        },
      }
    }
  }

  if (id !== undefined) {
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${String(method)}` },
    }
  }
  return null
}

function startStdioServer(): void {
  log(`v${VERSION} started (dshHome=${getDshHome()}, agyRoot=${getAgyRootDir()})`)
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
  rl.on('line', (line) => {
    const trimmed = line.trim()
    if (!trimmed) return
    let msg: Record<string, unknown>
    try {
      msg = JSON.parse(trimmed) as Record<string, unknown>
    } catch {
      log(`Invalid JSON line: ${trimmed.slice(0, 120)}`)
      return
    }
    try {
      const reply = handleJsonRpcMessage(msg)
      if (reply) {
        process.stdout.write(JSON.stringify(reply) + '\n')
      }
    } catch (err) {
      log(`Unhandled error: ${err instanceof Error ? err.message : String(err)}`)
      if (msg.id !== undefined) {
        process.stdout.write(
          JSON.stringify({
            jsonrpc: '2.0',
            id: msg.id,
            error: { code: -32603, message: err instanceof Error ? err.message : String(err) },
          }) + '\n',
        )
      }
    }
  })
}

const isEntrypoint = process.argv[1]?.endsWith('mcp-server.mjs') || process.argv[1]?.endsWith('mcpServer.ts')
if (isEntrypoint) {
  startStdioServer()
}
