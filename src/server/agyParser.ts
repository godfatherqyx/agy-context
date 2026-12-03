import { readFileSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  emptyCategoryMap,
  emptyRingMap,
  estimateTokensFromText,
} from '../shared/categories.js'
import { computeStepCostUsd, lookupModelRate } from '../shared/pricing.js'
import type {
  AssistantKind,
  BrowserItem,
  Category,
  CommandExecution,
  ContextBreakdown,
  ContextEvent,
  DshMcpCallRecord,
  FleetEdge,
  FleetNode,
  FleetSwimlaneEvent,
  OverviewSessionCard,
  RequestPoint,
  SessionSnapshot,
  StepContentResponse,
  TimingSpan,
  TrajectoryStep,
} from '../shared/types.js'
import {
  FileActivityTracker,
  allocateStepRing,
  bumpTally,
  ensureDayLedger,
  extractLineDelta,
  extractProgramsFromCommand,
  finalizeDayLedgers,
  parseCommandExitFromText,
} from './activityUtils.js'
import {
  enrichDshCalls,
  normalizeDshToolName,
  parseDshMcpResultBody,
  readLiveIndex,
  type LiveIndexFile,
} from './dshLinker.js'
import { getDshHome } from './dshParser.js'

export interface AgySessionEntry {
  conversationId: string
  transcriptPath: string
  fullTranscriptPath: string
  size: number
  mtimeMs: number
}

export function getAgyRootDir(): string {
  return process.env.AGY_HOME?.trim() || join(homedir(), '.gemini', 'antigravity')
}

export function scanAgySessions(agyRoot = getAgyRootDir()): AgySessionEntry[] {
  const brainDir = join(agyRoot, 'brain')
  let dirs: string[]
  try {
    dirs = readdirSync(brainDir)
  } catch {
    return []
  }

  const out: AgySessionEntry[] = []
  for (const d of dirs) {
    const tPath = join(brainDir, d, '.system_generated', 'logs', 'transcript.jsonl')
    const fullPath = join(brainDir, d, '.system_generated', 'logs', 'transcript_full.jsonl')
    try {
      const fst = statSync(tPath)
      if (!fst.isFile()) continue
      out.push({
        conversationId: d,
        transcriptPath: tPath,
        fullTranscriptPath: fullPath,
        size: fst.size,
        mtimeMs: fst.mtimeMs,
      })
    } catch {
      continue
    }
  }
  out.sort((a, b) => b.mtimeMs - a.mtimeMs)
  return out
}

export function unwrapArg(val: unknown): unknown {
  if (typeof val !== 'string') return val
  const trimmed = val.trim()
  if (!trimmed) return val
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  ) {
    try {
      return JSON.parse(trimmed)
    } catch {
      return val
    }
  }
  return val
}

export function unwrapArgsRecord(rawArgs: unknown): Record<string, unknown> {
  const unwrapped = unwrapArg(rawArgs)
  if (!unwrapped || typeof unwrapped !== 'object' || Array.isArray(unwrapped)) return {}
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(unwrapped as Record<string, unknown>)) {
    out[k] = unwrapArg(v)
  }
  return out
}

function parseGenericTimestamps(content: string): { createdMs?: number; completedMs?: number; body: string } {
  const lines = content.split('\n')
  let createdMs: number | undefined
  let completedMs: number | undefined
  let idx = 0

  while (idx < lines.length && idx < 6) {
    const line = lines[idx]
    const cm = line.match(/^Created At:\s*(.+)$/)
    const dm = line.match(/^Completed At:\s*(.+)$/)
    if (cm) {
      const t = Date.parse(cm[1].trim())
      if (Number.isFinite(t)) createdMs = t
      idx++
    } else if (dm) {
      const t = Date.parse(dm[1].trim())
      if (Number.isFinite(t)) completedMs = t
      idx++
    } else {
      break
    }
  }

  return {
    createdMs,
    completedMs,
    body: lines.slice(idx).join('\n').trim(),
  }
}

function stripUserRequestTags(content: string): string {
  const m = content.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/)
  return m ? m[1].trim() : content.trim()
}

function formatToolSummaryLine(name: string, args: Record<string, unknown>): string {
  if (name === 'run_command') return String(args.CommandLine ?? '').slice(0, 90)
  if (name === 'read_file' || name === 'write_file' || name === 'edit_file') return String(args.Path ?? '').slice(0, 90)
  if (name === 'call_mcp_tool') {
    return `${String(args.ServerName ?? '')}.${String(args.ToolName ?? '')}`
  }
  const keys = Object.keys(args)
  if (keys.length === 0) return ''
  return `${keys[0]}=${String(args[keys[0]] ?? '').slice(0, 60)}`
}

interface PendingToolCall {
  step: number
  turn: number
  name: string
  args: Record<string, unknown>
  rawArgs: string
  dispatchedAt: number
}

interface CacheEntry {
  sig: string
  snapshot: SessionSnapshot
}

const MAX_AGY_CACHE = 96
const agyCache = new Map<string, CacheEntry>()

