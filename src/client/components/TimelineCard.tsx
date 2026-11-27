import { useMemo, useState } from 'react'
import { CAT_COLOR, CATEGORIES, fmtDuration, fmtTokens } from '../../shared/categories.js'
import { catLabel, t } from '../../shared/i18n.js'
import type { Category, Locale, RequestPoint, TimelineGranularity, TimelineMode } from '../../shared/types.js'

interface TimelineBarPoint {
  key: number
  step: number
  turn: number
  time: number
  durationMs: number
  categories: Record<Category, number>
  deltaCategories: Record<Category, number>
  total: number
  deltaTotal: number
  actualInput?: number
  actualCache?: number
  actualOutput?: number
  brief?: RequestPoint['brief']
  milestones: RequestPoint['milestones']
}

function aggregateByTurn(requests: RequestPoint[]): TimelineBarPoint[] {
  const byTurn = new Map<number, RequestPoint[]>()
  for (const r of requests) {
    const arr = byTurn.get(r.turn) ?? []
    arr.push(r)
    byTurn.set(r.turn, arr)
  }
  const out: TimelineBarPoint[] = []
  let prevTotal = 0
  let prevCats: Record<Category, number> = { system: 0, tools: 0, user: 0, inject: 0, skill: 0, assistant: 0, tool: 0 }

  for (const [turnNum, list] of [...byTurn.entries()].sort((a, b) => a[0] - b[0])) {
    const last = list[list.length - 1]
    const durSum = list.reduce((a, b) => a + b.durationMs, 0)
    const ms = list.flatMap(x => x.milestones)
    const deltaCats: Record<Category, number> = { system: 0, tools: 0, user: 0, inject: 0, skill: 0, assistant: 0, tool: 0 }
    for (const c of CATEGORIES) {
      deltaCats[c.key] = last.categories[c.key] - prevCats[c.key]
    }
    out.push({
      key: last.step,
      step: last.step,
      turn: turnNum,
      time: last.time,
      durationMs: durSum,
      categories: last.categories,
      deltaCategories: deltaCats,
      total: last.total,
      deltaTotal: last.total - prevTotal,
      actualInput: last.actualInputTokens,
      actualCache: last.actualCacheReadTokens,
      actualOutput: last.actualOutputTokens,
      brief: last.brief,
      milestones: ms,
    })
    prevTotal = last.total
    prevCats = last.categories
  }
  return out
}

