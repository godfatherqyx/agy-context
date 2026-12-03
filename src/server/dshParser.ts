import { readFileSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'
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
  DshSessionDetail,
  DshSummaryPreview,
  DshToolSchemaItem,
  OverviewSessionCard,
  RequestPoint,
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

const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])

export interface DshSessionFileEntry {
  sessionId: string
  filePath: string
  encodedWorkspace: string
  size: number
  mtimeMs: number
}

export function getDshHome(): string {
  const envHome = process.env.DSH_HOME?.trim()
  return envHome ? envHome : join(homedir(), '.dsh')
}

export function encodeDshWorkspaceDir(cwd: string): string {
  const normalized = cwd.replace(/[^a-zA-Z0-9._-]/g, '-')
  return `${normalized}--`.replace(/^([^--])/, '--$1')
}

function encodeDshDirExact(cwd: string): string {
  return `--${cwd.replace(/^\/+/, '').replace(/[\\/._\s]+/g, '-').replace(/-+/g, '-')}--`
}

export function decompressZstdFrames(buf: Buffer): string {
  if (!buf || buf.length === 0) return ''
  const chunks: string[] = []
  let pos = 0

  while (pos < buf.length) {
    const idx = buf.indexOf(ZSTD_MAGIC, pos)
    if (idx < 0) break

    let searchFrom = idx + 4
    let decompressed = false
    let nextPos = buf.length

    for (let attempt = 0; attempt < 8; attempt++) {
      const nextMagic = buf.indexOf(ZSTD_MAGIC, searchFrom)
      const end = nextMagic < 0 ? buf.length : nextMagic
      try {
        const out = zstdDecompressSync(buf.subarray(idx, end))
        chunks.push(out.toString('utf8'))
        decompressed = true
        nextPos = end
        break
      } catch {
        if (nextMagic < 0) {
          // Tail frame may still be flushing or have trailing bytes; try trimming up to 8 bytes
          for (let trim = 1; trim <= 8 && end - trim > idx + 4; trim++) {
            try {
              const out = zstdDecompressSync(buf.subarray(idx, end - trim))
              chunks.push(out.toString('utf8'))
              decompressed = true
              nextPos = end
              break
            } catch {
              // continue
            }
          }
          break
        }
        searchFrom = nextMagic + 4
      }
    }

    pos = decompressed ? nextPos : idx + 4
  }

  return chunks.join('')
}

export function scanDshSessions(dshHome = getDshHome()): DshSessionFileEntry[] {
  const sessionsRoot = join(dshHome, 'sessions')
  let dirs: string[]
  try {
    dirs = readdirSync(sessionsRoot)
  } catch {
    return []
  }

  const out: DshSessionFileEntry[] = []
  for (const wsDir of dirs) {
    const wsPath = join(sessionsRoot, wsDir)
    let st
    try {
      st = statSync(wsPath)
    } catch {
      continue
    }
    if (!st.isDirectory()) continue

    let sessionDirs: string[]
    try {
      sessionDirs = readdirSync(wsPath)
    } catch {
      continue
    }

    for (const sDir of sessionDirs) {
      const fp = join(wsPath, sDir, 'session.v4.jsonl.zstd')
      try {
        const fst = statSync(fp)
        if (!fst.isFile()) continue
        out.push({
          sessionId: sDir,
          filePath: fp,
          encodedWorkspace: wsDir,
          size: fst.size,
          mtimeMs: fst.mtimeMs,
        })
      } catch {
        continue
      }
    }
  }

  out.sort((a, b) => b.mtimeMs - a.mtimeMs)
  return out
}

export function findDshSessionFile(sessionId: string, cwdHint?: string, dshHome = getDshHome()): DshSessionFileEntry | null {
  if (!sessionId) return null
  const sessionsRoot = join(dshHome, 'sessions')

  if (cwdHint) {
    const candidates = [
      encodeDshDirExact(cwdHint),
      `--${cwdHint.replace(/^\//, '').replace(/\//g, '-')}--`,
    ]
    for (const dir of candidates) {
      const fp = join(sessionsRoot, dir, sessionId, 'session.v4.jsonl.zstd')
      try {
        const fst = statSync(fp)
        if (fst.isFile()) {
          return {
            sessionId,
            filePath: fp,
            encodedWorkspace: dir,
            size: fst.size,
            mtimeMs: fst.mtimeMs,
          }
        }
      } catch {
        // fallback to full scan
      }
    }
  }

  const all = scanDshSessions(dshHome)
  return (
    all.find(e => e.sessionId === sessionId || e.sessionId === `session-${sessionId}` || `session-${e.sessionId}` === sessionId) ??
    null
  )
}

interface CacheEntry {
  key: string
  detail: DshSessionDetail
}

const MAX_CACHE = 128
const MAX_FULL_CONTENT_CACHE = 16
const sessionCache = new Map<string, CacheEntry>()

