import { createHash } from 'node:crypto'
import { dayKeyOf, emptyRingMap } from '../shared/categories.js'
import type {
  DshSummaryPreview,
  OverviewDayBucket,
  OverviewResponse,
  OverviewSessionCard,
  OverviewTallyItem,
  SessionDayLedger,
  SessionKind,
} from '../shared/types.js'
import { type AgySessionEntry, getAgyRootDir, parseAgyTranscript, scanAgySessions } from './agyParser.js'
import { type LiveIndexFile, getPluginDataDir, readLiveIndex } from './dshLinker.js'
import { type DshSessionFileEntry, getDshHome, parseDshSession, scanDshSessions } from './dshParser.js'
import {
  type SessionOverviewSummary,
  dshDetailToSummary,
  getCachedSummary,
  loadOverviewCache,
  pruneAndSaveOverviewCache,
  setCachedSummary,
  snapshotToSummary,
  summaryToDshPreview,
  summaryToOverviewCard,
} from './overviewCache.js'

const MAX_AGY_SCAN = 80
const MAX_DSH_SCAN = 120

function minDayKeyForRange(range: OverviewResponse['range'], nowMs: number): string | null {
  if (range === 'all') return null
  if (range === 'today') return dayKeyOf(nowMs)
  const daysBack = range === '7d' ? 6 : 29
  return dayKeyOf(nowMs - daysBack * 86_400_000)
}

function addTally(
  map: Map<string, { count: number; lastTime: number; sessions: Set<string> }>,
  name: string,
  count: number,
  time: number,
  sessionId: string,
): void {
  if (!name) return
  let entry = map.get(name)
  if (!entry) {
    entry = { count: 0, lastTime: time, sessions: new Set() }
    map.set(name, entry)
  }
  entry.count += count
  if (time > entry.lastTime) entry.lastTime = time
  entry.sessions.add(sessionId)
}