export function TimelineCard({
  locale,
  requests,
  pinnedStep,
  onSelectStep,
  defaultGranularity = 'step',
  defaultMode = 'total',
  defaultDurationCurve = true,
}: {
  locale: Locale
  requests: RequestPoint[]
  pinnedStep: number | null
  onSelectStep: (step: number | null) => void
  defaultGranularity?: TimelineGranularity
  defaultMode?: TimelineMode
  defaultDurationCurve?: boolean
}) {
  const [granularity, setGranularity] = useState<TimelineGranularity>(defaultGranularity)
  const [mode, setMode] = useState<TimelineMode>(defaultMode)
  const [overview, setOverview] = useState(false)
  const [showDuration, setShowDuration] = useState(defaultDurationCurve)
  const [hoveredKey, setHoveredKey] = useState<number | null>(null)

  const bars: TimelineBarPoint[] = useMemo(() => {
    if (granularity === 'turn') return aggregateByTurn(requests)
    return requests.map(r => ({
      key: r.step,
      step: r.step,
      turn: r.turn,
      time: r.time,
      durationMs: r.durationMs,
      categories: r.categories,
      deltaCategories: r.deltaCategories,
      total: r.total,
      deltaTotal: r.deltaTotal,
      actualInput: r.actualInputTokens,
      actualCache: r.actualCacheReadTokens,
      actualOutput: r.actualOutputTokens,
      brief: r.brief,
      milestones: r.milestones,
    }))
  }, [requests, granularity])

  const activeBar = useMemo(() => {
    const target = hoveredKey ?? pinnedStep
    if (target !== null) return bars.find(b => b.step === target) ?? bars[bars.length - 1]
    return bars[bars.length - 1]
  }, [bars, hoveredKey, pinnedStep])

  const maxPositive = useMemo(() => {
    let m = 1
    for (const b of bars) {
      if (mode === 'total') {
        m = Math.max(m, b.total)
      } else {
        let pos = 0
        for (const c of CATEGORIES) {
          const v = b.deltaCategories[c.key]
          if (v > 0) pos += v
        }
        m = Math.max(m, pos)
      }
    }
    return m
  }, [bars, mode])

  const maxNegative = useMemo(() => {
    if (mode !== 'delta') return 0
    let m = 0
    for (const b of bars) {
      let neg = 0
      for (const c of CATEGORIES) {
        const v = b.deltaCategories[c.key]
        if (v < 0) neg += Math.abs(v)
      }
      m = Math.max(m, neg)
    }
    return m
  }, [bars, mode])

  const maxDur = useMemo(() => Math.max(1, ...bars.map(b => b.durationMs)), [bars])

  const chartH = 148
  const padTop = 18
  const padBot = 18
  const plotH = chartH - padTop - padBot
  const baselineY = mode === 'delta' && maxNegative > 0
    ? padTop + (maxPositive / (maxPositive + maxNegative)) * plotH
    : padTop + plotH

  const colW = overview ? Math.max(4, Math.min(28, Math.floor(620 / Math.max(1, bars.length)))) : 18
  const gap = overview ? 1 : 4
  const svgW = Math.max(320, bars.length * (colW + gap) + 16)

  const scalePos = (v: number) => (v / (maxPositive + maxNegative || 1)) * plotH
  const durationPoints = bars
    .map((b, i) => {
      const x = 8 + i * (colW + gap) + colW / 2
      const y = padTop + plotH - (b.durationMs / maxDur) * plotH
      return `${x.toFixed(1)},${y.toFixed(1)}`
    })
    .join(' ')

  return (
    <div className="ac-card">
      <div className="ac-card-hdr">
        <span className="ac-card-title">{t(locale, 'timeline.title')}</span>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          <div className="ac-pills">
            <button
              className={`ac-pill ${granularity === 'step' ? 'on' : ''}`}
              onClick={() => setGranularity('step')}
            >
              {t(locale, 'timeline.step')}
            </button>
            <button
              className={`ac-pill ${granularity === 'turn' ? 'on' : ''}`}
              onClick={() => setGranularity('turn')}
            >
              {t(locale, 'timeline.turn')}
            </button>
          </div>
          <div className="ac-pills">
            <button className={`ac-pill ${mode === 'total' ? 'on' : ''}`} onClick={() => setMode('total')}>
              {t(locale, 'timeline.total')}
            </button>
            <button className={`ac-pill ${mode === 'delta' ? 'on' : ''}`} onClick={() => setMode('delta')}>
              {t(locale, 'timeline.delta')}
            </button>
          </div>
          <button className={`ac-btn sm ${overview ? 'on' : ''}`} onClick={() => setOverview(v => !v)}>
            {t(locale, 'timeline.overview')}
          </button>
          <button className={`ac-btn sm ${showDuration ? 'on' : ''}`} onClick={() => setShowDuration(v => !v)}>
            {t(locale, 'timeline.duration')}
          </button>
        </div>
      </div>

      {bars.length === 0 ? (
        <div className="ac-empty">{t(locale, 'timeline.empty')}</div>
      ) : (
        <>
          <div className="ac-timeline-scroll">
            <svg width={overview ? '100%' : svgW} height={chartH} viewBox={`0 0 ${svgW} ${chartH}`} preserveAspectRatio="none">
              <line x1={0} y1={baselineY} x2={svgW} y2={baselineY} stroke="var(--bd-1)" strokeWidth="1" />
              {bars.map((b, i) => {
                const x = 8 + i * (colW + gap)
                const isPinned = pinnedStep === b.step
                const isHovered = hoveredKey === b.step
                let curTopY = baselineY
                let curBotY = baselineY

                const segEls = CATEGORIES.map(cat => {
                  const val = mode === 'total' ? b.categories[cat.key] : b.deltaCategories[cat.key]
                  if (val === 0) return null
                  const h = Math.max(1, scalePos(Math.abs(val)))
                  if (val > 0) {
                    curTopY -= h
                    return <rect key={cat.key} x={x} y={curTopY} width={colW} height={h} fill={CAT_COLOR[cat.key]} rx="1" />
                  } else {
                    const y = curBotY
                    curBotY += h
                    return <rect key={cat.key} x={x} y={y} width={colW} height={h} fill={CAT_COLOR[cat.key]} opacity="0.7" rx="1" />
                  }
                })

                const flagColor = b.milestones.some(m => m.kind === 'error')
                  ? 'var(--err)'
                  : b.milestones.some(m => m.kind === 'compaction')
                    ? '#a855f7'
                    : b.milestones.some(m => m.kind === 'dsh')
                      ? '#14b8a6'
                      : b.milestones.length > 0
                        ? '#f59e0b'
                        : null

                return (
                  <g
                    key={b.key}
                    style={{ cursor: 'pointer' }}
                    onMouseEnter={() => setHoveredKey(b.step)}
                    onMouseLeave={() => setHoveredKey(null)}
                    onClick={() => onSelectStep(isPinned ? null : b.step)}
                  >
                    {(isPinned || isHovered) && (
                      <rect
                        x={x - 1}
                        y={padTop}
                        width={colW + 2}
                        height={plotH}
                        fill="var(--accent)"
                        opacity="0.12"
                        rx="2"
                      />
                    )}
                    {segEls}
                    {flagColor && (
                      <g>
                        <line
                          x1={x + colW / 2}
                          y1={6}
                          x2={x + colW / 2}
                          y2={padTop + 2}
                          stroke={flagColor}
                          strokeWidth="1"
                          strokeDasharray="2 2"
                        />
                        <circle cx={x + colW / 2} cy={6} r={3} fill={flagColor} />
                      </g>
                    )}
                  </g>
                )
              })}
              {showDuration && bars.length > 1 && (
                <polyline
                  fill="none"
                  stroke="#f59e0b"
                  strokeWidth="1.5"
                  strokeLinejoin="round"
                  points={durationPoints}
                  pointerEvents="none"
                />
              )}
            </svg>
          </div>

          {activeBar && (
            <div className="ac-brief">
              <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 6, fontSize: 11 }}>
                <strong>
                  Turn {activeBar.turn} · Step {activeBar.step}
                </strong>
                <span style={{ color: 'var(--fg-1)' }}>
                  Est: {fmtTokens(activeBar.total)} ({activeBar.deltaTotal >= 0 ? `+${fmtTokens(activeBar.deltaTotal)}` : fmtTokens(activeBar.deltaTotal)})
                  {activeBar.actualInput !== undefined && ` · Actual In: ${fmtTokens(activeBar.actualInput)}`}
                  {activeBar.actualOutput !== undefined && ` · Out: ${fmtTokens(activeBar.actualOutput)}`}
                  {` · ${fmtDuration(activeBar.durationMs)}`}
                </span>
              </div>
              {activeBar.brief?.user && (
                <div className="ac-brief-row">
                  <span className="ac-brief-tag">{t(locale, 'timeline.briefUser')}</span>
                  <span>{activeBar.brief.user}</span>
                </div>
              )}
              {activeBar.brief?.incoming && (
                <div className="ac-brief-row">
                  <span className="ac-brief-tag">{t(locale, 'timeline.briefIn')}</span>
                  <span style={{ color: 'var(--fg-1)' }}>{activeBar.brief.incoming}</span>
                </div>
              )}
              {activeBar.brief?.response && (
                <div className="ac-brief-row">
                  <span className="ac-brief-tag">{t(locale, 'timeline.briefResp')}</span>
                  <span>{activeBar.brief.response}</span>
                </div>
              )}
              {activeBar.milestones.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 2 }}>
                  {activeBar.milestones.map((m, idx) => (
                    <span key={idx} className="ac-status-pill ac-status-idle">
                      {m.label}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
}
