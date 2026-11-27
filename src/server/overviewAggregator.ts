import { dayKeyOf, emptyRingMap } from '../shared/categories.js'
import type {
  OverviewDayBucket,
  OverviewResponse,
  OverviewSessionCard,
  OverviewTallyItem,
  SessionSnapshot,
} from '../shared/types.js'
import { agySnapshotToOverviewCard, getAgyRootDir, parseAgyTranscript, scanAgySessions } from './agyParser.js'
import { readLiveIndex } from './dshLinker.js'
import { dshDetailToOverviewCard, getDshHome, parseDshSession, scanDshSessions } from './dshParser.js'

function rangeStartMs(range: OverviewResponse['range'], nowMs: number): number {
  if (range === 'all') return 0
  if (range === 'today') {
    const d = new Date(nowMs)
    d.setHours(0, 0, 0, 0)
    return d.getTime()
  }
  const days = range === '7d' ? 7 : 30
  return nowMs - days * 86_400_000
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

export function buildOverview(opts?: {
  range?: OverviewResponse['range']
  sourceFilter?: OverviewResponse['sourceFilter']
  day?: string
  agyRoot?: string
  dshHome?: string
}): OverviewResponse {
  const now = Date.now()
  const range = opts?.range ?? '30d'
  const sourceFilter = opts?.sourceFilter ?? 'all'
  const cutoff = rangeStartMs(range, now)

  const agyRoot = opts?.agyRoot ?? getAgyRootDir()
  const dshHome = opts?.dshHome ?? getDshHome()
  const liveIndex = readLiveIndex()

  const agyEntries = scanAgySessions(agyRoot)
  const dshEntries = scanDshSessions(dshHome)

  const agySnapshots: SessionSnapshot[] = []
  for (const e of agyEntries.slice(0, 80)) {
    const snap = parseAgyTranscript(e, { liveIndex, dshHome })
    if (snap) agySnapshots.push(snap)
  }

  const dshDetails = []
  for (const e of dshEntries.slice(0, 120)) {
    const d = parseDshSession(e.filePath)
    if (d) dshDetails.push(d)
  }

  // Build 56-day heatmap & 7-day bar buckets from all sessions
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

  if (sourceFilter !== 'dsh') {
    for (const s of agySnapshots) {
      const dk = dayKeyOf(s.updatedAt)
      const db = ensureDay(dk)
      db.tokens += s.tokens.totalBilledTokens
      db.costUsd += s.costUsd ?? 0
      db.sessions.add(s.id)
      db.requests += s.requests.length

      if (s.updatedAt < cutoff) continue
      if (opts?.day && dk !== opts.day) continue

      agyCount++
      allCards.push(agySnapshotToOverviewCard(s))
      totalBilled += s.tokens.totalBilledTokens
      totalCacheRead += s.tokens.cacheReadTokens
      totalInput += s.tokens.uncachedInputTokens + s.tokens.cacheReadTokens
      totalCostUsd += s.costUsd ?? 0
      totalTurns += s.turns
      totalToolCalls += s.toolCalls
      totalWallMs += s.timing.wallMs
      totalModelMs += s.timing.modelMs
      totalToolsMs += s.timing.toolsMs
      totalOtherMs += s.timing.otherMs
      totalDshMcpRuns += s.dshCallCount

      for (const rk of Object.keys(tokenByRing) as (keyof typeof tokenByRing)[]) {
        tokenByRing[rk] += s.tokens.byRing[rk] ?? 0
      }
      for (const [k, v] of Object.entries(s.skillTally)) addTally(skillMap, k, v, s.updatedAt, s.id)
      for (const [k, v] of Object.entries(s.toolTally)) addTally(toolMap, k, v, s.updatedAt, s.id)
      for (const [k, v] of Object.entries(s.programTally)) addTally(cmdMap, k, v, s.updatedAt, s.id)
      addTally(wsMap, s.workspace || 'Antigravity', 1, s.updatedAt, s.id)
    }
  }

  if (sourceFilter !== 'antigravity') {
    for (const d of dshDetails) {
      const dk = dayKeyOf(d.updatedAt)
      const db = ensureDay(dk)
      db.tokens += d.tokens.totalBilledTokens
      db.costUsd += d.costUsd ?? 0
      db.sessions.add(d.id)
      db.requests += d.requests.length

      if (d.updatedAt < cutoff) continue
      if (opts?.day && dk !== opts.day) continue

      dshCount++
      allCards.push(dshDetailToOverviewCard(d))
      totalBilled += d.tokens.totalBilledTokens
      totalCacheRead += d.tokens.cacheReadTokens
      totalInput += d.tokens.uncachedInputTokens + d.tokens.cacheReadTokens + d.tokens.cacheWriteTokens
      totalCostUsd += d.costUsd ?? 0
      totalTurns += d.turns
      totalToolCalls += d.toolCalls
      totalWallMs += d.timing.wallMs
      totalModelMs += d.timing.modelMs
      totalToolsMs += d.timing.toolsMs
      totalOtherMs += d.timing.otherMs

      for (const rk of Object.keys(tokenByRing) as (keyof typeof tokenByRing)[]) {
        tokenByRing[rk] += d.tokens.byRing[rk] ?? 0
      }
      for (const [k, v] of Object.entries(d.toolTally)) addTally(toolMap, k, v, d.updatedAt, d.id)
      for (const [k, v] of Object.entries(d.programTally)) addTally(cmdMap, k, v, d.updatedAt, d.id)
      addTally(wsMap, d.cwd || 'DSH', 1, d.updatedAt, d.id)
    }
  }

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