function getCached(filePath: string, size: number, mtimeMs: number): DshSessionDetail | null {
  const key = `${size}:${mtimeMs}`
  const hit = sessionCache.get(filePath)
  if (hit && hit.key === key) {
    sessionCache.delete(filePath)
    sessionCache.set(filePath, hit)
    return hit.detail
  }
  return null
}

function setCached(filePath: string, size: number, mtimeMs: number, detail: DshSessionDetail): void {
  const key = `${size}:${mtimeMs}`
  sessionCache.delete(filePath)
  sessionCache.set(filePath, { key, detail })
  if (sessionCache.size > MAX_CACHE) {
    const oldest = sessionCache.keys().next().value
    if (oldest) sessionCache.delete(oldest)
  }
}

function textFromBlocks(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts: string[] = []
  for (const b of content) {
    if (!b || typeof b !== 'object') continue
    const block = b as Record<string, unknown>
    if (typeof block.text === 'string' && block.text) parts.push(block.text)
    else if (typeof block.thinking === 'string' && block.thinking) parts.push(block.thinking)
    else if (typeof block.reasoning === 'string' && block.reasoning) parts.push(block.reasoning)
  }
  return parts.join('\n')
}

function formatFullMessageContent(content: unknown): {
  text: string
  reasoningText: string
  answerText: string
  callTexts: string[]
  callNames: string[]
  kinds: AssistantKind[]
} {
  if (typeof content === 'string') {
    return {
      text: content,
      reasoningText: '',
      answerText: content,
      callTexts: [],
      callNames: [],
      kinds: content ? ['answer'] : [],
    }
  }
  if (!Array.isArray(content)) {
    return { text: '', reasoningText: '', answerText: '', callTexts: [], callNames: [], kinds: [] }
  }

  const rParts: string[] = []
  const aParts: string[] = []
  const callTexts: string[] = []
  const callNames: string[] = []
  const kinds = new Set<AssistantKind>()

  for (const b of content) {
    if (!b || typeof b !== 'object') continue
    const block = b as Record<string, unknown>
    const bType = String(block.type ?? '')
    if (bType === 'reasoning' || bType === 'thinking') {
      const txt = String(block.text ?? block.thinking ?? block.reasoning ?? '')
      if (txt) {
        rParts.push(txt)
        kinds.add('thinking')
      }
    } else if (bType === 'text') {
      const txt = String(block.text ?? '')
      if (txt) {
        aParts.push(txt)
        kinds.add('answer')
      }
    } else if (bType === 'tool-call') {
      const name = String(block.name ?? 'tool')
      const args = typeof block.arguments === 'string' ? block.arguments : JSON.stringify(block.arguments ?? {})
      callNames.push(name)
      callTexts.push(`${name}(${args})`)
      kinds.add('tools')
    }
  }

  const combined = [
    ...(rParts.length ? [`[Thinking]\n${rParts.join('\n')}`] : []),
    ...(aParts.length ? [aParts.join('\n')] : []),
    ...(callTexts.length ? [`[Tool Calls]\n${callTexts.join('\n')}`] : []),
  ].join('\n\n')

  return {
    text: combined,
    reasoningText: rParts.join('\n'),
    answerText: aParts.join('\n'),
    callTexts,
    callNames,
    kinds: [...kinds],
  }
}

function classifyDshMessageCategory(evType: string, msg: Record<string, unknown> | undefined): Category {
  if (evType === 'assistant/message') return 'assistant'
  if (evType === 'tool/result') return 'tool'
  if (evType === 'developer/message') return 'inject'
  const src = msg?.source as Record<string, unknown> | undefined
  const kind = String(src?.kind ?? '')
  if (kind === 'skill-invocation' || kind === 'skill-catalog') return 'skill'
  if (kind === 'plugin' || kind === 'instruction' || kind === 'inject' || kind === 'environment') return 'inject'
  return 'user'
}

export interface ParsedDshInternal {
  detail: DshSessionDetail
  fullContentById: Map<string, { content: string; args?: string; output?: string; status?: string }>
}

const fullContentCache = new Map<string, ParsedDshInternal>()

