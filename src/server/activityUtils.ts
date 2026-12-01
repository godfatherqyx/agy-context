import { dayKeyOf, emptyRingMap } from '../shared/categories.js'
import type { Category, CommandExecution, FileActivityEntry, FileOpLogEntry, RingCategory, SessionDayLedger } from '../shared/types.js'

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'bmp', 'ico'])

function isImagePath(p: string): boolean {
  const dot = p.lastIndexOf('.')
  if (dot < 0) return false
  return IMAGE_EXTS.has(p.slice(dot + 1).toLowerCase())
}

function baseNameOf(p: string): string {
  const norm = p.replace(/\\/g, '/')
  const idx = norm.lastIndexOf('/')
  return idx >= 0 ? norm.slice(idx + 1) : norm
}

function countLines(s: unknown): number {
  if (typeof s !== 'string' || s.length === 0) return 0
  let count = 1
  for (let i = 0; i < s.length; i++) {
    if (s.charCodeAt(i) === 10) count++
  }
  return count
}

export class FileActivityTracker {
  private map = new Map<string, FileActivityEntry>()

  record(
    rawPath: unknown,
    kind: 'read' | 'write' | 'search' | 'image',
    step: number,
    time: number,
    tool: string,
    opts?: { addedLines?: number; removedLines?: number; browserItemId?: string },
  ): void {
    if (typeof rawPath !== 'string') return
    const path = rawPath.trim()
    if (!path || path === '.' || path.length > 500) return

    const effectiveKind = kind === 'read' && isImagePath(path) ? 'image' : kind
    let entry = this.map.get(path)
    if (!entry) {
      entry = {
        path,
        name: baseNameOf(path) || path,
        reads: 0,
        writes: 0,
        searches: 0,
        images: 0,
        addedLines: 0,
        removedLines: 0,
        lastTime: time,
        lastStep: step,
        ops: [],
      }
      this.map.set(path, entry)
    }

    if (effectiveKind === 'read') entry.reads++
    else if (effectiveKind === 'write') entry.writes++
    else if (effectiveKind === 'search') entry.searches++
    else if (effectiveKind === 'image') entry.images++

    const added = opts?.addedLines ?? 0
    const removed = opts?.removedLines ?? 0
    entry.addedLines += added
    entry.removedLines += removed
    if (time >= entry.lastTime) {
      entry.lastTime = time
      entry.lastStep = step
    }

    const op: FileOpLogEntry = {
      step,
      time,
      kind: effectiveKind,
      tool,
      ...(added > 0 ? { addedLines: added } : {}),
      ...(removed > 0 ? { removedLines: removed } : {}),
      ...(opts?.browserItemId ? { browserItemId: opts.browserItemId } : {}),
    }
    if (entry.ops.length < 100) entry.ops.push(op)
  }

  toArray(): FileActivityEntry[] {
    return [...this.map.values()].sort((a, b) => {
      const ca = a.reads + a.writes + a.searches + a.images
      const cb = b.reads + b.writes + b.searches + b.images
      if (cb !== ca) return cb - ca
      return b.lastTime - a.lastTime
    })
  }
}

export function extractLineDelta(args: Record<string, unknown>): { added: number; removed: number } {
  if (typeof args.Content === 'string') {
    return { added: countLines(args.Content), removed: 0 }
  }
  if (typeof args.content === 'string') {
    return { added: countLines(args.content), removed: 0 }
  }
  if (typeof args.Replacement === 'string' || typeof args.Target === 'string') {
    return {
      added: countLines(args.Replacement),
      removed: countLines(args.Target),
    }
  }
  if (typeof args.new_str === 'string' || typeof args.old_str === 'string') {
    return {
      added: countLines(args.new_str),
      removed: countLines(args.old_str),
    }
  }
  if (typeof args.newText === 'string' || typeof args.oldText === 'string') {
    return {
      added: countLines(args.newText),
      removed: countLines(args.oldText),
    }
  }
  return { added: 0, removed: 0 }
}

const SHELL_PREFIX_RE = /^(?:sudo|env|nohup|time|nice|command)\s+/
const ENV_ASSIGN_RE = /^[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|[^\s]*)\s+/

