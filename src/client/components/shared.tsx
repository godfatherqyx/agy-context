import type { App } from '@modelcontextprotocol/ext-apps'
import { useState } from 'react'
import { z } from 'zod'
import { RING_COLOR, RING_ORDER, fmtDuration, fmtPct, fmtTokens } from '../../shared/categories.js'
import { catLabel, ringLabel, t } from '../../shared/i18n.js'
import type { Category, Locale, RingCategory, TimingSpan } from '../../shared/types.js'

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
  hoveredKey,
  onHover,
}: {
  slices: Array<{ key: string; label: string; color: string; value: number }>
  centerLabel: string
  centerValue: string
  size?: number
  hoveredKey?: string | null
  onHover?: (key: string | null) => void
}) {
  const positive = slices.filter(s => s.value > 0)
  const total = positive.reduce((a, b) => a + b.value, 0)
  const r = 36
  const cx = 48
  const cy = 48
  const circ = 2 * Math.PI * r

  let offset = 0
  return (
    <div className="ac-donut-wrap">
      <svg
        width={size}
        height={size}
        viewBox="0 0 96 96"
        className={hoveredKey ? 'ac-donut-dim' : ''}
        style={{ display: 'block' }}
      >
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
                className={`ac-donut-seg ${hoveredKey === s.key ? 'on' : ''}`}
                onMouseEnter={() => onHover?.(s.key)}
                onMouseLeave={() => onHover?.(null)}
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
    </div>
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
  const [hovered, setHovered] = useState<string | null>(null)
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
          hoveredKey={hovered}
          onHover={setHovered}
        />
        <div className="ac-donut-list">
          {slices
            .filter(s => s.value > 0)
            .map(s => (
              <div
                key={s.key}
                className={`ac-donut-line ${hovered === s.key ? 'on' : hovered ? 'dim' : ''}`}
                onMouseEnter={() => setHovered(s.key)}
                onMouseLeave={() => setHovered(null)}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
                  <span className="ac-dot" style={{ background: s.color }} />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.label}</span>
                </span>
                <span style={{ color: 'var(--fg-1)', flex: 'none' }}>
                  {fmtTokens(s.value)} ({sum > 0 ? ((s.value / sum) * 100).toFixed(0) : 0}%)
                </span>
              </div>
            ))}
        </div>
      </div>
      {uncached !== undefined && (
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: '4px 12px',
            borderTop: 'var(--line-fine)',
            paddingTop: 6,
            marginTop: 'auto',
          }}
        >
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
  spans,
}: {
  locale: Locale
  wallMs: number
  modelMs: number
  toolsMs: number
  otherMs: number
  avgTps?: number | null
  spans?: TimingSpan[]
}) {
  const [hovered, setHovered] = useState<string | null>(null)
  const slices = [
    { key: 'model', label: t(locale, 'timing.model'), color: 'var(--blue)', value: modelMs },
    { key: 'tools', label: t(locale, 'timing.tools'), color: 'var(--teal)', value: toolsMs },
    { key: 'other', label: t(locale, 'timing.other'), color: '#94a3b8', value: otherMs },
  ]

  // Compact chronological timing strip segments
  const stripSegs: Array<{ left: number; width: number; color: string }> = []
  if (spans && spans.length > 0 && wallMs > 0) {
    let cursor = 0
    for (const sp of spans.slice(0, 120)) {
      const dur = Math.max(0, sp.end - sp.start)
      if (dur <= 0) continue
      const w = (dur / wallMs) * 100
      if (cursor >= 100) break
      stripSegs.push({
        left: cursor,
        width: Math.min(w, 100 - cursor),
        color: sp.kind === 'model' ? 'var(--blue)' : sp.kind === 'tools' ? 'var(--teal)' : '#94a3b8',
      })
      cursor += w
    }
  } else if (wallMs > 0) {
    const mW = (modelMs / wallMs) * 100
    const tW = (toolsMs / wallMs) * 100
    const oW = Math.max(0, 100 - mW - tW)
    if (mW > 0) stripSegs.push({ left: 0, width: mW, color: 'var(--blue)' })
    if (tW > 0) stripSegs.push({ left: mW, width: tW, color: 'var(--teal)' })
    if (oW > 0) stripSegs.push({ left: mW + tW, width: oW, color: '#94a3b8' })
  }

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
          hoveredKey={hovered}
          onHover={setHovered}
        />
        <div className="ac-donut-list">
          {slices.map(s => (
            <div
              key={s.key}
              className={`ac-donut-line ${hovered === s.key ? 'on' : hovered ? 'dim' : ''}`}
              onMouseEnter={() => setHovered(s.key)}
              onMouseLeave={() => setHovered(null)}
            >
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

      {wallMs > 0 && (
        <div className="ac-tstrip" style={{ marginTop: 'auto' }}>
          <div className="ac-tstrip-bar">
            {stripSegs.map((seg, i) => (
              <div
                key={i}
                className="ac-tstrip-seg"
                style={{ left: `${seg.left}%`, width: `${Math.max(0.5, seg.width)}%`, background: seg.color }}
              />
            ))}
          </div>
          <div className="ac-tstrip-axis">
            <span>0</span>
            <span>{fmtDuration(wallMs * 0.25)}</span>
            <span>{fmtDuration(wallMs * 0.5)}</span>
            <span>{fmtDuration(wallMs * 0.75)}</span>
            <span>{fmtDuration(wallMs)}</span>
          </div>
        </div>
      )}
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
  const [hoveredCat, setHoveredCat] = useState<Category | null>(null)
  const items: Array<{ key: Category; color: string; val: number }> = [
    { key: 'system', color: 'var(--indigo)', val: categories.system },
    { key: 'tools', color: 'var(--amber)', val: categories.tools },
    { key: 'user', color: 'var(--green)', val: categories.user },
    { key: 'inject', color: 'var(--purple)', val: categories.inject },
    { key: 'skill', color: 'var(--orange)', val: categories.skill },
    { key: 'assistant', color: 'var(--blue)', val: categories.assistant },
    { key: 'tool', color: 'var(--teal)', val: categories.tool },
  ]
  const catSum = items.reduce((a, b) => a + b.val, 0)
  const used = Math.max(total, catSum)
  const win = Math.max(contextWindow, used, 1)
  const outputReserve = Math.min(maxOutputTokens, Math.round(win * 0.18))
  const headroom = Math.round(win * 0.1)
  const triggerAt = Math.max(0, win - outputReserve - headroom)
  const free = Math.max(0, win - used - outputReserve - headroom)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="ac-overview-head">
        <b>{fmtTokens(used)}</b>
        <span style={{ color: 'var(--fg-1)', fontSize: 12 }}>
          / {fmtTokens(win)} {t(locale, 'overview.estimate')}
        </span>
        <span className="ac-overview-pct">
          <b>{fmtPct(used / win)}</b>
          {t(locale, 'overview.used')} · {t(locale, 'overview.free')}: {fmtTokens(Math.max(0, win - used))}
        </span>
      </div>

      <div className="ac-stacked-wrap">
        <div className={`ac-stacked-bar ${hoveredCat ? 'ac-stacked-dim' : ''}`}>
          {items.map(it => {
            const pct = (it.val / win) * 100
            if (pct <= 0) return null
            return (
              <div
                key={it.key}
                className={`ac-stacked-seg ${hoveredCat === it.key ? 'on' : ''}`}
                style={{ width: `${pct}%`, background: it.color }}
                title={`${catLabel(locale, it.key)}: ${fmtTokens(it.val)} (${fmtPct(it.val / win)})`}
                onMouseEnter={() => setHoveredCat(it.key)}
                onMouseLeave={() => setHoveredCat(null)}
              />
            )
          })}
          {free > 0 && <div style={{ width: `${(free / win) * 100}%` }} />}
          {headroom > 0 && (
            <div
              className="ac-stacked-seg ac-reserve-headroom"
              style={{ width: `${(headroom / win) * 100}%` }}
              title={`${t(locale, 'overview.reserveHeadroom')}: ${fmtTokens(headroom)}`}
            />
          )}
          {outputReserve > 0 && (
            <div
              className="ac-stacked-seg ac-reserve-output"
              style={{ width: `${(outputReserve / win) * 100}%` }}
              title={`${t(locale, 'overview.reserveOutput')}: ${fmtTokens(outputReserve)}`}
            />
          )}
        </div>
        {triggerAt > 0 && triggerAt < win && (
          <div
            className="ac-trigger-line"
            style={{ left: `${(triggerAt / win) * 100}%` }}
            title={`Auto-compaction trigger: ${fmtTokens(triggerAt)}`}
          />
        )}
      </div>

      <div className="ac-legend">
        {items
          .filter(it => it.val > 0)
          .map(it => (
            <span
              key={it.key}
              className={`ac-legend-item ${hoveredCat === it.key ? 'on' : ''}`}
              onMouseEnter={() => setHoveredCat(it.key)}
              onMouseLeave={() => setHoveredCat(null)}
            >
              <span className="ac-dot" style={{ background: it.color }} />
              <span style={{ fontWeight: 600 }}>{catLabel(locale, it.key)}</span>
              <span style={{ marginLeft: 'auto', color: 'var(--fg-1)' }}>
                <strong style={{ color: 'var(--fg-0)' }}>{fmtTokens(it.val)}</strong> (
                {used > 0 ? ((it.val / used) * 100).toFixed(1) : '0'}%)
              </span>
            </span>
          ))}
      </div>
    </div>
  )
}