function tallyMapToArray(
  map: Map<string, { count: number; lastTime: number; sessions: Set<string> }>,
  limit = 20,
): OverviewTallyItem[] {
  return [...map.entries()]
    .map(([name, v]) => ({
      name,
      count: v.count,
      lastTime: v.lastTime,
      sessions: v.sessions.size,
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, limit)
}

function fallbackDayEntry(s: SessionOverviewSummary): SessionDayLedger {
  return {
    day: dayKeyOf(s.updatedAt),
    uncachedInputTokens: s.tokens.uncachedInputTokens,
    cacheReadTokens: s.tokens.cacheReadTokens,
    cacheWriteTokens: s.tokens.cacheWriteTokens,
    outputTokens: s.tokens.outputTokens,
    billedTokens: s.tokens.totalBilledTokens,
    costUsd: s.costUsd ?? 0,
    requests: 1,
    steps: s.steps,
    turns: s.turns,
    toolCalls: s.toolCalls,
    dshCalls: s.dshCallCount,
    wallMs: s.timing.wallMs,
    modelMs: s.timing.modelMs,
    toolsMs: s.timing.toolsMs,
    otherMs: s.timing.otherMs,
    byRing: { ...s.tokens.byRing },
    toolTally: s.toolTally,
    programTally: s.programTally,
    skillTally: s.skillTally,
    lastTime: s.updatedAt,
  }
}

function agySigOf(e: AgySessionEntry, liveIndex: LiveIndexFile): string {
  const liveConv = liveIndex.conversations[e.conversationId]
  return `${e.size}:${e.mtimeMs}:${liveConv?.updatedAt ?? 0}:${Object.keys(liveIndex.dshCalls).length}`
}

function dshSigOf(e: DshSessionFileEntry): string {
  return `${e.size}:${e.mtimeMs}`
}

export function computeOverviewRevision(opts: {
  range: OverviewResponse['range']
  sourceFilter: OverviewResponse['sourceFilter']
  day?: string
  hostToday: string
  agyEntries: AgySessionEntry[]
  dshEntries: DshSessionFileEntry[]
  liveIndex: LiveIndexFile
}): string {
  const hash = createHash('sha1')
  hash.update(`${opts.range}|${opts.sourceFilter}|${opts.day ?? ''}|${opts.hostToday}|`)
  if (opts.sourceFilter !== 'dsh') {
    for (const e of opts.agyEntries) {
      hash.update(`a:${e.conversationId}:${agySigOf(e, opts.liveIndex)};`)
    }
  }
  if (opts.sourceFilter !== 'antigravity') {
    for (const e of opts.dshEntries) {
      hash.update(`d:${e.sessionId}:${dshSigOf(e)};`)
    }
  }
  return hash.digest('hex').slice(0, 16)
}

export function buildOverview(opts?: {
  range?: OverviewResponse['range']
  sourceFilter?: OverviewResponse['sourceFilter']
  day?: string
  revision?: string
  agyRoot?: string
  dshHome?: string
  pluginDataDir?: string
}): OverviewResponse | { unchanged: true; revision: string } {
  const now = Date.now()
  const hostToday = dayKeyOf(now)
  const range = opts?.range ?? '30d'
  const sourceFilter = opts?.sourceFilter ?? 'all'
  const minDayKey = minDayKeyForRange(range, now)
  const isDayInScope = (day: string): boolean => {
    if (opts?.day) return day === opts.day
    return !minDayKey || day >= minDayKey
  }

  const agyRoot = opts?.agyRoot ?? getAgyRootDir()
  const dshHome = opts?.dshHome ?? getDshHome()
  const pluginDataDir = opts?.pluginDataDir ?? getPluginDataDir()
  const liveIndex = readLiveIndex(pluginDataDir)

  const agyEntries = scanAgySessions(agyRoot).slice(0, MAX_AGY_SCAN)
  const dshEntries = scanDshSessions(dshHome).slice(0, MAX_DSH_SCAN)

  const revision = computeOverviewRevision({
    range,
    sourceFilter,
    day: opts?.day,
    hostToday,
    agyEntries,
    dshEntries,
    liveIndex,
  })
  if (opts?.revision && opts.revision === revision) {
    return { unchanged: true, revision }
  }

  const cache = loadOverviewCache(pluginDataDir)
  const activeKeys = new Set<string>()
  const agySummaries: SessionOverviewSummary[] = []
  const dshSummaries: SessionOverviewSummary[] = []

  if (sourceFilter !== 'dsh') {
    for (const e of agyEntries) {
      const key = `antigravity:${e.conversationId}`
      activeKeys.add(key)
      const sig = agySigOf(e, liveIndex)
      let summary = getCachedSummary(cache, key, sig)
      if (!summary) {
        const snap = parseAgyTranscript(e, { liveIndex, dshHome })
        if (snap) {
          summary = snapshotToSummary(snap)
          setCachedSummary(cache, key, sig, summary)
        }
      }
      if (summary) agySummaries.push(summary)
    }
  }

  if (sourceFilter !== 'antigravity') {
    for (const e of dshEntries) {
      const key = `dsh:${e.sessionId}`
      activeKeys.add(key)
      const sig = dshSigOf(e)
      let summary = getCachedSummary(cache, key, sig)
      if (!summary) {
        const d = parseDshSession(e.filePath)
        if (d) {
          summary = dshDetailToSummary(d)
          setCachedSummary(cache, key, sig, summary)
        }
      }
      if (summary) dshSummaries.push(summary)
    }
  }

  pruneAndSaveOverviewCache(cache, activeKeys)

  const dayBuckets = new Map<string, { tokens: number; costUsd: number; sessions: Set<string>; requests: number }>()
  const ensureDay = (k: string) => {
    let b = dayBuckets.get(k)
    if (!b) {
      b = { tokens: 0, costUsd: 0, sessions: new Set(), requests: 0 }
      dayBuckets.set(k, b)
    }
    return b
  }

  const allCards: OverviewSessionCard[] = []
  const tokenByRing = emptyRingMap()
  const skillMap = new Map<string, { count: number; lastTime: number; sessions: Set<string> }>()
  const toolMap = new Map<string, { count: number; lastTime: number; sessions: Set<string> }>()
  const cmdMap = new Map<string, { count: number; lastTime: number; sessions: Set<string> }>()
  const wsMap = new Map<string, { count: number; lastTime: number; sessions: Set<string> }>()

  let totalBilled = 0
  let totalCacheRead = 0
  let totalInput = 0
  let totalCostUsd = 0
  let totalTurns = 0
  let totalToolCalls = 0
  let totalWallMs = 0
  let totalModelMs = 0
  let totalToolsMs = 0
  let totalOtherMs = 0
  let totalDshMcpRuns = 0
  let agyCount = 0
  let dshCount = 0

  const foldSession = (summary: SessionOverviewSummary) => {
    const ledgerValues = Object.values(summary.dailyLedger ?? {})
    const entries = ledgerValues.length > 0 ? ledgerValues : [fallbackDayEntry(summary)]

    for (const dl of entries) {
      const db = ensureDay(dl.day)
      db.tokens += dl.billedTokens
      db.costUsd += dl.costUsd
      db.sessions.add(summary.id)
      db.requests += dl.requests
    }

    const scoped = entries.filter(dl => isDayInScope(dl.day))
    if (scoped.length === 0) return

    let sBilled = 0
    let sCacheRead = 0
    let sInput = 0
    let sCostUsd = 0
    let sTurns = 0
    let sSteps = 0
    let sToolCalls = 0
    let sDshCalls = 0
    let sWallMs = 0
    let sModelMs = 0
    let sToolsMs = 0
    let sOtherMs = 0
    let sLastTime = 0

    for (const dl of scoped) {
      sBilled += dl.billedTokens
      sCacheRead += dl.cacheReadTokens
      sInput += dl.uncachedInputTokens + dl.cacheReadTokens + dl.cacheWriteTokens
      sCostUsd += dl.costUsd
      sTurns += dl.turns
      sSteps += dl.steps
      sToolCalls += dl.toolCalls
      sDshCalls += dl.dshCalls
      sWallMs += dl.wallMs
      sModelMs += dl.modelMs
      sToolsMs += dl.toolsMs
      sOtherMs += dl.otherMs
      if (dl.lastTime > sLastTime) sLastTime = dl.lastTime

      for (const rk of Object.keys(tokenByRing) as (keyof typeof tokenByRing)[]) {
        tokenByRing[rk] += dl.byRing[rk] ?? 0
      }
      for (const [k, v] of Object.entries(dl.skillTally)) addTally(skillMap, k, v, dl.lastTime, summary.id)
      for (const [k, v] of Object.entries(dl.toolTally)) addTally(toolMap, k, v, dl.lastTime, summary.id)
      for (const [k, v] of Object.entries(dl.programTally)) addTally(cmdMap, k, v, dl.lastTime, summary.id)
    }

    if (summary.kind === 'antigravity') agyCount++
    else dshCount++

    totalBilled += sBilled
    totalCacheRead += sCacheRead
    totalInput += sInput
    totalCostUsd += sCostUsd
    totalTurns += sTurns
    totalToolCalls += sToolCalls
    totalWallMs += sWallMs
    totalModelMs += sModelMs
    totalToolsMs += sToolsMs
    totalOtherMs += sOtherMs
    totalDshMcpRuns += sDshCalls
    addTally(wsMap, summary.workspace, 1, sLastTime || summary.updatedAt, summary.id)

    const baseCard = summaryToOverviewCard(summary)
    allCards.push({
      ...baseCard,
      updatedAt: sLastTime || summary.updatedAt,
      turns: sTurns || 1,
      steps: sSteps,
      billedTokens: sBilled,
      cacheHitRate: sInput > 0 ? sCacheRead / sInput : 0,
      costUsd: sBilled > 0 ? sCostUsd : null,
      dshCallCount: sDshCalls,
      lifetimeBilledTokens: summary.tokens.totalBilledTokens,
      lifetimeCostUsd: summary.costUsd,
    })
  }

  for (const s of agySummaries) foldSession(s)
  for (const d of dshSummaries) foldSession(d)

  allCards.sort((a, b) => b.updatedAt - a.updatedAt)

  const buildDays = (n: number): OverviewDayBucket[] => {
    const out: OverviewDayBucket[] = []
    for (let i = n - 1; i >= 0; i--) {
      const k = dayKeyOf(now - i * 86_400_000)
      const b = dayBuckets.get(k)
      out.push({
        day: k,
        tokens: b?.tokens ?? 0,
        costUsd: b?.costUsd ?? 0,
        sessions: b?.sessions.size ?? 0,
        requests: b?.requests ?? 0,
      })
    }
    return out
  }

  return {
    generatedAt: now,
    hostToday,
    revision,
    range,
    sourceFilter,
    kpis: {
      sessionCount: allCards.length,
      antigravityCount: agyCount,
      dshCount,
      billedTokens: totalBilled,
      costUsd: totalCostUsd,
      cacheHitRate: totalInput > 0 ? totalCacheRead / totalInput : 0,
      turns: totalTurns,
      toolCalls: totalToolCalls,
      wallMs: totalWallMs,
      dshMcpRuns: totalDshMcpRuns,
    },
    tokenByRing,
    timing: {
      wallMs: totalWallMs,
      modelMs: totalModelMs,
      toolsMs: totalToolsMs,
      otherMs: totalOtherMs,
    },
    daily7d: buildDays(7),
    heatmap56d: buildDays(56),
    skills: tallyMapToArray(skillMap, 15),
    tools: tallyMapToArray(toolMap, 15),
    commands: tallyMapToArray(cmdMap, 15),
    workspaces: tallyMapToArray(wsMap, 15),
    sessions: allCards,
  }
}

export function getCachedDshSummaries(dshHome = getDshHome(), pluginDataDir = getPluginDataDir(), limit = 60): DshSummaryPreview[] {
  const files = scanDshSessions(dshHome).slice(0, limit)
  const cache = loadOverviewCache(pluginDataDir)
  const summaries: DshSummaryPreview[] = []
  for (const e of files) {
    const key = `dsh:${e.sessionId}`
    const sig = dshSigOf(e)
    let summary = getCachedSummary(cache, key, sig)
    if (!summary) {
      const d = parseDshSession(e.filePath)
      if (d) {
        summary = dshDetailToSummary(d)
        setCachedSummary(cache, key, sig, summary)
      }
    }
    if (summary) summaries.push(summaryToDshPreview(summary))
  }
  pruneAndSaveOverviewCache(cache)
  return summaries
}

export function getCachedSessionChoices(
  agyEntries: AgySessionEntry[],
  dshHome = getDshHome(),
  pluginDataDir = getPluginDataDir(),
): Array<{ id: string; kind: SessionKind; title: string; updatedAt: number }> {
  const cache = loadOverviewCache(pluginDataDir)
  const out: Array<{ id: string; kind: SessionKind; title: string; updatedAt: number }> = []
  for (const e of agyEntries.slice(0, 25)) {
    const cached = cache.entries.get(`antigravity:${e.conversationId}`)
    out.push({
      id: e.conversationId,
      kind: 'antigravity',
      title: cached?.summary.title || e.conversationId.slice(0, 12),
      updatedAt: cached?.summary.updatedAt ?? e.mtimeMs,
    })
  }
  for (const e of scanDshSessions(dshHome).slice(0, 20)) {
    const cached = cache.entries.get(`dsh:${e.sessionId}`)
    out.push({
      id: e.sessionId,
      kind: 'dsh',
      title: cached?.summary.title || e.sessionId,
      updatedAt: cached?.summary.updatedAt ?? e.mtimeMs,
    })
  }
  out.sort((a, b) => b.updatedAt - a.updatedAt)
  return out
}