export function extractProgramsFromCommand(cmd: string): string[] {
  if (!cmd) return []
  const segments = cmd.split(/(?:&&|\|\||;|\||\n)/)
  const programs: string[] = []
  const seen = new Set<string>()

  for (const seg of segments) {
    let s = seg.trim()
    while (ENV_ASSIGN_RE.test(s)) {
      s = s.replace(ENV_ASSIGN_RE, '').trim()
    }
    while (SHELL_PREFIX_RE.test(s)) {
      s = s.replace(SHELL_PREFIX_RE, '').trim()
    }
    if (!s || s.startsWith('#')) continue
    const token = s.split(/\s+/)[0]?.replace(/^['"]|['"]$/g, '')
    if (!token) continue
    const base = token.includes('/') ? token.slice(token.lastIndexOf('/') + 1) : token
    if (!base || base.startsWith('-') || base === 'true' || base === 'false' || base === 'cd' || base === 'echo') continue
    if (!seen.has(base)) {
      seen.add(base)
      programs.push(base)
    }
  }
  return programs
}

export function bumpTally(map: Record<string, number>, key: string, inc = 1): void {
  if (!key || key === '__proto__') return
  map[key] = (map[key] ?? 0) + inc
}

export function parseCommandExitFromText(text: string): { exitCode: number | null; status: CommandExecution['status'] } {
  if (!text) return { exitCode: null, status: 'unknown' }
  const m = text.match(/Command exited with code (\d+)/i) || text.match(/exit(?:ed)?(?:\s+with)?\s+code\s*:?\s*(\d+)/i)
  if (m) {
    const code = Number(m[1])
    return { exitCode: code, status: code === 0 ? 'ok' : 'error' }
  }
  if (/^\[FAIL\]/m.test(text) || /Checks:\s*\d+\/\d+\s*failed/i.test(text)) {
    return { exitCode: 1, status: 'error' }
  }
  if (/^\[PASS\]/m.test(text) || /Checks:\s*(\d+)\/\1\s*passed/i.test(text)) {
    return { exitCode: 0, status: 'ok' }
  }
  return { exitCode: null, status: 'ok' }
}

export function ensureDayLedger(
  map: Map<string, SessionDayLedger>,
  turnsMap: Map<string, Set<number>>,
  ts: number,
): SessionDayLedger {
  const safeTs = ts > 0 && Number.isFinite(ts) ? ts : Date.now()
  const day = dayKeyOf(safeTs)
  let entry = map.get(day)
  if (!entry) {
    entry = {
      day,
      uncachedInputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 0,
      billedTokens: 0,
      costUsd: 0,
      requests: 0,
      steps: 0,
      turns: 0,
      toolCalls: 0,
      dshCalls: 0,
      wallMs: 0,
      modelMs: 0,
      toolsMs: 0,
      otherMs: 0,
      byRing: emptyRingMap(),
      toolTally: {},
      programTally: {},
      skillTally: {},
      lastTime: safeTs,
    }
    map.set(day, entry)
    turnsMap.set(day, new Set())
  } else if (safeTs > entry.lastTime) {
    entry.lastTime = safeTs
  }
  return entry
}

export function finalizeDayLedgers(
  map: Map<string, SessionDayLedger>,
  turnsMap: Map<string, Set<number>>,
): Record<string, SessionDayLedger> {
  const out: Record<string, SessionDayLedger> = {}
  for (const [day, entry] of map.entries()) {
    entry.turns = turnsMap.get(day)?.size ?? 0
    entry.wallMs = Math.max(entry.wallMs, entry.modelMs + entry.toolsMs)
    entry.otherMs = Math.max(0, entry.wallMs - entry.modelMs - entry.toolsMs)
    out[day] = entry
  }
  return out
}

export function allocateStepRing(
  byRing: Record<RingCategory, number>,
  cats: Record<Category, number>,
  inputBilled: number,
  outputBilled: number,
  gen: {
    reasoning: number
    answer: number
    call: number
    assistantReasoning: number
    assistantAnswer: number
    assistantCall: number
  },
): void {
  if (inputBilled > 0) {
    const catSum =
      cats.system + cats.tools + cats.user + cats.inject + cats.skill + cats.assistant + cats.tool
    if (catSum <= 0) {
      byRing.inject += inputBilled
    } else {
      const scale = inputBilled / catSum
      byRing.system += Math.round(cats.system * scale)
      byRing.tools += Math.round(cats.tools * scale)
      byRing.user += Math.round(cats.user * scale)
      byRing.inject += Math.round(cats.inject * scale)
      byRing.skill += Math.round(cats.skill * scale)
      byRing.toolCalls += Math.round(cats.tool * scale)

      const aSum = gen.assistantReasoning + gen.assistantAnswer + gen.assistantCall
      const aScaled = Math.round(cats.assistant * scale)
      if (aScaled > 0) {
        if (aSum <= 0) {
          byRing.answers += aScaled
        } else {
          byRing.thinking += Math.round((aScaled * gen.assistantReasoning) / aSum)
          byRing.answers += Math.round((aScaled * gen.assistantAnswer) / aSum)
          byRing.toolCalls += Math.round((aScaled * gen.assistantCall) / aSum)
        }
      }
    }
  }

  if (outputBilled > 0) {
    const gSum = gen.reasoning + gen.answer + gen.call
    if (gSum <= 0) {
      byRing.answers += outputBilled
    } else {
      byRing.thinking += Math.round((outputBilled * gen.reasoning) / gSum)
      byRing.answers += Math.round((outputBilled * gen.answer) / gSum)
      byRing.toolCalls += Math.round((outputBilled * gen.call) / gSum)
    }
  }
}
