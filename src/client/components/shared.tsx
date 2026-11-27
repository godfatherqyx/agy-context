import type { App } from '@modelcontextprotocol/ext-apps'
import { z } from 'zod'
import { RING_COLOR, RING_ORDER, fmtDuration, fmtTokens } from '../../shared/categories.js'
import { catLabel, ringLabel, t } from '../../shared/i18n.js'
import type { Category, Locale, RingCategory } from '../../shared/types.js'

const TogglePaneResultSchema = z.object({ isError: z.boolean().optional() }).passthrough()

export async function openWorkspaceFileInAntigravity(app: App, filePath: string): Promise<boolean> {
  if (!filePath.startsWith('/')) return false
  try {
    const uri = `file://${encodeURI(filePath)}`
    const reqPayload = {
      method: 'com.google.antigravity/toggle-aux-pane',
      params: { tabType: 'fileView', uri },
    } as unknown as Parameters<App['request']>[0]
    const res = await app.request(reqPayload, TogglePaneResultSchema)
    return !res.isError
  } catch {
    return false
  }
}

export function DonutChart({
  slices,
  centerLabel,
  centerValue,
  size = 96,
}: {
  slices: Array<{ key: string; label: string; color: string; value: number }>
  centerLabel: string
  centerValue: string
  size?: number
}) {
  const positive = slices.filter(s => s.value > 0)
  const total = positive.reduce((a, b) => a + b.value, 0)
  const r = 36
  const cx = 48
  const cy = 48
  const circ = 2 * Math.PI * r

  let offset = 0
  return (
    <svg width={size} height={size} viewBox="0 0 96 96" style={{ flex: 'none' }}>
      <circle cx={cx} cy={cy} r={r} fill="none" stroke="var(--bd-0)" strokeWidth="12" />
      {total > 0 &&
        positive.map(s => {
          const frac = s.value / total
          const dash = frac * circ
          const el = (
            <circle
              key={s.key}
              cx={cx}
              cy={cy}
              r={r}
              fill="none"
              stroke={s.color}
              strokeWidth="12"
              strokeDasharray={`${dash} ${circ - dash}`}
              strokeDashoffset={-offset}
              transform={`rotate(-90 ${cx} ${cy})`}
            />
          )
          offset += dash
          return el
        })}
      <text x={cx} y={cy - 3} textAnchor="middle" fill="var(--fg-1)" fontSize="8">
        {centerLabel}
      </text>
      <text x={cx} y={cy + 10} textAnchor="middle" fill="var(--fg-0)" fontSize="11" fontWeight="700">
        {centerValue}
      </text>
    </svg>
  )
}

export function TokenDonutCard({
  locale,
  byRing,
  totalBilled,
  cacheHitRate,
  uncached,
  cacheRead,
  output,
}: {
  locale: Locale
  byRing: Record<RingCategory, number>
  totalBilled: number
  cacheHitRate?: number
  uncached?: number
  cacheRead?: number
  output?: number
}) {
  const slices = RING_ORDER.map(k => ({
    key: k,
    label: ringLabel(locale, k),
    color: RING_COLOR[k],
    value: byRing[k] || 0,
  }))
  const sum = slices.reduce((a, b) => a + b.value, 0)

  return (
    <div className="ac-card">
      <div className="ac-card-hdr">
        <span className="ac-card-title">{t(locale, 'tokens.title')}</span>
        {cacheHitRate !== undefined && (
          <span className="ac-card-sub">
            {t(locale, 'stats.cacheHit')}: {(cacheHitRate * 100).toFixed(1)}%
          </span>
        )}
      </div>
      <div className="ac-donut-row">
        <DonutChart
          slices={slices}
          centerLabel={t(locale, 'tokens.total')}
          centerValue={fmtTokens(totalBilled)}
        />
        <div className="ac-donut-list">
          {slices
            .filter(s => s.value > 0)
            .map(s => (
              <div key={s.key} className="ac-donut-line">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <span className="ac-dot" style={{ background: s.color }} />
                  <span>{s.label}</span>
                </span>
                <span style={{ color: 'var(--fg-1)' }}>
                  {fmtTokens(s.value)} ({sum > 0 ? ((s.value / sum) * 100).toFixed(0) : 0}%)
                </span>
              </div>
            ))}
        </div>
      </div>
      {uncached !== undefined && (
        <div className="ac-legend" style={{ borderTop: '1px solid var(--bd-0)', paddingTop: 5 }}>
          <span className="ac-card-sub">{t(locale, 'tokens.uncached')}: {fmtTokens(uncached)}</span>
          <span className="ac-card-sub">{t(locale, 'tokens.cacheRead')}: {fmtTokens(cacheRead)}</span>
          <span className="ac-card-sub">{t(locale, 'tokens.output')}: {fmtTokens(output)}</span>
        </div>
      )}
    </div>
  )
}

