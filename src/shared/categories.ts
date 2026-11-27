import type { Category, RingCategory } from './types.js'

export const CATEGORIES: readonly { key: Category; color: string }[] = [
  { key: 'system', color: '#6366f1' },
  { key: 'tools', color: '#f59e0b' },
  { key: 'user', color: '#22c55e' },
  { key: 'inject', color: '#a855f7' },
  { key: 'skill', color: '#f97316' },
  { key: 'assistant', color: '#3b82f6' },
  { key: 'tool', color: '#14b8a6' },
]

export const CAT_COLOR: Record<Category, string> = {
  system: '#6366f1',
  tools: '#f59e0b',
  user: '#22c55e',
  inject: '#a855f7',
  skill: '#f97316',
  assistant: '#3b82f6',
  tool: '#14b8a6',
}

export const RING_ORDER: readonly RingCategory[] = [
  'system',
  'tools',
  'user',
  'inject',
  'skill',
  'toolCalls',
  'thinking',
  'answers',
]

export const RING_COLOR: Record<RingCategory, string> = {
  system: '#6366f1',
  tools: '#f59e0b',
  user: '#22c55e',
  inject: '#a855f7',
  skill: '#f97316',
  toolCalls: '#14b8a6',
  thinking: '#8b5cf6',
  answers: '#ec4899',
}

export function emptyCategoryMap(): Record<Category, number> {
  return {
    system: 0,
    tools: 0,
    user: 0,
    inject: 0,
    skill: 0,
    assistant: 0,
    tool: 0,
  }
}

export function emptyRingMap(): Record<RingCategory, number> {
  return {
    system: 0,
    tools: 0,
    user: 0,
    inject: 0,
    skill: 0,
    toolCalls: 0,
    thinking: 0,
    answers: 0,
  }
}

export function estimateTokensFromText(text: string | undefined | null): number {
  if (!text) return 0
  return Math.max(1, Math.ceil(text.length / 4))
}

export function fmtTokens(n: number | undefined | null): string {
  if (n === undefined || n === null || !Number.isFinite(n)) return '0'
  const abs = Math.abs(n)
  const sign = n < 0 ? '-' : ''
  if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(2)}M`
  if (abs >= 10_000) return `${sign}${(abs / 1_000).toFixed(1)}k`
  if (abs >= 1_000) return `${sign}${(abs / 1_000).toFixed(2)}k`
  return `${sign}${Math.round(abs)}`
}

export function fmtCompactNumber(n: number): string {
  if (!Number.isFinite(n)) return '0'
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (Math.abs(n) >= 1_000) return `${(n / 1_000).toFixed(1)}k`
  return String(Math.round(n))
}

export function fmtDuration(ms: number | undefined | null): string {
  if (ms === undefined || ms === null || !Number.isFinite(ms) || ms <= 0) return '0s'
  if (ms < 1000) return `${Math.round(ms)}ms`
  const s = ms / 1000
  if (s < 60) return `${s.toFixed(1)}s`
  const m = Math.floor(s / 60)
  const remS = Math.round(s % 60)
  if (m < 60) return `${m}m ${remS}s`
  const h = Math.floor(m / 60)
  const remM = m % 60
  return `${h}h ${remM}m`
}

export function fmtPct(ratio: number | undefined | null): string {
  if (ratio === undefined || ratio === null || !Number.isFinite(ratio)) return '0%'
  return `${(ratio * 100).toFixed(1)}%`
}

export function fmtTimeShort(ts: number): string {
  if (!ts || !Number.isFinite(ts)) return ''
  const d = new Date(ts)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  const ss = String(d.getSeconds()).padStart(2, '0')
  return `${hh}:${mm}:${ss}`
}

export function fmtDateTime(ts: number): string {
  if (!ts || !Number.isFinite(ts)) return ''
  const d = new Date(ts)
  const mo = String(d.getMonth() + 1).padStart(2, '0')
  const da = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${mo}-${da} ${hh}:${mm}`
}

export function dayKeyOf(ts: number): string {
  const d = new Date(ts)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}
