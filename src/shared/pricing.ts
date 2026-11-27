import type { CostCurrency } from './types.js'

export interface ModelPriceRate {
  hit: number   // USD per 1M cached input tokens
  miss: number  // USD per 1M uncached input tokens
  write: number // USD per 1M cache write tokens
  out: number   // USD per 1M output tokens
  contextWindow: number
  maxOutputTokens: number
}

const USD_PER_CNY = 0.15
const BEIJING_OFFSET_MS = 8 * 3_600_000

interface CatalogEntry {
  match: RegExp
  providerHint?: string
  rate: ModelPriceRate
}

const CATALOG: CatalogEntry[] = [
  // Gemini models
  {
    match: /gemini.*4.*neon|gemini-4|neon/i,
    rate: { hit: 0.31, miss: 1.25, write: 1.56, out: 10.0, contextWindow: 1_048_576, maxOutputTokens: 65_536 },
  },
  {
    match: /gemini.*pro/i,
    rate: { hit: 0.31, miss: 1.25, write: 1.56, out: 10.0, contextWindow: 1_048_576, maxOutputTokens: 65_536 },
  },
  {
    match: /gemini.*flash-lite/i,
    rate: { hit: 0.025, miss: 0.10, write: 0.125, out: 0.40, contextWindow: 1_048_576, maxOutputTokens: 65_536 },
  },
  {
    match: /gemini.*flash/i,
    rate: { hit: 0.075, miss: 0.30, write: 0.375, out: 2.50, contextWindow: 1_048_576, maxOutputTokens: 65_536 },
  },
  // DeepSeek models (off-peak / standard list price in USD per 1M)
  {
    match: /deepseek-v4|deepseek.*reasoner|deepseek-r1/i,
    providerHint: 'deepseek',
    rate: { hit: 0.07, miss: 0.28, write: 0.28, out: 0.42, contextWindow: 1_000_000, maxOutputTokens: 64_000 },
  },
  {
    match: /deepseek/i,
    providerHint: 'deepseek',
    rate: { hit: 0.07, miss: 0.28, write: 0.28, out: 0.42, contextWindow: 128_000, maxOutputTokens: 32_768 },
  },
  // Claude models
  {
    match: /claude.*opus/i,
    rate: { hit: 1.50, miss: 15.0, write: 18.75, out: 75.0, contextWindow: 200_000, maxOutputTokens: 32_000 },
  },
  {
    match: /claude.*sonnet/i,
    rate: { hit: 0.30, miss: 3.0, write: 3.75, out: 15.0, contextWindow: 200_000, maxOutputTokens: 64_000 },
  },
  {
    match: /claude.*haiku/i,
    rate: { hit: 0.08, miss: 0.80, write: 1.0, out: 4.0, contextWindow: 200_000, maxOutputTokens: 16_384 },
  },
  // Qwen / GLM / GPT / Hy
  {
    match: /qwen.*max|qwen4/i,
    rate: { hit: 0.12, miss: 0.40, write: 0.40, out: 1.20, contextWindow: 256_000, maxOutputTokens: 32_768 },
  },
  {
    match: /qwen/i,
    rate: { hit: 0.05, miss: 0.15, write: 0.15, out: 0.60, contextWindow: 128_000, maxOutputTokens: 16_384 },
  },
  {
    match: /glm/i,
    rate: { hit: 0.10, miss: 0.30, write: 0.30, out: 1.00, contextWindow: 200_000, maxOutputTokens: 32_768 },
  },
  {
    match: /gpt/i,
    rate: { hit: 0.50, miss: 2.00, write: 2.00, out: 8.00, contextWindow: 256_000, maxOutputTokens: 32_768 },
  },
  {
    match: /hy4flash/i,
    rate: { hit: 0.03, miss: 0.10, write: 0.10, out: 0.40, contextWindow: 256_000, maxOutputTokens: 32_768 },
  },
]

const DEFAULT_RATE: ModelPriceRate = {
  hit: 0.15,
  miss: 0.60,
  write: 0.75,
  out: 3.0,
  contextWindow: 200_000,
  maxOutputTokens: 32_768,
}

export function isDeepSeekProvider(provider: string | undefined, model: string | undefined): boolean {
  const p = (provider ?? '').toLowerCase()
  const m = (model ?? '').toLowerCase()
  return p === 'deepseek' || (p === '' && m.includes('deepseek'))
}

export function isBeijingPeak(timeMs: number): boolean {
  const at = new Date(timeMs + BEIJING_OFFSET_MS)
  const day = at.getUTCDay()
  if (day === 0 || day === 6) return false
  const h = at.getUTCHours()
  return (h >= 9 && h < 12) || (h >= 14 && h < 18)
}

export function lookupModelRate(model: string | undefined, provider?: string): ModelPriceRate {
  const m = (model ?? '').trim()
  if (m) {
    for (const entry of CATALOG) {
      if (entry.match.test(m)) return entry.rate
    }
  }
  if ((provider ?? '').toLowerCase().includes('deepseek')) {
    return CATALOG[4].rate
  }
  return DEFAULT_RATE
}

export function computeStepCostUsd(
  usage: { uncached: number; cacheRead: number; cacheWrite: number; output: number },
  model: string | undefined,
  provider: string | undefined,
  timeMs: number,
): number {
  const rate = lookupModelRate(model, provider)
  const peakFactor = isDeepSeekProvider(provider, model) && isBeijingPeak(timeMs) ? 2 : 1
  const usd =
    (usage.cacheRead * rate.hit +
      usage.uncached * rate.miss +
      usage.cacheWrite * rate.write +
      usage.output * rate.out) *
    peakFactor /
    1_000_000
  return Number.isFinite(usd) ? usd : 0
}

export function formatCost(usd: number | null | undefined, currency: CostCurrency): string {
  if (usd === null || usd === undefined || !Number.isFinite(usd)) return '—'
  const val = currency === 'cny' ? usd / USD_PER_CNY : usd
  const sym = currency === 'cny' ? '¥' : '$'
  if (val === 0) return `${sym}0.00`
  if (val < 0.01) return `${sym}${val.toFixed(4)}`
  if (val < 1) return `${sym}${val.toFixed(3)}`
  return `${sym}${val.toFixed(2)}`
}