export function parseAgyTranscript(
  entry: AgySessionEntry,
  opts?: { liveIndex?: LiveIndexFile; dshHome?: string },
): SessionSnapshot | null {
  const liveIndex = opts?.liveIndex ?? readLiveIndex()
  const dshHome = opts?.dshHome ?? getDshHome()
  const liveConv = liveIndex.conversations[entry.conversationId]

  const sig = `${entry.size}:${entry.mtimeMs}:${liveConv?.updatedAt ?? 0}:${Object.keys(liveIndex.dshCalls).length}`
  const cached = agyCache.get(entry.conversationId)
  if (cached && cached.sig === sig) return cached.snapshot

  let raw: string
  try {
    raw = readFileSync(entry.transcriptPath, 'utf8')
  } catch {
    return null
  }

  const rows: Array<Record<string, unknown>> = []
  for (const line of raw.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    try {
      rows.push(JSON.parse(trimmed) as Record<string, unknown>)
    } catch {
      // ignore partial trailing line
    }
  }
  if (rows.length === 0) return null

  let createdAt = entry.mtimeMs
  let updatedAt = 0
  let model = liveConv?.modelName
  let title = ''
  let turn = 0
  let humanInputs = 0
  let answers = 0
  let totalToolCalls = 0
  let compactions = 0

  let uncachedInputTokens = 0
  let cacheReadTokens = 0
  let outputTokens = 0
  let totalCostUsd = 0

  let genReasoningTokens = 0
  let genAnswerTokens = 0
  let genCallTokens = 0

  let modelMs = 0
  let toolsMs = 0
  let wallMs = 0
  const spans: TimingSpan[] = []

  const browserItems: BrowserItem[] = []
  const events: ContextEvent[] = []
  const requests: RequestPoint[] = []
  const fileTracker = new FileActivityTracker()
  const commands: CommandExecution[] = []
  const trajectory: TrajectoryStep[] = []
  const toolTally: Record<string, number> = {}
  const programTally: Record<string, number> = {}
  const skillTally: Record<string, number> = {}
  const rawDshCalls: DshMcpCallRecord[] = []
  const dailyMap = new Map<string, import('../shared/types.js').SessionDayLedger>()
  const dailyTurns = new Map<string, Set<number>>()
  const ensureDay = (ts: number) => ensureDayLedger(dailyMap, dailyTurns, ts > 0 ? ts : (updatedAt || entry.mtimeMs))

  const fleetNodes: FleetNode[] = []
  const fleetEdges: FleetEdge[] = []
  const fleetEvents: FleetSwimlaneEvent[] = []
  const subagentMap = new Map<string, FleetNode>()

  let pendingQueue: PendingToolCall[] = []
  let prevPlannerTime = 0
  let baselineSystemTokens = 0
  let baselineToolsTokens = 0
  let hasBaseline = false
  let activeCats = emptyCategoryMap()
  let prevReqCats = emptyCategoryMap()
  let prevReqTotal = 0
  let lastUserSummary = ''
  let lastIncomingNotes: string[] = []
  let latestActualContext = 0

  const syncToolFileAndCmd = (
    tc: PendingToolCall,
    genStepIdx: number,
    genTime: number,
    genDur: number,
    bodyText: string,
    isErr: boolean,
  ): { browserItemId: string; dshInfo?: { sessionId?: string; jobId?: string; state?: string; task?: string; answer?: string; model?: string } } => {
    const itemId = `agy-step-${genStepIdx}`
    const name = tc.name
    const args = tc.args

    if (name === 'read_file') {
      const p = String(args.Path ?? '')
      if (p) fileTracker.record(p, 'read', genStepIdx, genTime, name, { browserItemId: itemId })
      if (p.endsWith('/SKILL.md') || p.endsWith('SKILL.md')) {
        const segs = p.split('/')
        const skillName = segs.length >= 2 ? segs[segs.length - 2] : p
        bumpTally(skillTally, skillName)
        bumpTally(ensureDay(genTime).skillTally, skillName)
        const tok = estimateTokensFromText(bodyText)
        activeCats.skill += tok
        events.push({
          id: `agy-skill-${genStepIdx}`,
          kind: 'skill',
          step: genStepIdx,
          turn: tc.turn,
          time: genTime,
          title: `Skill loaded: ${skillName}`,
          source: p,
          tokenDelta: tok,
        })
      }
    } else if (name === 'mcp_agy-fast_fast_read_slices' || name === 'mcp_agy-fast_fast_quick_outline') {
      const paths = [
        ...(Array.isArray(args.paths) ? args.paths : []),
        ...(Array.isArray(args.outlines) ? args.outlines : []),
      ]
      for (const p of paths) {
        if (typeof p === 'string') fileTracker.record(p, 'read', genStepIdx, genTime, name, { browserItemId: itemId })
      }
      if (Array.isArray(args.slices)) {
        for (const sl of args.slices) {
          if (sl && typeof sl === 'object' && typeof (sl as { path?: unknown }).path === 'string') {
            fileTracker.record((sl as { path: string }).path, 'read', genStepIdx, genTime, name, { browserItemId: itemId })
          }
        }
      }
    } else if (name === 'write_file' || name === 'edit_file') {
      const p = String(args.Path ?? '')
      const d = extractLineDelta(args)
      if (p) {
        fileTracker.record(p, 'write', genStepIdx, genTime, name, {
          addedLines: d.added,
          removedLines: d.removed,
          browserItemId: itemId,
        })
      }
    } else if (name === 'mcp_agy-fast_fast_apply_edits') {
      if (Array.isArray(args.edits)) {
        for (const ed of args.edits) {
          if (!ed || typeof ed !== 'object') continue
          const edObj = ed as Record<string, unknown>
          const p = String(edObj.path ?? '')
          let added = 0
          let removed = 0
          if (typeof edObj.create === 'string') {
            added += edObj.create.split('\n').length
          } else if (Array.isArray(edObj.hunks)) {
            for (const hk of edObj.hunks) {
              if (!hk || typeof hk !== 'object') continue
              const hkObj = hk as Record<string, unknown>
              added += typeof hkObj.replacement === 'string' ? hkObj.replacement.split('\n').length : 0
              removed += typeof hkObj.target === 'string' ? hkObj.target.split('\n').length : 0
            }
          }
          if (p) {
            fileTracker.record(p, 'write', genStepIdx, genTime, name, {
              addedLines: added,
              removedLines: removed,
              browserItemId: itemId,
            })
          }
        }
      }
    } else if (name === 'mcp_agy-fast_fast_batch_search') {
      if (Array.isArray(args.queries)) {
        for (const q of args.queries) {
          if (!q || typeof q !== 'object') continue
          const qObj = q as Record<string, unknown>
          const p = String(qObj.path ?? args.cwd ?? '')
          if (p) fileTracker.record(p, 'search', genStepIdx, genTime, name, { browserItemId: itemId })
        }
      }
    } else if (name === 'run_command') {
      const cmd = String(args.CommandLine ?? '')
      const progs = extractProgramsFromCommand(cmd)
      const dl = ensureDay(genTime)
      for (const pr of progs) {
        bumpTally(programTally, pr)
        bumpTally(dl.programTally, pr)
      }
      const parsed = parseCommandExitFromText(bodyText)
      commands.push({
        id: `agy-cmd-${genStepIdx}`,
        step: genStepIdx,
        turn: tc.turn,
        time: genTime,
        durationMs: genDur,
        tool: name,
        command: cmd,
        description: typeof args.toolSummary === 'string' && args.toolSummary.trim() ? args.toolSummary.trim() : undefined,
        programs: progs,
        exitCode: parsed.exitCode,
        status: isErr ? 'error' : parsed.status,
        preview: bodyText.slice(0, 240),
        browserItemId: itemId,
      })
    } else if (name === 'mcp_agy-fast_fast_run_checks') {
      if (Array.isArray(args.commands)) {
        for (const c of args.commands) {
          if (!c || typeof c !== 'object') continue
          const cmd = String((c as Record<string, unknown>).command ?? '')
          const progs = extractProgramsFromCommand(cmd)
          const dl = ensureDay(genTime)
          for (const pr of progs) {
            bumpTally(programTally, pr)
            bumpTally(dl.programTally, pr)
          }
          const parsed = parseCommandExitFromText(bodyText)
          const cmdDesc =
            typeof (c as Record<string, unknown>).name === 'string' && String((c as Record<string, unknown>).name).trim()
              ? String((c as Record<string, unknown>).name).trim()
              : typeof args.toolSummary === 'string' && args.toolSummary.trim()
                ? args.toolSummary.trim()
                : undefined
          commands.push({
            id: `agy-cmd-${genStepIdx}-${commands.length}`,
            step: genStepIdx,
            turn: tc.turn,
            time: genTime,
            durationMs: genDur,
            tool: name,
            command: cmd,
            description: cmdDesc,
            programs: progs,
            exitCode: parsed.exitCode,
            status: isErr ? 'error' : parsed.status,
            preview: bodyText.slice(0, 240),
            browserItemId: itemId,
          })
        }
      }
    } else if (name === 'invoke_subagent') {
      const role = String(args.Role ?? args.TypeName ?? 'Subagent')
      const prompt = String(args.Prompt ?? '')
      const idMatch = bodyText.match(/conversationId["':\s]+([a-f0-9-]{8,})/i)
      const subId = idMatch?.[1] ?? `sub-${genStepIdx}`
      const node: FleetNode = {
        id: subId,
        kind: 'subagent',
        label: role,
        role: String(args.TypeName ?? 'subagent'),
        model: typeof args.Model === 'string' ? args.Model : undefined,
        status: isErr ? 'failed' : 'finished',
        parentId: 'root',
        durationMs: genDur,
        conversationId: idMatch?.[1],
      }
      subagentMap.set(subId, node)
      fleetEdges.push({ from: 'root', to: subId, kind: 'subagent', label: role })
      fleetEvents.push({
        id: `fl-sub-${genStepIdx}`,
        nodeId: 'root',
        nodeLabel: 'Root Agent',
        time: tc.dispatchedAt,
        step: genStepIdx,
        kind: 'delegation',
        summary: `Subagent ${role}: ${prompt.slice(0, 100)}`,
        detail: prompt,
        targetNodeId: subId,
      })
      fleetEvents.push({
        id: `fl-sub-ret-${genStepIdx}`,
        nodeId: subId,
        nodeLabel: role,
        time: genTime,
        step: genStepIdx,
        kind: isErr ? 'error' : 'reply',
        summary: bodyText.slice(0, 140),
        detail: bodyText,
      })
      events.push({
        id: `agy-sub-${genStepIdx}`,
        kind: 'agent',
        step: genStepIdx,
        turn: tc.turn,
        time: genTime,
        title: `Subagent: ${role}`,
        source: String(args.TypeName ?? 'subagent'),
        detail: prompt.slice(0, 160),
      })
    }

    // DSH MCP detection
    const dshTool = normalizeDshToolName(name, args)
    if (dshTool) {
      const innerArgs =
        name === 'call_mcp_tool'
          ? unwrapArgsRecord(args.Arguments ?? args.arguments)
          : args
      const resJson = parseDshMcpResultBody(bodyText)
      const jobId = typeof resJson?.job_id === 'string'
        ? resJson.job_id
        : typeof innerArgs.job_id === 'string'
          ? innerArgs.job_id
          : undefined
      const sessionId = typeof resJson?.session_id === 'string'
        ? resJson.session_id
        : typeof innerArgs.session_id === 'string'
          ? innerArgs.session_id
          : undefined
      const dshStateRaw = String(resJson?.state ?? (isErr ? 'failed' : 'finished'))
      const state: DshMcpCallRecord['state'] =
        dshStateRaw === 'running' || dshStateRaw === 'finished' || dshStateRaw === 'failed'
          ? dshStateRaw
          : 'unknown'
      const taskText = String(innerArgs.task ?? '')
      const dshCwd = typeof resJson?.cwd === 'string'
        ? resJson.cwd
        : typeof innerArgs.cwd === 'string'
          ? innerArgs.cwd
          : undefined
      const dshModel = typeof resJson?.model === 'string'
        ? resJson.model
        : typeof innerArgs.model === 'string'
          ? innerArgs.model
          : undefined
      const dshProvider = typeof resJson?.provider === 'string'
        ? resJson.provider
        : typeof innerArgs.provider === 'string'
          ? innerArgs.provider
          : undefined
      const elapsedSeconds = typeof resJson?.elapsed_seconds === 'number'
        ? resJson.elapsed_seconds
        : genDur > 0
          ? Math.round((genDur / 1000) * 10) / 10
          : undefined
      const answer = typeof resJson?.answer === 'string' ? resJson.answer : undefined
      const answerPreview = typeof resJson?.answer_preview === 'string' ? resJson.answer_preview : undefined
      const errors = Array.isArray(resJson?.errors) ? resJson!.errors.map(String) : undefined

      rawDshCalls.push({
        id: `dsh-call-${genStepIdx}`,
        step: genStepIdx,
        turn: tc.turn,
        toolName: dshTool,
        jobId,
        sessionId,
        task: taskText || (jobId ? `Poll ${dshTool} (${jobId})` : dshTool),
        cwd: dshCwd,
        requestedModel: dshModel,
        requestedProvider: dshProvider,
        permissionMode: typeof innerArgs.permission_mode === 'string' ? innerArgs.permission_mode : undefined,
        reasoningEffort: typeof innerArgs.reasoning_effort === 'string' ? innerArgs.reasoning_effort : undefined,
        state,
        startedAt: tc.dispatchedAt,
        endedAt: genTime,
        elapsedSeconds,
        answer,
        answerPreview,
        errors,
        pollCount: 1,
      })

      events.push({
        id: `agy-dsh-${genStepIdx}`,
        kind: 'dsh',
        step: genStepIdx,
        turn: tc.turn,
        time: genTime,
        title: `DSH MCP (${dshTool})${dshModel ? ` · ${dshModel}` : ''}`,
        source: sessionId || jobId,
        detail: (taskText || answerPreview || answer || '').slice(0, 160),
        dshSessionId: sessionId,
        dshJobId: jobId,
      })

      return { browserItemId: itemId, dshInfo: { sessionId, jobId, state, task: taskText, answer: answer ?? answerPreview, model: dshModel } }
    }

    return { browserItemId: itemId }
  }

  for (const row of rows) {
    const stepIdx = typeof row.step_index === 'number' ? row.step_index : 0
    const type = String(row.type ?? '')
    const content = typeof row.content === 'string' ? row.content : ''
    const ts = typeof row.created_at === 'string' ? Date.parse(row.created_at) : NaN
    const time = Number.isFinite(ts) ? ts : updatedAt || entry.mtimeMs
    if (time < createdAt) createdAt = time
    if (time > updatedAt) updatedAt = time

    if (type === 'USER_INPUT') {
      turn++
      humanInputs++
      pendingQueue = []
      const dl = ensureDay(time)
      dl.steps++
      dailyTurns.get(dl.day)?.add(turn)
      const userText = stripUserRequestTags(content)
      if (!title && userText) title = userText.replace(/\s+/g, ' ').slice(0, 72)
      lastUserSummary = userText.slice(0, 140)
      const tok = estimateTokensFromText(userText)
      activeCats.user += tok
      const itemId = `agy-step-${stepIdx}`
      browserItems.push({
        id: itemId,
        step: stepIdx,
        turn,
        time,
        cat: 'user',
        title: `User Turn ${turn}`,
        tokens: tok,
        preview: userText.slice(0, 260),
        hasMore: userText.length > 260 || content.length > 260,
      })
      trajectory.push({
        id: `traj-agy-user-${stepIdx}`,
        step: stepIdx,
        turn,
        time,
        kind: 'user',
        title: `User Turn ${turn}`,
        preview: userText.slice(0, 320),
        hasMore: userText.length > 320 || content.length > 320,
        tokens: tok,
        browserItemId: itemId,
      })
    } else if (type === 'SYSTEM_MESSAGE') {
      ensureDay(time).steps++
      const tok = estimateTokensFromText(content)
      activeCats.inject += tok
      lastIncomingNotes.push('system inject')
      const itemId = `agy-step-${stepIdx}`
      browserItems.push({
        id: itemId,
        step: stepIdx,
        turn: turn || 1,
        time,
        cat: 'inject',
        title: 'System Injection',
        tokens: tok,
        preview: content.slice(0, 260),
        hasMore: content.length > 260,
      })
      events.push({
        id: `agy-inj-${stepIdx}`,
        kind: 'inject',
        step: stepIdx,
        turn: turn || 1,
        time,
        title: 'System Message Injected',
        tokenDelta: tok,
        detail: content.slice(0, 140),
      })
      trajectory.push({
        id: `traj-agy-inj-${stepIdx}`,
        step: stepIdx,
        turn: turn || 1,
        time,
        kind: 'inject',
        title: 'System Message Injected',
        preview: content.slice(0, 320),
        hasMore: content.length > 320,
        tokens: tok,
        browserItemId: itemId,
      })
    } else if (type === 'CHECKPOINT') {
      compactions++
      const inTok = Number(row.input_tokens ?? 0) || 0
      const cacheTok = Number(row.cache_read_tokens ?? 0) || 0
      const outTok = Number(row.output_tokens ?? 0) || 0
      const stepCost = computeStepCostUsd(
        { uncached: inTok, cacheRead: cacheTok, cacheWrite: 0, output: outTok },
        model,
        undefined,
        time,
      )
      uncachedInputTokens += inTok
      cacheReadTokens += cacheTok
      outputTokens += outTok
      totalCostUsd += stepCost
      const summaryTok = estimateTokensFromText(content)
      const dl = ensureDay(time)
      dl.uncachedInputTokens += inTok
      dl.cacheReadTokens += cacheTok
      dl.outputTokens += outTok
      dl.billedTokens += inTok + cacheTok + outTok
      dl.costUsd += stepCost
      dl.requests++
      dl.steps++
      dailyTurns.get(dl.day)?.add(turn || 1)
      allocateStepRing(dl.byRing, activeCats, inTok + cacheTok, outTok, {
        reasoning: 0,
        answer: summaryTok,
        call: 0,
        assistantReasoning: genReasoningTokens,
        assistantAnswer: genAnswerTokens,
        assistantCall: genCallTokens,
      })
      const beforeTotal = Object.values(activeCats).reduce((a, b) => a + b, 0)
      const reclaimed = Math.max(0, beforeTotal - (baselineSystemTokens + baselineToolsTokens + summaryTok))
      activeCats = {
        system: baselineSystemTokens,
        tools: baselineToolsTokens,
        user: 0,
        inject: summaryTok,
        skill: 0,
        assistant: 0,
        tool: 0,
      }
      const itemId = `agy-step-${stepIdx}`
      browserItems.push({
        id: itemId,
        step: stepIdx,
        turn: turn || 1,
        time,
        cat: 'inject',
        title: 'Compaction Checkpoint',
        tokens: summaryTok,
        preview: content.slice(0, 260),
        hasMore: content.length > 260,
      })
      events.push({
        id: `agy-cmp-${stepIdx}`,
        kind: 'compaction',
        step: stepIdx,
        turn: turn || 1,
        time,
        title: 'Context Compaction Checkpoint',
        tokenDelta: reclaimed > 0 ? -reclaimed : undefined,
        detail: content.slice(0, 140),
      })
      trajectory.push({
        id: `traj-agy-cmp-${stepIdx}`,
        step: stepIdx,
        turn: turn || 1,
        time,
        kind: 'compaction',
        title: 'Context Compaction Checkpoint',
        preview: content.slice(0, 320),
        hasMore: content.length > 320,
        tokens: summaryTok,
        actualInputTokens: inTok + cacheTok,
        actualOutputTokens: outTok,
        browserItemId: itemId,
      })
    } else if (type === 'ERROR_MESSAGE') {
      ensureDay(time).steps++
      const errText = String(row.error ?? content ?? 'Error')
      events.push({
        id: `agy-err-${stepIdx}`,
        kind: 'error',
        step: stepIdx,
        turn: turn || 1,
        time,
        title: 'Execution Error',
        detail: errText.slice(0, 200),
      })
      trajectory.push({
        id: `traj-agy-err-${stepIdx}`,
        step: stepIdx,
        turn: turn || 1,
        time,
        kind: 'error',
        title: 'Execution Error',
        preview: errText.slice(0, 320),
        hasMore: errText.length > 320,
        tokens: 0,
      })
    } else if (type === 'PLANNER_RESPONSE') {
      const stepModel = typeof row.model === 'string' ? row.model : model
      if (model && stepModel && model !== stepModel) {
        events.push({
          id: `agy-mod-${stepIdx}`,
          kind: 'model',
          step: stepIdx,
          turn: turn || 1,
          time,
          title: `Model switched: ${model} -> ${stepModel}`,
          source: stepModel,
        })
      }
      if (stepModel) model = stepModel

      const inTok = Number(row.input_tokens ?? 0) || 0
      const cacheTok = Number(row.cache_read_tokens ?? 0) || 0
      const outTok = Number(row.output_tokens ?? 0) || 0
      const promptActual = inTok + cacheTok
      if (promptActual > 0) latestActualContext = promptActual

      const stepCost = computeStepCostUsd(
        { uncached: inTok, cacheRead: cacheTok, cacheWrite: 0, output: outTok },
        model,
        undefined,
        time,
      )
      uncachedInputTokens += inTok
      cacheReadTokens += cacheTok
      outputTokens += outTok
      totalCostUsd += stepCost

      const thinking = typeof row.thinking === 'string' ? row.thinking : ''
      const tcs = Array.isArray(row.tool_calls) ? row.tool_calls : []
      const tcNames: string[] = []
      const tcArgsList: string[] = []
      pendingQueue = []

      for (const rawTc of tcs) {
        if (!rawTc || typeof rawTc !== 'object') continue
        const tc = rawTc as Record<string, unknown>
        const tName = String(tc.name ?? 'tool')
        const args = unwrapArgsRecord(tc.args)
        const rawArgsStr = JSON.stringify(args)
        tcNames.push(tName)
        tcArgsList.push(`${tName}(${rawArgsStr.slice(0, 120)})`)
        totalToolCalls++
        bumpTally(toolTally, tName)
        pendingQueue.push({
          step: stepIdx,
          turn: turn || 1,
          name: tName,
          args,
          rawArgs: rawArgsStr,
          dispatchedAt: time,
        })
      }

      if (!hasBaseline && promptActual > 0) {
        hasBaseline = true
        const currentNonBaseline = activeCats.user + activeCats.inject + activeCats.skill
        const overhead = Math.max(0, promptActual - currentNonBaseline)
        baselineSystemTokens = Math.round(overhead * 0.45)
        baselineToolsTokens = Math.max(0, overhead - baselineSystemTokens)
        activeCats.system = baselineSystemTokens
        activeCats.tools = baselineToolsTokens
      }

      const rTok = estimateTokensFromText(thinking)
      const aTok = estimateTokensFromText(content)
      const cTok = estimateTokensFromText(tcArgsList.join('\n'))
      const msgTok = Math.max(outTok, rTok + aTok + cTok)

      genReasoningTokens += rTok
      genAnswerTokens += aTok
      genCallTokens += cTok
      activeCats.assistant += msgTok
      if (content.trim()) answers++

      const kinds: AssistantKind[] = []
      if (thinking) kinds.push('thinking')
      if (tcNames.length > 0) kinds.push('tools')
      if (content.trim()) kinds.push('answer')

      const itemId = `agy-step-${stepIdx}`
      browserItems.push({
        id: itemId,
        step: stepIdx,
        turn: turn || 1,
        time,
        cat: 'assistant',
        title: tcNames.length > 0 ? `Assistant -> ${tcNames.slice(0, 3).join(', ')}` : 'Assistant Response',
        tokens: msgTok,
        preview: (content || thinking || tcArgsList.join(', ')).slice(0, 260),
        hasMore: (content.length + thinking.length) > 260 || tcArgsList.length > 0,
        assistantKinds: kinds,
      })

      const mDur = prevPlannerTime > 0 && time > prevPlannerTime && time - prevPlannerTime < 600_000
        ? Math.max(200, Math.min(time - prevPlannerTime, 120_000))
        : 1200
      modelMs += mDur
      wallMs += mDur
      spans.push({ kind: 'model', start: time - mDur, end: time })
      prevPlannerTime = time

      const dlPlanner = ensureDay(time)
      dlPlanner.uncachedInputTokens += inTok
      dlPlanner.cacheReadTokens += cacheTok
      dlPlanner.outputTokens += outTok
      dlPlanner.billedTokens += inTok + cacheTok + outTok
      dlPlanner.costUsd += stepCost
      dlPlanner.requests++
      dlPlanner.steps++
      dlPlanner.toolCalls += tcs.length
      dlPlanner.modelMs += mDur
      dlPlanner.wallMs += mDur
      dailyTurns.get(dlPlanner.day)?.add(turn || 1)
      for (const tn of tcNames) bumpTally(dlPlanner.toolTally, tn)
      allocateStepRing(dlPlanner.byRing, activeCats, inTok + cacheTok, outTok, {
        reasoning: rTok,
        answer: aTok,
        call: cTok,
        assistantReasoning: genReasoningTokens,
        assistantAnswer: genAnswerTokens,
        assistantCall: genCallTokens,
      })

      if (thinking) {
        trajectory.push({
          id: `traj-agy-think-${stepIdx}`,
          step: stepIdx,
          turn: turn || 1,
          time,
          durationMs: mDur,
          kind: 'thinking',
          title: 'Model Thinking',
          preview: thinking.slice(0, 320),
          hasMore: thinking.length > 320 || content.length > 0,
          tokens: rTok,
          model,
          browserItemId: itemId,
        })
      }
      if (content.trim() || tcNames.length === 0) {
        trajectory.push({
          id: `traj-agy-ans-${stepIdx}`,
          step: stepIdx,
          turn: turn || 1,
          time,
          durationMs: !thinking ? mDur : undefined,
          kind: 'assistant',
          title: tcNames.length > 0 ? `Assistant -> ${tcNames.slice(0, 3).join(', ')}` : 'Assistant Response',
          preview: content.slice(0, 320),
          hasMore: content.length > 320 || thinking.length > 0,
          tokens: aTok || outTok,
          model,
          actualInputTokens: promptActual > 0 ? promptActual : undefined,
          actualCacheReadTokens: cacheTok > 0 ? cacheTok : undefined,
          actualOutputTokens: outTok > 0 ? outTok : undefined,
          browserItemId: itemId,
        })
      }

      const cats = { ...activeCats }
      const tot = Object.values(cats).reduce((a, b) => a + b, 0)
      const deltaCats = emptyCategoryMap()
      for (const k of Object.keys(cats) as Category[]) {
        deltaCats[k] = cats[k] - prevReqCats[k]
      }
      const deltaTotal = tot - prevReqTotal
      prevReqCats = cats
      prevReqTotal = tot

      requests.push({
        step: stepIdx,
        turn: turn || 1,
        time,
        durationMs: mDur,
        model,
        categories: cats,
        deltaCategories: deltaCats,
        total: tot,
        deltaTotal,
        actualInputTokens: promptActual > 0 ? promptActual : undefined,
        actualCacheReadTokens: cacheTok > 0 ? cacheTok : undefined,
        actualOutputTokens: outTok > 0 ? outTok : undefined,
        brief: {
          user: lastUserSummary || undefined,
          incoming: lastIncomingNotes.slice(0, 4).join(', ') || undefined,
          response: (content || tcNames.join(', ')).slice(0, 140),
          tools: tcNames,
        },
        milestones: [],
      })
      lastIncomingNotes = []
    } else if (type === 'GENERIC') {
      const parsedGen = parseGenericTimestamps(content)
      const genStart = parsedGen.createdMs ?? time
      const genEnd = parsedGen.completedMs ?? genStart
      const dur = Math.max(0, genEnd - genStart)
      toolsMs += dur
      wallMs += dur
      const dlGen = ensureDay(genEnd || time)
      dlGen.steps++
      dlGen.toolsMs += dur
      dlGen.wallMs += dur
      if (dur > 0) spans.push({ kind: 'tools', start: genStart, end: genEnd })
      if (requests.length > 0 && dur > 0) {
        requests[requests.length - 1].durationMs += dur
      }

      const tc = pendingQueue.shift()
      const toolName = tc?.name ?? 'tool_output'
      const bodyText = parsedGen.body || content
      const tok = estimateTokensFromText(bodyText)
      activeCats.tool += tok
      lastIncomingNotes.push(toolName)

      const isErr = /^Encountered error|^Command exited with code [1-9]/m.test(bodyText)
      const linked = tc
        ? syncToolFileAndCmd(tc, stepIdx, genEnd, dur, bodyText, isErr)
        : { browserItemId: `agy-step-${stepIdx}` }

      browserItems.push({
        id: linked.browserItemId,
        step: stepIdx,
        turn: turn || 1,
        time: genEnd,
        cat: 'tool',
        title: toolName,
        subtitle: tc ? formatToolSummaryLine(toolName, tc.args) : undefined,
        tokens: tok,
        preview: bodyText.slice(0, 260),
        hasMore: bodyText.length > 260 || content.length > 260,
        toolName,
        toolStatus: isErr ? 'error' : 'ok',
        dshSessionId: linked.dshInfo?.sessionId,
        dshJobId: linked.dshInfo?.jobId,
        dshState: linked.dshInfo?.state,
      })

      const sourceLabel = toolName.startsWith('mcp_')
        ? `mcp:${toolName.replace(/^mcp_/, '').split('_')[0]}`
        : toolName === 'call_mcp_tool'
          ? `mcp:${String(tc?.args.ServerName ?? 'mcp')}`
          : 'agy-builtin'

      trajectory.push({
        id: `traj-agy-tool-${stepIdx}`,
        step: stepIdx,
        turn: turn || 1,
        time: genEnd,
        durationMs: dur > 0 ? dur : undefined,
        kind: linked.dshInfo ? 'dsh' : 'tool',
        title: linked.dshInfo ? `DSH MCP · ${String(tc?.args.ToolName ?? toolName)}` : toolName,
        subtitle: tc ? formatToolSummaryLine(toolName, tc.args) : undefined,
        preview: bodyText.slice(0, 320),
        hasMore: bodyText.length > 320 || content.length > 320 || (tc?.rawArgs.length ?? 0) > 120,
        tokens: tok,
        toolName,
        toolSource: sourceLabel,
        toolStatus: linked.dshInfo?.state === 'running' ? 'running' : isErr ? 'error' : 'ok',
        argsPreview: tc?.rawArgs,
        browserItemId: linked.browserItemId,
        dshSessionId: linked.dshInfo?.sessionId,
        dshJobId: linked.dshInfo?.jobId,
        dshState: linked.dshInfo?.state,
        dshTask: linked.dshInfo?.task,
        dshAnswer: linked.dshInfo?.answer,
        dshModel: linked.dshInfo?.model,
      })
    }
  }

  // Add system + tools baseline nodes into browserItems so Context Browser shows all 7 categories
  if (baselineSystemTokens > 0) {
    browserItems.unshift({
      id: `agy-sys-baseline`,
      step: 1,
      turn: 1,
      time: createdAt,
      cat: 'system',
      title: 'Antigravity System Prompt & Rules (inferred baseline)',
      tokens: baselineSystemTokens,
      preview: 'System instructions, environment metadata, and active rules.',
      hasMore: false,
    })
  }
  if (baselineToolsTokens > 0) {
    const toolList = Object.keys(toolTally)
    browserItems.unshift({
      id: `agy-tools-baseline`,
      step: 1,
      turn: 1,
      time: createdAt,
      cat: 'tools',
      title: `Tool Schemas (${toolList.length} used + built-in)`,
      tokens: baselineToolsTokens,
      preview: toolList.join(', ') || 'Built-in workspace & MCP tool definitions',
      hasMore: false,
    })
  }

  const enrichedDshCalls = enrichDshCalls(rawDshCalls, entry.conversationId, liveIndex, dshHome)
  for (const dc of enrichedDshCalls) {
    ensureDay(dc.startedAt || updatedAt).dshCalls++
  }

  for (const tr of trajectory) {
    if (tr.kind !== 'dsh') continue
    const match = enrichedDshCalls.find(
      dc => (tr.dshJobId && dc.jobId === tr.dshJobId) || (tr.dshSessionId && dc.sessionId === tr.dshSessionId) || dc.step === tr.step,
    )
    if (match) {
      tr.dshSessionId = tr.dshSessionId || match.sessionId
      tr.dshModel = match.dshSummary?.model || match.requestedModel || tr.dshModel
      tr.dshSteps = match.dshSummary?.steps
      tr.dshToolCalls = match.dshSummary?.toolCalls
    }
  }

  // Add DSH MCP workers to Fleet
  const rate = lookupModelRate(model)
  const totalInput = uncachedInputTokens + cacheReadTokens
  const totalBilledTokens = totalInput + outputTokens
  const cacheHitRate = totalInput > 0 ? cacheReadTokens / totalInput : 0
  const sumCats = Object.values(activeCats).reduce((a, b) => a + b, 0)
  const contextUsed = latestActualContext > 0 ? latestActualContext : sumCats

  const rootFleetNode: FleetNode = {
    id: 'root',
    kind: 'root',
    label: title || entry.conversationId.slice(0, 8),
    role: 'Antigravity Coordinator',
    model,
    status: enrichedDshCalls.some(c => c.state === 'running') ? 'running' : 'idle',
    contextTokens: contextUsed,
    contextWindow: rate.contextWindow,
    billedTokens: totalBilledTokens,
    costUsd: totalBilledTokens > 0 ? totalCostUsd : undefined,
    steps: rows.length,
    durationMs: wallMs,
    conversationId: entry.conversationId,
  }
  fleetNodes.push(rootFleetNode, ...subagentMap.values())

  for (const dc of enrichedDshCalls) {
    const dshNodeId = `dsh-${dc.jobId || dc.sessionId || dc.id}`
    const existing = fleetNodes.find(n => n.id === dshNodeId)
    if (!existing) {
      fleetNodes.push({
        id: dshNodeId,
        kind: 'dsh',
        label: dc.dshSummary?.title || `DSH ${dc.jobId || dc.sessionId?.slice(0, 10) || dc.toolName}`,
        role: `DSH MCP (${dc.toolName})`,
        model: dc.dshSummary?.model || dc.requestedModel,
        provider: dc.dshSummary?.provider || dc.requestedProvider,
        status: dc.state === 'unknown' ? 'finished' : dc.state,
        parentId: 'root',
        contextTokens: dc.dshSummary?.currentTotal,
        contextWindow: dc.dshSummary?.contextWindow,
        billedTokens: dc.dshSummary?.billedTokens,
        costUsd: dc.dshSummary?.costUsd ?? undefined,
        steps: dc.dshSummary?.steps,
        durationMs: dc.elapsedSeconds ? dc.elapsedSeconds * 1000 : undefined,
        dshSessionId: dc.sessionId,
        dshJobId: dc.jobId,
      })
      fleetEdges.push({
        from: 'root',
        to: dshNodeId,
        kind: 'dsh',
        label: dc.dshSummary?.model || dc.requestedModel || 'DSH',
      })
    }

    fleetEvents.push({
      id: `fl-dsh-req-${dc.id}`,
      nodeId: 'root',
      nodeLabel: 'Antigravity',
      time: dc.startedAt,
      step: dc.step,
      kind: 'delegation',
      summary: `[${dc.toolName}] ${dc.task.slice(0, 110)}`,
      detail: dc.task,
      targetNodeId: dshNodeId,
      dshSessionId: dc.sessionId,
      dshJobId: dc.jobId,
    })

    if (dc.endedAt || dc.answer || dc.errors?.length) {
      fleetEvents.push({
        id: `fl-dsh-res-${dc.id}`,
        nodeId: dshNodeId,
        nodeLabel: dc.dshSummary?.model || dc.requestedModel || 'DSH Worker',
        time: dc.endedAt ?? dc.startedAt,
        step: dc.step,
        kind: dc.state === 'failed' ? 'error' : 'reply',
        summary: (dc.answer || dc.answerPreview || dc.errors?.join('; ') || dc.state).slice(0, 140),
        detail: dc.answer || dc.answerPreview || dc.errors?.join('\n'),
        dshSessionId: dc.sessionId,
        dshJobId: dc.jobId,
      })
    }
  }

  fleetEvents.sort((a, b) => a.time - b.time)

  // Attach milestone markers onto requests
  for (const ev of events) {
    const req = requests.find(r => r.step >= ev.step) ?? requests[requests.length - 1]
    if (!req) continue
    if (ev.kind === 'compaction' || ev.kind === 'skill' || ev.kind === 'model' || ev.kind === 'error' || ev.kind === 'agent' || ev.kind === 'dsh') {
      req.milestones.push({
        kind: ev.kind,
        label: ev.title,
        detail: ev.detail,
      })
    }
  }
  if (requests.length > 2) {
    let maxDurReq = requests[0]
    let maxGrowthReq = requests[0]
    for (const r of requests) {
      if (r.durationMs > maxDurReq.durationMs) maxDurReq = r
      if (r.deltaTotal > maxGrowthReq.deltaTotal) maxGrowthReq = r
    }
    if (maxDurReq.durationMs > 2000) {
      maxDurReq.milestones.push({ kind: 'longest', label: 'Longest Step' })
    }
    if (maxGrowthReq.deltaTotal > 500) {
      maxGrowthReq.milestones.push({ kind: 'growth', label: 'Largest Growth' })
    }
  }

  const byRing = emptyRingMap()
  byRing.system = activeCats.system
  byRing.tools = activeCats.tools
  byRing.user = activeCats.user
  byRing.inject = activeCats.inject
  byRing.skill = activeCats.skill
  byRing.toolCalls = activeCats.tool + genCallTokens
  byRing.thinking = genReasoningTokens
  byRing.answers = genAnswerTokens

  const current: ContextBreakdown = {
    system: activeCats.system,
    tools: activeCats.tools,
    user: activeCats.user,
    inject: activeCats.inject,
    skill: activeCats.skill,
    assistant: activeCats.assistant,
    assistantReasoning: genReasoningTokens,
    assistantAnswerTokens: genAnswerTokens,
    assistantCallTokens: genCallTokens,
    tool: activeCats.tool,
    total: contextUsed,
    contextWindow: rate.contextWindow,
    maxOutputTokens: rate.maxOutputTokens,
  }

  const workspace =
    liveConv?.workspacePaths?.[0] ||
    liveConv?.cwd ||
    enrichedDshCalls.find(d => d.cwd)?.cwd ||
    'Antigravity'

  const snapshot: SessionSnapshot = {
    id: entry.conversationId,
    kind: 'antigravity',
    title: title || entry.conversationId.slice(0, 12),
    workspace,
    model,
    createdAt,
    updatedAt: Math.max(updatedAt, liveConv?.updatedAt ?? 0),
    status: enrichedDshCalls.some(d => d.state === 'running') ? 'running' : 'idle',
    turns: turn || 1,
    steps: rows.length,
    humanInputs,
    answers,
    toolCalls: totalToolCalls,
    compactions,
    dshCallCount: enrichedDshCalls.length,
    costUsd: totalBilledTokens > 0 ? totalCostUsd : null,
    priceInfo: model
      ? {
          provider: 'antigravity',
          model,
          hitPerM: rate.hit,
          missPerM: rate.miss,
          writePerM: rate.write,
          outPerM: rate.out,
        }
      : undefined,
    current,
    tokens: {
      uncachedInputTokens,
      cacheReadTokens,
      cacheWriteTokens: 0,
      outputTokens,
      totalBilledTokens,
      cacheHitRate,
      byRing,
    },
    timing: {
      wallMs,
      modelMs,
      toolsMs,
      otherMs: Math.max(0, wallMs - modelMs - toolsMs),
      calls: requests.length,
      toolCalls: totalToolCalls,
      avgTps: modelMs > 0 && outputTokens > 0 ? Math.round((outputTokens / (modelMs / 1000)) * 10) / 10 : null,
      spans,
    },
    requests,
    events,
    browserItems,
    files: fileTracker.toArray(),
    commands,
    toolTally,
    programTally,
    skillTally,
    fleet: {
      nodes: fleetNodes,
      edges: fleetEdges,
      events: fleetEvents,
    },
    dshCalls: enrichedDshCalls,
    trajectory,
    dailyLedger: finalizeDayLedgers(dailyMap, dailyTurns),
  }

  if (agyCache.size >= MAX_AGY_CACHE) {
    const first = agyCache.keys().next().value
    if (first) agyCache.delete(first)
  }
  agyCache.set(entry.conversationId, { sig, snapshot })
  return snapshot
}

export function agySnapshotToOverviewCard(s: SessionSnapshot): OverviewSessionCard {
  return {
    id: s.id,
    kind: 'antigravity',
    title: s.title,
    workspace: s.workspace || 'Antigravity',
    model: s.model,
    provider: s.provider,
    updatedAt: s.updatedAt,
    createdAt: s.createdAt,
    turns: s.turns,
    steps: s.steps,
    billedTokens: s.tokens.totalBilledTokens,
    cacheHitRate: s.tokens.cacheHitRate,
    costUsd: s.costUsd,
    contextUsed: s.current.total,
    contextWindow: s.current.contextWindow,
    categories: {
      system: s.current.system,
      tools: s.current.tools,
      user: s.current.user,
      inject: s.current.inject,
      skill: s.current.skill,
      assistant: s.current.assistant,
      tool: s.current.tool,
    },
    dshCallCount: s.dshCallCount,
    status: s.status,
  }
}

export function readAgyStepFullContent(
  conversationId: string,
  stepIdx: number,
  agyRoot = getAgyRootDir(),
): StepContentResponse | null {
  const logsDir = join(agyRoot, 'brain', conversationId, '.system_generated', 'logs')
  const fullPath = join(logsDir, 'transcript_full.jsonl')
  const compactPath = join(logsDir, 'transcript.jsonl')

  const readRows = (p: string): Array<Record<string, unknown>> => {
    try {
      const txt = readFileSync(p, 'utf8')
      const out: Array<Record<string, unknown>> = []
      for (const l of txt.split('\n')) {
        if (!l.trim()) continue
        try {
          out.push(JSON.parse(l) as Record<string, unknown>)
        } catch {
          // ignore
        }
      }
      return out
    } catch {
      return []
    }
  }

  let rows = readRows(fullPath)
  if (rows.length === 0) rows = readRows(compactPath)
  const targetIdx = rows.findIndex(r => r.step_index === stepIdx)
  if (targetIdx < 0) return null

  const row = rows[targetIdx]
  const type = String(row.type ?? '')
  const content = typeof row.content === 'string' ? row.content : ''

  if (type === 'USER_INPUT') {
    const clean = stripUserRequestTags(content)
    return {
      itemId: `agy-step-${stepIdx}`,
      title: `User Step ${stepIdx}`,
      cat: 'user',
      tokens: estimateTokensFromText(clean),
      content: clean,
    }
  }
  if (type === 'SYSTEM_MESSAGE' || type === 'CHECKPOINT') {
    return {
      itemId: `agy-step-${stepIdx}`,
      title: type === 'CHECKPOINT' ? 'Compaction Checkpoint' : 'System Injection',
      cat: 'inject',
      tokens: estimateTokensFromText(content),
      content,
    }
  }
  if (type === 'PLANNER_RESPONSE') {
    const thinking = typeof row.thinking === 'string' ? row.thinking : ''
    const tcs = Array.isArray(row.tool_calls) ? row.tool_calls : []
    const sections: string[] = []
    if (thinking) sections.push(`### Thinking\n\n${thinking}`)
    if (content) sections.push(`### Response\n\n${content}`)
    if (tcs.length > 0) sections.push(`### Tool Calls\n\n\`\`\`json\n${JSON.stringify(tcs, null, 2)}\n\`\`\``)
    const joined = sections.join('\n\n')
    return {
      itemId: `agy-step-${stepIdx}`,
      title: `Assistant Step ${stepIdx}`,
      cat: 'assistant',
      tokens: estimateTokensFromText(joined),
      content: joined,
    }
  }

  // GENERIC step: locate preceding PLANNER_RESPONSE to recover positional tool args
  let toolName = 'tool_output'
  let argsJson: string | undefined
  for (let i = targetIdx - 1; i >= 0; i--) {
    const prev = rows[i]
    if (prev.type === 'PLANNER_RESPONSE') {
      const offset = targetIdx - i - 1
      const tcs = Array.isArray(prev.tool_calls) ? prev.tool_calls : []
      if (offset >= 0 && offset < tcs.length && tcs[offset] && typeof tcs[offset] === 'object') {
        const tc = tcs[offset] as Record<string, unknown>
        toolName = String(tc.name ?? toolName)
        argsJson = JSON.stringify(unwrapArgsRecord(tc.args), null, 2)
      }
      break
    }
    if (prev.type === 'USER_INPUT') break
  }

  const parsed = parseGenericTimestamps(content)
  return {
    itemId: `agy-step-${stepIdx}`,
    title: toolName,
    cat: 'tool',
    tokens: estimateTokensFromText(parsed.body || content),
    content: parsed.body || content,
    args: argsJson,
    output: parsed.body || content,
  }
}