export function parseDshSessionWithContent(
  filePath: string,
  opts?: { includeFullContent?: boolean },
): ParsedDshInternal | null {
  const includeFull = opts?.includeFullContent !== false
  let fst
  try {
    fst = statSync(filePath)
  } catch {
    return null
  }

  const cacheKey = `${filePath}:${fst.size}:${fst.mtimeMs}`
  const existingInternal = fullContentCache.get(cacheKey)
  if (existingInternal) return existingInternal
  if (!includeFull) {
    const cachedDetail = getCached(filePath, fst.size, fst.mtimeMs)
    if (cachedDetail) return { detail: cachedDetail, fullContentById: new Map() }
  }

  const rawBuf = readFileSync(filePath)
  const text = decompressZstdFrames(rawBuf)
  if (!text) return null

  const lines = text.split('\n')
  const events: Array<Record<string, unknown>> = []
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed) continue
    try {
      events.push(JSON.parse(trimmed) as Record<string, unknown>)
    } catch {
      // ignore truncated tail line
    }
  }
  if (events.length === 0) return null

  const sessionEv = events.find(e => e.type === 'session') ?? {}
  const sessionId = String(sessionEv.id ?? filePath.split('/').slice(-2, -1)[0] ?? 'unknown')
  const cwd = typeof sessionEv.cwd === 'string' ? sessionEv.cwd : undefined
  let createdAt = typeof sessionEv.createdAt === 'number' ? sessionEv.createdAt : fst.mtimeMs
  let updatedAt = createdAt
  let title: string | undefined
  let provider: string | undefined
  let model: string | undefined
  let reasoningEffort: string | undefined
  let contextWindow = 0
  let maxOutputTokens = 0

  const toolSchemasMap = new Map<string, DshToolSchemaItem>()
  const systemPrompts: Array<{ seq: number; time: number; tokens: number; text: string }> = []
  const liveSurface = new Map<number, { cat: Category; tokens: number; reasoning: number; answer: number; calls: number }>()

  const fullContentById = new Map<string, { content: string; args?: string; output?: string; status?: string }>()
  const browserItems: BrowserItem[] = []
  const contextEvents: ContextEvent[] = []
  const requests: RequestPoint[] = []
  const fileTracker = new FileActivityTracker()
  const commands: CommandExecution[] = []
  const trajectory: TrajectoryStep[] = []
  const toolTally: Record<string, number> = {}
  const programTally: Record<string, number> = {}
  const dailyMap = new Map<string, import('../shared/types.js').SessionDayLedger>()
  const dailyTurns = new Map<string, Set<number>>()
  const ensureDay = (ts: number) => ensureDayLedger(dailyMap, dailyTurns, ts > 0 ? ts : (updatedAt || fst.mtimeMs))

  const pendingCalls = new Map<string, { name: string; argsRaw: string; argsObj: Record<string, unknown>; start: number; step: number; turn: number }>()
  const cmdStartTimes = new Map<string, number>()

  let currentTurn = 0
  let currentStep = 0
  let stepStartTime = 0
  let stepToolMs = 0
  let totalTurns = 0
  let totalSteps = 0
  let totalToolCalls = 0
  let totalCompactions = 0
  let totalCostUsd = 0

  let uncachedInputTokens = 0
  let cacheReadTokens = 0
  let cacheWriteTokens = 0
  let outputTokens = 0
  let genReasoningTokens = 0
  let genAnswerTokens = 0
  let genCallTokens = 0
  let modelMs = 0
  let toolsMs = 0
  let wallMs = 0
  const spans: TimingSpan[] = []

  let currentSystemTokens = 0
  let currentToolsTokens = 0
  let prevCats = emptyCategoryMap()
  let prevTotal = 0

  const snapshotCurrentCategories = (): Record<Category, number> => {
    const out = emptyCategoryMap()
    out.system = currentSystemTokens
    out.tools = currentToolsTokens
    for (const node of liveSurface.values()) {
      out[node.cat] += node.tokens
    }
    return out
  }

  for (const ev of events) {
    const type = String(ev.type ?? '')
    const seq = typeof ev.seq === 'number' ? ev.seq : 0
    const time = typeof ev.time === 'number' ? ev.time : updatedAt
    if (time > updatedAt) updatedAt = time
    if (time < createdAt) createdAt = time
    const data = (ev.data && typeof ev.data === 'object' ? ev.data : {}) as Record<string, unknown>

    if (type === 'session/title') {
      if (typeof data.title === 'string' && data.title.trim()) title = data.title.trim()
    } else if (type === 'model/selection') {
      if (typeof data.provider === 'string') provider = data.provider
      if (typeof data.model === 'string') model = data.model
      if (typeof data.reasoningEffort === 'string') reasoningEffort = data.reasoningEffort
      contextEvents.push({
        id: `dsh-ev-${seq}`,
        kind: 'model',
        step: currentStep,
        turn: currentTurn,
        time,
        title: `${provider ? `${provider} · ` : ''}${model ?? ''}`,
        source: provider,
      })
    } else if (type === 'request/header') {
      const header = (data.header && typeof data.header === 'object' ? data.header : {}) as Record<string, unknown>
      const cfg = (header.config && typeof header.config === 'object' ? header.config : {}) as Record<string, unknown>
      if (typeof cfg.provider === 'string') provider = cfg.provider
      if (typeof cfg.model === 'string') model = cfg.model
      if (typeof cfg.reasoningEffort === 'string') reasoningEffort = cfg.reasoningEffort
      if (typeof cfg.maxTokens === 'number') maxOutputTokens = cfg.maxTokens
      if (Array.isArray(header.tools)) {
        let toolsTokSum = 0
        toolSchemasMap.clear()
        for (const tObj of header.tools) {
          if (!tObj || typeof tObj !== 'object') continue
          const tool = tObj as Record<string, unknown>
          const name = String(tool.name ?? 'tool')
          const rawJson = JSON.stringify(tool)
          const tok = estimateTokensFromText(rawJson)
          toolsTokSum += tok
          const itemId = `dsh-toolschema-${name}`
          toolSchemasMap.set(name, {
            name,
            description: typeof tool.description === 'string' ? tool.description : undefined,
            parameters: tool.parameters ?? tool.inputSchema,
            tokens: tok,
            source: name.startsWith('mcp') ? 'mcp' : 'dsh-builtin',
          })
          fullContentById.set(itemId, {
            content: JSON.stringify(tool, null, 2),
          })
        }
        currentToolsTokens = toolsTokSum
      }
    } else if (type === 'request/context') {
      if (typeof data.provider === 'string') provider = data.provider
      if (typeof data.model === 'string') model = data.model
      if (typeof data.contextWindow === 'number' && data.contextWindow > 0) contextWindow = data.contextWindow
    } else if (type === 'turn/start') {
      currentTurn = typeof data.turn === 'number' ? data.turn : currentTurn + 1
      if (currentTurn > totalTurns) totalTurns = currentTurn
    } else if (type === 'step/start') {
      currentStep = typeof data.step === 'number' ? data.step : currentStep + 1
      if (typeof data.turn === 'number') currentTurn = data.turn
      totalSteps++
      stepStartTime = time
      stepToolMs = 0
    } else if (type === 'system/message') {
      const msg = (data.message && typeof data.message === 'object' ? data.message : {}) as Record<string, unknown>
      const txt = textFromBlocks(msg.content)
      const tok = estimateTokensFromText(txt)
      currentSystemTokens = tok
      systemPrompts.push({ seq, time, tokens: tok, text: txt })
      const itemId = `dsh-sys-${seq}`
      fullContentById.set(itemId, { content: txt })
      browserItems.push({
        id: itemId,
        step: currentStep || 1,
        turn: currentTurn || 1,
        time,
        cat: 'system',
        title: 'System Prompt',
        tokens: tok,
        preview: txt.slice(0, 240),
        hasMore: txt.length > 240,
      })
    } else if (type === 'user/message' || type === 'developer/message') {
      const msg = (data.message && typeof data.message === 'object' ? data.message : data) as Record<string, unknown>
      const cat = classifyDshMessageCategory(type, msg)
      const txt = textFromBlocks(msg.content)
      const tok = estimateTokensFromText(txt)
      liveSurface.set(seq, { cat, tokens: tok, reasoning: 0, answer: 0, calls: 0 })
      const itemId = `dsh-msg-${seq}`
      const src = msg.source as Record<string, unknown> | undefined
      const srcKind = typeof src?.kind === 'string' ? src.kind : cat
      fullContentById.set(itemId, { content: txt })
      browserItems.push({
        id: itemId,
        step: currentStep || 1,
        turn: currentTurn || 1,
        time,
        cat,
        title: cat === 'skill' ? `Skill: ${String(src?.name ?? 'skill')}` : cat === 'inject' ? `Injected (${srcKind})` : 'User Message',
        tokens: tok,
        preview: txt.slice(0, 240),
        hasMore: txt.length > 240,
        skillName: cat === 'skill' ? String(src?.name ?? '') : undefined,
      })
      trajectory.push({
        id: `traj-dsh-${seq}`,
        step: currentStep || 1,
        turn: currentTurn || 1,
        time,
        kind: cat === 'user' ? 'user' : 'inject',
        title: cat === 'skill' ? `Skill: ${String(src?.name ?? 'skill')}` : cat === 'inject' ? `Injected (${srcKind})` : `User Turn ${currentTurn || 1}`,
        preview: txt.slice(0, 320),
        hasMore: txt.length > 320,
        tokens: tok,
        browserItemId: itemId,
      })
      if (cat === 'inject' || cat === 'skill') {
        contextEvents.push({
          id: `dsh-ev-${seq}`,
          kind: cat === 'skill' ? 'skill' : 'inject',
          step: currentStep || 1,
          turn: currentTurn || 1,
          time,
          title: cat === 'skill' ? `Skill: ${String(src?.name ?? 'skill')}` : `Context Injection (${srcKind})`,
          source: srcKind,
          tokenDelta: tok,
        })
      }
    } else if (type === 'assistant/message') {
      const msg = (data.message && typeof data.message === 'object' ? data.message : {}) as Record<string, unknown>
      const formatted = formatFullMessageContent(msg.content)
      const usage = (data.usage && typeof data.usage === 'object' ? data.usage : {}) as Record<string, unknown>
      const uIn = Number(usage.inputTokens ?? 0) || 0
      const uCacheRead = Number(usage.cacheReadTokens ?? 0) || 0
      const uCacheWrite = Number(usage.cacheWriteTokens ?? 0) || 0
      const uOut = Number(usage.outputTokens ?? 0) || 0

      uncachedInputTokens += uIn
      cacheReadTokens += uCacheRead
      cacheWriteTokens += uCacheWrite
      outputTokens += uOut

      const rTok = estimateTokensFromText(formatted.reasoningText)
      const aTok = estimateTokensFromText(formatted.answerText)
      const cTok = estimateTokensFromText(formatted.callTexts.join('\n'))
      const totalMsgTok = Math.max(rTok + aTok + cTok, uOut > 0 ? uOut : 1)

      genReasoningTokens += rTok
      genAnswerTokens += aTok
      genCallTokens += cTok

      const stepCost = computeStepCostUsd(
        { uncached: uIn, cacheRead: uCacheRead, cacheWrite: uCacheWrite, output: uOut },
        model,
        provider,
        time,
      )
      totalCostUsd += stepCost

      liveSurface.set(seq, {
        cat: 'assistant',
        tokens: totalMsgTok,
        reasoning: rTok,
        answer: aTok,
        calls: cTok,
      })

      const itemId = `dsh-ast-${seq}`
      fullContentById.set(itemId, { content: formatted.text })
      browserItems.push({
        id: itemId,
        step: typeof data.step === 'number' ? data.step : currentStep,
        turn: typeof data.turn === 'number' ? data.turn : currentTurn,
        time,
        cat: 'assistant',
        title: formatted.callNames.length > 0
          ? `Assistant -> ${formatted.callNames.slice(0, 3).join(', ')}`
          : 'Assistant Response',
        tokens: totalMsgTok,
        preview: (formatted.answerText || formatted.reasoningText || formatted.callTexts.join(', ')).slice(0, 260),
        hasMore: formatted.text.length > 260,
        assistantKinds: formatted.kinds,
      })

      const mDur = stepStartTime > 0 ? Math.max(0, time - stepStartTime) : 0
      modelMs += mDur
      if (mDur > 0) spans.push({ kind: 'model', start: stepStartTime, end: time })

      const msgStep = typeof data.step === 'number' ? data.step : currentStep
      const msgTurn = typeof data.turn === 'number' ? data.turn : currentTurn
      if (formatted.reasoningText) {
        trajectory.push({
          id: `traj-dsh-think-${seq}`,
          step: msgStep,
          turn: msgTurn,
          time,
          durationMs: mDur > 0 ? mDur : undefined,
          kind: 'thinking',
          title: 'Reasoning',
          preview: formatted.reasoningText.slice(0, 320),
          hasMore: formatted.reasoningText.length > 320 || formatted.text.length > 320,
          tokens: rTok,
          model,
          browserItemId: itemId,
        })
      }
      if (formatted.answerText || formatted.callNames.length === 0) {
        trajectory.push({
          id: `traj-dsh-ans-${seq}`,
          step: msgStep,
          turn: msgTurn,
          time,
          durationMs: !formatted.reasoningText && mDur > 0 ? mDur : undefined,
          kind: 'assistant',
          title: 'Assistant Response',
          preview: formatted.answerText.slice(0, 320),
          hasMore: formatted.answerText.length > 320 || formatted.text.length > 320,
          tokens: aTok || uOut,
          model,
          actualInputTokens: uIn + uCacheRead + uCacheWrite,
          actualCacheReadTokens: uCacheRead,
          actualOutputTokens: uOut,
          browserItemId: itemId,
        })
      }

      const cats = snapshotCurrentCategories()
      const dl = ensureDay(time)
      dl.uncachedInputTokens += uIn
      dl.cacheReadTokens += uCacheRead
      dl.cacheWriteTokens += uCacheWrite
      dl.outputTokens += uOut
      dl.billedTokens += uIn + uCacheRead + uCacheWrite + uOut
      dl.costUsd += stepCost
      dl.requests++
      dl.steps++
      dl.modelMs += mDur
      dailyTurns.get(dl.day)?.add(msgTurn || 1)
      allocateStepRing(dl.byRing, cats, uIn + uCacheRead + uCacheWrite, uOut, {
        reasoning: rTok,
        answer: aTok,
        call: cTok,
        assistantReasoning: genReasoningTokens,
        assistantAnswer: genAnswerTokens,
        assistantCall: genCallTokens,
      })
      const tot = Object.values(cats).reduce((a, b) => a + b, 0)
      const deltaCats = emptyCategoryMap()
      for (const k of Object.keys(cats) as Category[]) {
        deltaCats[k] = cats[k] - prevCats[k]
      }
      const deltaTotal = tot - prevTotal
      prevCats = cats
      prevTotal = tot

      requests.push({
        step: typeof data.step === 'number' ? data.step : currentStep,
        turn: typeof data.turn === 'number' ? data.turn : currentTurn,
        time,
        durationMs: mDur,
        model,
        provider,
        categories: cats,
        deltaCategories: deltaCats,
        total: tot,
        deltaTotal,
        actualInputTokens: uIn + uCacheRead + uCacheWrite,
        actualCacheReadTokens: uCacheRead,
        actualOutputTokens: uOut,
        brief: {
          response: (formatted.answerText || formatted.callNames.join(', ')).slice(0, 140),
          tools: formatted.callNames,
        },
        milestones: [],
      })
    } else if (type === 'tool/call') {
      totalToolCalls++
      const callId = String(data.callId ?? seq)
      const name = String(data.name ?? 'tool')
      const rawArgs = typeof data.arguments === 'string' ? data.arguments : JSON.stringify(data.arguments ?? {})
      let argsObj: Record<string, unknown> = {}
      try {
        const parsed = JSON.parse(rawArgs)
        if (parsed && typeof parsed === 'object') argsObj = parsed as Record<string, unknown>
      } catch {
        // ignore
      }
      bumpTally(toolTally, name)
      const dlCall = ensureDay(time)
      dlCall.toolCalls++
      bumpTally(dlCall.toolTally, name)
      pendingCalls.set(callId, {
        name,
        argsRaw: rawArgs,
        argsObj,
        start: time,
        step: currentStep,
        turn: currentTurn,
      })
      cmdStartTimes.set(callId, time)

      const itemId = `dsh-tr-${callId}`
      const p = String(argsObj.file_path ?? argsObj.path ?? argsObj.target_file ?? '')
      if (p) {
        const lname = name.toLowerCase()
        if (lname.includes('read') || lname.includes('view')) {
          fileTracker.record(p, 'read', currentStep, time, name, { browserItemId: itemId })
        } else if (lname.includes('write') || lname.includes('edit') || lname.includes('replace')) {
          const d = extractLineDelta(argsObj)
          fileTracker.record(p, 'write', currentStep, time, name, {
            addedLines: d.added,
            removedLines: d.removed,
            browserItemId: itemId,
          })
        } else if (lname.includes('grep') || lname.includes('search') || lname.includes('glob') || lname.includes('find')) {
          fileTracker.record(p, 'search', currentStep, time, name, { browserItemId: itemId })
        }
      }
    } else if (type === 'tool/result') {
      const msg = (data.message && typeof data.message === 'object' ? data.message : {}) as Record<string, unknown>
      const src = (msg.source && typeof msg.source === 'object' ? msg.source : {}) as Record<string, unknown>
      const callId = String(msg.toolCallId ?? src.callId ?? seq)
      const callInfo = pendingCalls.get(callId)
      const outText = textFromBlocks(msg.content)
      const isErr = msg.isError === true
      const tok = estimateTokensFromText(outText)
      const toolName = callInfo?.name ?? 'tool'

      liveSurface.set(seq, { cat: 'tool', tokens: tok, reasoning: 0, answer: 0, calls: 0 })

      const dur = callInfo ? Math.max(0, time - callInfo.start) : 0
      toolsMs += dur
      stepToolMs += dur
      ensureDay(callInfo?.start || time).toolsMs += dur
      if (callInfo && dur > 0) spans.push({ kind: 'tools', start: callInfo.start, end: time, label: toolName })

      const itemId = `dsh-tr-${callId}`
      fullContentById.set(itemId, {
        content: outText,
        args: callInfo?.argsRaw,
        output: outText,
        status: isErr ? 'error' : 'ok',
      })

      browserItems.push({
        id: itemId,
        step: typeof data.step === 'number' ? data.step : currentStep,
        turn: typeof data.turn === 'number' ? data.turn : currentTurn,
        time,
        cat: 'tool',
        title: toolName,
        subtitle: callInfo ? callInfo.argsRaw.slice(0, 100) : undefined,
        tokens: tok,
        preview: outText.slice(0, 260),
        hasMore: outText.length > 260 || (callInfo?.argsRaw.length ?? 0) > 100,
        toolName,
        toolStatus: isErr ? 'error' : 'ok',
      })

      trajectory.push({
        id: `traj-dsh-tool-${callId}`,
        step: typeof data.step === 'number' ? data.step : currentStep,
        turn: typeof data.turn === 'number' ? data.turn : currentTurn,
        time,
        durationMs: dur > 0 ? dur : undefined,
        kind: 'tool',
        title: toolName,
        subtitle: callInfo ? callInfo.argsRaw.slice(0, 110) : undefined,
        preview: outText.slice(0, 320),
        hasMore: outText.length > 320 || (callInfo?.argsRaw.length ?? 0) > 110,
        tokens: tok,
        toolName,
        toolSource: toolName.startsWith('mcp') ? 'mcp' : 'dsh-builtin',
        toolStatus: isErr ? 'error' : 'ok',
        argsPreview: callInfo?.argsRaw,
        browserItemId: itemId,
      })

      if (callInfo) {
        const lname = toolName.toLowerCase()
        if (lname === 'bash' || lname === 'shell' || lname === 'run_command' || lname === 'exec') {
          const cmd = String(callInfo.argsObj.command ?? callInfo.argsObj.cmd ?? callInfo.argsRaw)
          const progs = extractProgramsFromCommand(cmd)
          const dlCmd = ensureDay(callInfo.start || time)
          for (const pr of progs) {
            bumpTally(programTally, pr)
            bumpTally(dlCmd.programTally, pr)
          }
          const exitParsed = parseCommandExitFromText(outText)
          commands.push({
            id: `dsh-cmd-${callId}`,
            step: callInfo.step,
            turn: callInfo.turn,
            time: callInfo.start,
            durationMs: dur,
            tool: toolName,
            command: cmd,
            description: typeof callInfo.argsObj.description === 'string' && callInfo.argsObj.description.trim()
              ? callInfo.argsObj.description.trim()
              : undefined,
            programs: progs,
            exitCode: exitParsed.exitCode,
            status: isErr ? 'error' : exitParsed.status,
            preview: outText.slice(0, 220),
            browserItemId: itemId,
          })
        }
        pendingCalls.delete(callId)
      }
    } else if (type === 'step/end') {
      if (stepStartTime > 0 && time >= stepStartTime) {
        const sDur = time - stepStartTime
        wallMs += sDur
        ensureDay(stepStartTime).wallMs += sDur
      }
      if (requests.length > 0 && stepToolMs > 0) {
        requests[requests.length - 1].durationMs += stepToolMs
      }
    }

    // Handle surfaceOp replacements (compactions / pruning)
    const surfOp = ev.surfaceOp as Record<string, unknown> | undefined
    if (surfOp && surfOp.op === 'replace' && typeof surfOp.startSeq === 'number' && typeof surfOp.endSeq === 'number') {
      let removedTok = 0
      for (const [k, node] of liveSurface.entries()) {
        if (k >= surfOp.startSeq && k <= surfOp.endSeq && k !== seq) {
          removedTok += node.tokens
          liveSurface.delete(k)
        }
      }
      if (removedTok > 0) {
        totalCompactions++
        contextEvents.push({
          id: `dsh-cmp-${seq}`,
          kind: 'compaction',
          step: currentStep,
          turn: currentTurn,
          time,
          title: `Compaction (${surfOp.startSeq}..${surfOp.endSeq})`,
          tokenDelta: -removedTok,
        })
        trajectory.push({
          id: `traj-dsh-cmp-${seq}`,
          step: currentStep,
          turn: currentTurn,
          time,
          kind: 'compaction',
          title: `Context Compaction (-${removedTok} est. tok)`,
          preview: `Compacted sequence range ${surfOp.startSeq}..${surfOp.endSeq}`,
          hasMore: false,
          tokens: removedTok,
        })
      }
    }
  }

  // Add tool schemas to browserItems so DSH Context Browser displays Tools category just like dsh-context
  for (const ts of toolSchemasMap.values()) {
    browserItems.push({
      id: `dsh-toolschema-${ts.name}`,
      step: 1,
      turn: 1,
      time: createdAt,
      cat: 'tools',
      title: ts.name,
      subtitle: ts.description?.slice(0, 90),
      tokens: ts.tokens,
      preview: ts.description ?? '',
      hasMore: true,
      toolName: ts.name,
      toolSource: ts.source,
    })
  }

  // Build final Current Context breakdown
  const currentCats = snapshotCurrentCategories()
  let liveReasoning = 0
  let liveAnswer = 0
  let liveCalls = 0
  for (const node of liveSurface.values()) {
    liveReasoning += node.reasoning
    liveAnswer += node.answer
    liveCalls += node.calls
  }

  const rate = lookupModelRate(model, provider)
  const resolvedWindow = contextWindow > 0 ? contextWindow : rate.contextWindow
  const resolvedMaxOut = maxOutputTokens > 0 ? maxOutputTokens : rate.maxOutputTokens

  const current: ContextBreakdown = {
    system: currentCats.system,
    tools: currentCats.tools,
    user: currentCats.user,
    inject: currentCats.inject,
    skill: currentCats.skill,
    assistant: currentCats.assistant,
    assistantReasoning: liveReasoning,
    assistantAnswerTokens: liveAnswer,
    assistantCallTokens: liveCalls,
    tool: currentCats.tool,
    total: Object.values(currentCats).reduce((a, b) => a + b, 0),
    contextWindow: resolvedWindow,
    maxOutputTokens: resolvedMaxOut,
  }

  const totalInput = uncachedInputTokens + cacheReadTokens + cacheWriteTokens
  const totalBilledTokens = totalInput + outputTokens
  const cacheHitRate = totalInput > 0 ? cacheReadTokens / totalInput : 0

  const byRing = emptyRingMap()
  byRing.system = current.system
  byRing.tools = current.tools
  byRing.user = current.user
  byRing.inject = current.inject
  byRing.skill = current.skill
  byRing.toolCalls = current.tool + genCallTokens
  byRing.thinking = genReasoningTokens
  byRing.answers = genAnswerTokens

  const otherMs = Math.max(0, wallMs - modelMs - toolsMs)
  const avgTps = modelMs > 0 && outputTokens > 0 ? Math.round((outputTokens / (modelMs / 1000)) * 10) / 10 : null

  const detail: DshSessionDetail = {
    id: sessionId,
    title: title ?? (cwd ? `${cwd.split('/').pop()} (${sessionId.slice(0, 12)})` : sessionId),
    cwd,
    provider,
    model,
    reasoningEffort,
    contextWindow: resolvedWindow,
    maxOutputTokens: resolvedMaxOut,
    createdAt,
    updatedAt,
    filePath,
    turns: totalTurns || 1,
    steps: totalSteps || requests.length,
    toolCalls: totalToolCalls,
    compactions: totalCompactions,
    costUsd: totalBilledTokens > 0 ? totalCostUsd : null,
    current,
    tokens: {
      uncachedInputTokens,
      cacheReadTokens,
      cacheWriteTokens,
      outputTokens,
      totalBilledTokens,
      cacheHitRate,
      byRing,
    },
    timing: {
      wallMs,
      modelMs,
      toolsMs,
      otherMs,
      calls: requests.length,
      toolCalls: totalToolCalls,
      avgTps,
      spans,
    },
    requests,
    events: contextEvents,
    systemPrompts,
    toolSchemas: [...toolSchemasMap.values()],
    browserItems,
    files: fileTracker.toArray(),
    commands,
    toolTally,
    programTally,
    trajectory,
    dailyLedger: finalizeDayLedgers(dailyMap, dailyTurns),
  }

  setCached(filePath, fst.size, fst.mtimeMs, detail)
  const result: ParsedDshInternal = { detail, fullContentById }
  if (includeFull) {
    if (fullContentCache.size >= MAX_FULL_CONTENT_CACHE) {
      const first = fullContentCache.keys().next().value
      if (first) fullContentCache.delete(first)
    }
    fullContentCache.set(cacheKey, result)
  }
  return result
}