export function TimingDonutCard({
  locale,
  wallMs,
  modelMs,
  toolsMs,
  otherMs,
  avgTps,
}: {
  locale: Locale
  wallMs: number
  modelMs: number
  toolsMs: number
  otherMs: number
  avgTps?: number | null
}) {
  const slices = [
    { key: 'model', label: t(locale, 'timing.model'), color: '#3b82f6', value: modelMs },
    { key: 'tools', label: t(locale, 'timing.tools'), color: '#14b8a6', value: toolsMs },
    { key: 'other', label: t(locale, 'timing.other'), color: '#94a3b8', value: otherMs },
  ]
  return (
    <div className="ac-card">
      <div className="ac-card-hdr">
        <span className="ac-card-title">{t(locale, 'timing.title')}</span>
        {avgTps !== undefined && avgTps !== null && (
          <span className="ac-card-sub">{t(locale, 'timing.tps')}: {avgTps} tok/s</span>
        )}
      </div>
      <div className="ac-donut-row">
        <DonutChart
          slices={slices}
          centerLabel={t(locale, 'timing.total')}
          centerValue={fmtDuration(wallMs)}
        />
        <div className="ac-donut-list">
          {slices.map(s => (
            <div key={s.key} className="ac-donut-line">
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <span className="ac-dot" style={{ background: s.color }} />
                <span>{s.label}</span>
              </span>
              <span style={{ color: 'var(--fg-1)' }}>
                {fmtDuration(s.value)} ({wallMs > 0 ? ((s.value / wallMs) * 100).toFixed(0) : 0}%)
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

export function StackedCompositionBar({
  locale,
  categories,
  contextWindow,
  maxOutputTokens,
  total,
}: {
  locale: Locale
  categories: Record<Category, number>
  contextWindow: number
  maxOutputTokens: number
  total: number
}) {
  const items: Array<{ key: Category; color: string; val: number }> = [
    { key: 'system', color: '#6366f1', val: categories.system },
    { key: 'tools', color: '#f59e0b', val: categories.tools },
    { key: 'user', color: '#22c55e', val: categories.user },
    { key: 'inject', color: '#a855f7', val: categories.inject },
    { key: 'skill', color: '#f97316', val: categories.skill },
    { key: 'assistant', color: '#3b82f6', val: categories.assistant },
    { key: 'tool', color: '#14b8a6', val: categories.tool },
  ]
  const catSum = items.reduce((a, b) => a + b.val, 0)
  const used = Math.max(total, catSum)
  const win = Math.max(contextWindow, used, 1)
  const outputReserve = Math.min(maxOutputTokens, Math.round(win * 0.2))
  const headroom = Math.max(0, Math.round(win * 0.1) - Math.max(0, used - win * 0.7))
  const free = Math.max(0, win - used - outputReserve)

  return (
    <div className="ac-bar-wrap">
      <div className="ac-stacked-bar">
        {items.map(it => {
          const pct = (it.val / win) * 100
          if (pct <= 0) return null
          return (
            <div
              key={it.key}
              className="ac-stacked-seg"
              style={{ width: `${pct}%`, background: it.color }}
              title={`${catLabel(locale, it.key)}: ${fmtTokens(it.val)}`}
            />
          )
        })}
        {free > 0 && <div style={{ width: `${(free / win) * 100}%` }} />}
        {headroom > 0 && (
          <div
            className="ac-stacked-seg ac-reserve-hatch"
            style={{ width: `${(headroom / win) * 100}%`, opacity: 0.55 }}
            title={t(locale, 'overview.reserveHeadroom')}
          />
        )}
        {outputReserve > 0 && (
          <div
            className="ac-stacked-seg ac-reserve-hatch"
            style={{ width: `${(outputReserve / win) * 100}%` }}
            title={`${t(locale, 'overview.reserveOutput')}: ${fmtTokens(outputReserve)}`}
          />
        )}
      </div>
      <div className="ac-legend">
        {items
          .filter(it => it.val > 0)
          .map(it => (
            <span key={it.key} className="ac-legend-item">
              <span className="ac-dot" style={{ background: it.color }} />
              <span>{catLabel(locale, it.key)}</span>
              <strong style={{ color: 'var(--fg-0)' }}>{fmtTokens(it.val)}</strong>
              <span style={{ color: 'var(--fg-2)' }}>
                ({used > 0 ? ((it.val / used) * 100).toFixed(1) : '0'}%)
              </span>
            </span>
          ))}
        <span className="ac-legend-item" style={{ color: 'var(--fg-1)' }}>
          {t(locale, 'overview.free')}: {fmtTokens(Math.max(0, win - used))} / {fmtTokens(win)}
        </span>
      </div>
    </div>
  )
}