export function parseDshSession(filePath: string): DshSessionDetail | null {
  try {
    const fst = statSync(filePath)
    const cached = getCached(filePath, fst.size, fst.mtimeMs)
    if (cached) return cached
  } catch {
    return null
  }
  return parseDshSessionWithContent(filePath, { includeFullContent: false })?.detail ?? null
}

export function dshSummaryOf(detail: DshSessionDetail): DshSummaryPreview {
  const topTools = Object.entries(detail.toolTally)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([name, count]) => ({ name, count }))

  return {
    sessionId: detail.id,
    title: detail.title,
    model: detail.model,
    provider: detail.provider,
    contextWindow: detail.contextWindow,
    steps: detail.steps,
    turns: detail.turns,
    toolCalls: detail.toolCalls,
    billedTokens: detail.tokens.totalBilledTokens,
    cacheHitRate: detail.tokens.cacheHitRate,
    costUsd: detail.costUsd,
    currentTotal: detail.current.total,
    topTools,
    filePath: detail.filePath,
  }
}

export function dshDetailToOverviewCard(detail: DshSessionDetail): OverviewSessionCard {
  return {
    id: detail.id,
    kind: 'dsh',
    title: detail.title || detail.id,
    workspace: detail.cwd || 'DSH',
    model: detail.model,
    provider: detail.provider,
    updatedAt: detail.updatedAt,
    createdAt: detail.createdAt,
    turns: detail.turns,
    steps: detail.steps,
    billedTokens: detail.tokens.totalBilledTokens,
    cacheHitRate: detail.tokens.cacheHitRate,
    costUsd: detail.costUsd,
    contextUsed: detail.current.total,
    contextWindow: detail.contextWindow,
    categories: {
      system: detail.current.system,
      tools: detail.current.tools,
      user: detail.current.user,
      inject: detail.current.inject,
      skill: detail.current.skill,
      assistant: detail.current.assistant,
      tool: detail.current.tool,
    },
    dshCallCount: 0,
    status: 'idle',
  }
}
