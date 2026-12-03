import { useEffect, useMemo, useRef, useState } from 'react'
import { CAT_COLOR, CATEGORIES, fmtDuration, fmtTokens } from '../../shared/categories.js'
import { t } from '../../shared/i18n.js'
import type {
  Category,
  Locale,
  RequestPoint,
  TimelineGranularity,
  TimelineMetric,
  TimelineMode,
} from '../../shared/types.js'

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

function barMetricValue(b: TimelineBarPoint, metric: TimelineMetric): number | null {
  if (metric === 'none') return null
  if (metric === 'duration') return b.durationMs
  if (metric === 'throughput') {
    if (!b.actualOutput || b.durationMs <= 0) return null
    const tps = b.actualOutput / (b.durationMs / 1000)
    // Drop implausible stream-buffered spikes (>1000 tok/s) per dsh-context v0.89
    return Number.isFinite(tps) && tps <= 1000 ? tps : null
  }
  if (metric === 'cache') {
    if (!b.actualInput || b.actualInput <= 0 || b.actualCache === undefined) return null
    return Math.max(0, Math.min(100, (b.actualCache / b.actualInput) * 100))
  }
  return null
}

function formatMetricTick(val: number, metric: TimelineMetric): string {
  if (metric === 'duration') return fmtDuration(val)
  if (metric === 'throughput') return `${Math.round(val)}/s`
  if (metric === 'cache') return `${Math.round(val)}%`
  return ''
}

export function TimelineCard({
  locale,
  requests,
  pinnedStep,
  onSelectStep,
  onJumpTrajectory,
  defaultGranularity = 'step',
  defaultMode = 'total',
  defaultMetric,
  defaultDurationCurve = true,
}: {
  locale: Locale
  requests: RequestPoint[]
  pinnedStep: number | null
  onSelectStep: (step: number | null) => void
  onJumpTrajectory?: (step: number) => void
  defaultGranularity?: TimelineGranularity
  defaultMode?: TimelineMode
  defaultMetric?: TimelineMetric
  defaultDurationCurve?: boolean
}) {
  const [granularity, setGranularity] = useState<TimelineGranularity>(defaultGranularity)
  const [mode, setMode] = useState<TimelineMode>(defaultMode)
  const [overview, setOverview] = useState(false)
  const [overviewZoom, setOverviewZoom] = useState(1)
  const [metric, setMetric] = useState<TimelineMetric>(defaultMetric ?? (defaultDurationCurve ? 'duration' : 'none'))
  const [hoveredKey, setHoveredKey] = useState<number | null>(null)
  const [hoveredTurn, setHoveredTurn] = useState<number | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)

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

  const metricCeiling = useMemo(() => {
    if (metric === 'none') return 1
    if (metric === 'cache') return 100
    let m = 0
    for (const b of bars) {
      const v = barMetricValue(b, metric)
      if (v !== null && v > m) m = v
    }
    return Math.max(1, m)
  }, [bars, metric])

  // Mouse wheel horizontal pan (bar chart) and wheel zoom (overview) matching dsh-context v0.88
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) return
      if (overview) {
        if (e.shiftKey) {
          if (el.scrollWidth > el.clientWidth) {
            e.preventDefault()
            el.scrollLeft += e.deltaY
          }
          return
        }
        if (Math.abs(e.deltaY) > 0) {
          e.preventDefault()
          const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18
          setOverviewZoom(prev => {
            const next = Math.max(1, Math.min(16, Math.round(prev * factor * 100) / 100))
            return next < 1.05 ? 1 : next
          })
        }
      } else if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && el.scrollWidth > el.clientWidth) {
        e.preventDefault()
        el.scrollLeft += e.deltaY
      }
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [overview])

  const chartH = 148
  const padTop = 18
  const padBot = 14
  const plotH = chartH - padTop - padBot
  const baselineY = mode === 'delta' && maxNegative > 0
    ? padTop + (maxPositive / (maxPositive + maxNegative)) * plotH
    : padTop + plotH

  const colW = overview ? Math.max(3, Math.min(26, Math.floor(620 / Math.max(1, bars.length)))) : 15
  const gap = overview ? 1 : 3
  const svgW = Math.max(320, bars.length * (colW + gap) + 16)

  const scalePos = (v: number) => (v / (maxPositive + maxNegative || 1)) * plotH

  const metricSegments = useMemo(() => {
    if (metric === 'none') return []
    const segs: string[] = []
    let cur: string[] = []
    bars.forEach((b, i) => {
      const val = barMetricValue(b, metric)
      if (val === null) {
        if (cur.length > 1) segs.push(cur.join(' '))
        cur = []
        return
      }
      const x = 8 + i * (colW + gap) + colW / 2
      const y = padTop + plotH - (val / metricCeiling) * plotH
      cur.push(`${x.toFixed(1)},${y.toFixed(1)}`)
    })
    if (cur.length > 1) segs.push(cur.join(' '))
    return segs
  }, [bars, metric, colW, gap, padTop, plotH, metricCeiling])

  const turnBands = useMemo(() => {
    const groups: Array<{ turn: number; count: number; firstStep: number }> = []
    for (const b of bars) {
      const last = groups[groups.length - 1]
      if (last && last.turn === b.turn) last.count++
      else groups.push({ turn: b.turn, count: 1, firstStep: b.step })
    }
    return groups
  }, [bars])

  const activeTps = activeBar ? barMetricValue(activeBar, 'throughput') : null
  const metricStroke = metric === 'cache' ? 'var(--teal)' : metric === 'throughput' ? 'var(--blue)' : 'var(--amber)'

  return (
    <div
      className="ac-card"
      tabIndex={overview ? 0 : undefined}
      onKeyDown={e => {
        if (!overview) return
        if (e.key === '0') setOverviewZoom(1)
        else if (e.key === '+' || e.key === '=') setOverviewZoom(z => Math.min(16, Math.round(z * 1.25 * 100) / 100))
        else if (e.key === '-') setOverviewZoom(z => Math.max(1, Math.round((z / 1.25) * 100) / 100))
      }}
    >
      <div className="ac-card-hdr">
        <span className="ac-card-title">{t(locale, 'timeline.title')}</span>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          <div className="ac-pills">
            <button
              className={`ac-pill ${granularity === 'step' ? 'on' : ''}`}
              onClick={() => {
                setGranularity('step')
                setOverviewZoom(1)
              }}
            >
              {t(locale, 'timeline.step')}
            </button>
            <button
              className={`ac-pill ${granularity === 'turn' ? 'on' : ''}`}
              onClick={() => {
                setGranularity('turn')
                setOverviewZoom(1)
              }}
            >
              {t(locale, 'timeline.turn')}
            </button>
          </div>
          <div className="ac-pills">
            <button
              className={`ac-pill ${mode === 'total' ? 'on' : ''}`}
              onClick={() => {
                setMode('total')
                setOverviewZoom(1)
              }}
            >
              {t(locale, 'timeline.total')}
            </button>
            <button
              className={`ac-pill ${mode === 'delta' ? 'on' : ''}`}
              onClick={() => {
                setMode('delta')
                setOverviewZoom(1)
              }}
            >
              {t(locale, 'timeline.delta')}
            </button>
          </div>
          <button
            className={`ac-btn sm ${overview ? 'on' : ''}`}
            onClick={() => {
              setOverview(v => !v)
              setOverviewZoom(1)
            }}
          >
            {t(locale, 'timeline.overview')}
          </button>
          {overview && overviewZoom > 1 && (
            <button
              className="ac-btn sm on"
              title={t(locale, 'timeline.zoomReset')}
              onClick={() => setOverviewZoom(1)}
            >
              ×{overviewZoom.toFixed(1).replace(/\.0$/, '')}
            </button>
          )}
          <select
            className="ac-select"
            value={metric}
            aria-label={t(locale, 'timeline.metric')}
            title={t(locale, 'timeline.metric')}
            onChange={e => setMetric(e.target.value as TimelineMetric)}
            style={{ fontSize: 11, padding: '2px 6px' }}
          >
            <option value="duration">{t(locale, 'timeline.metricDuration')}</option>
            <option value="throughput">{t(locale, 'timeline.metricThroughput')}</option>
            <option value="cache">{t(locale, 'timeline.metricCache')}</option>
            <option value="none">{t(locale, 'timeline.metricNone')}</option>
          </select>
        </div>
      </div>

      {bars.length === 0 ? (
        <div className="ac-empty">{t(locale, 'timeline.empty')}</div>
      ) : (
        <>
          <div className="ac-tl-wrap">
            <div className="ac-tl-axis">
              <span>{fmtTokens(maxPositive)}</span>
              <span>{fmtTokens(maxPositive * 0.5)}</span>
              <span>{mode === 'delta' && maxNegative > 0 ? `-${fmtTokens(maxNegative)}` : '0'}</span>
            </div>

            <div className="ac-timeline-scroll" ref={scrollRef}>
              <svg
                width={overview ? `${Math.round(overviewZoom * 100)}%` : svgW}
                height={chartH}
                viewBox={`0 0 ${svgW} ${chartH}`}
                preserveAspectRatio="none"
              >
                {[0, 0.25, 0.5, 0.75].map(frac => {
                  const y = padTop + frac * plotH
                  return (
                    <line
                      key={frac}
                      x1={0}
                      y1={y}
                      x2={svgW}
                      y2={y}
                      stroke="var(--bd-0)"
                      strokeDasharray="3 3"
                      strokeWidth="1"
                    />
                  )
                })}
                <line x1={0} y1={baselineY} x2={svgW} y2={baselineY} stroke="var(--bd-1)" strokeWidth="1" />

                {bars.map((b, i) => {
                  const x = 8 + i * (colW + gap)
                  const isPinned = pinnedStep === b.step
                  const isHovered = hoveredKey === b.step
                  const dimmed = hoveredTurn !== null && hoveredTurn !== b.turn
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
                      return <rect key={cat.key} x={x} y={y} width={colW} height={h} fill={CAT_COLOR[cat.key]} opacity="0.72" rx="1" />
                    }
                  })

                  const flagColor = b.milestones.some(m => m.kind === 'error')
                    ? 'var(--red)'
                    : b.milestones.some(m => m.kind === 'compaction')
                      ? 'var(--purple)'
                      : b.milestones.some(m => m.kind === 'dsh')
                        ? 'var(--teal)'
                        : b.milestones.length > 0
                          ? 'var(--amber)'
                          : null

                  return (
                    <g
                      key={b.key}
                      style={{ cursor: 'pointer', opacity: dimmed ? 0.32 : 1 }}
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
                          opacity="0.14"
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

                {metric !== 'none' &&
                  metricSegments.map((pts, idx) => (
                    <g key={idx}>
                      <polyline
                        fill="none"
                        stroke="var(--bg-card)"
                        strokeWidth="3.5"
                        strokeLinejoin="round"
                        points={pts}
                        pointerEvents="none"
                      />
                      <polyline
                        fill="none"
                        stroke={metricStroke}
                        strokeWidth="1.5"
                        strokeLinejoin="round"
                        points={pts}
                        pointerEvents="none"
                      />
                    </g>
                  ))}
              </svg>

              {!overview && (
                <div className="ac-turns-strip" style={{ width: svgW, paddingLeft: 8 }}>
                  {turnBands.map(tb => (
                    <div
                      key={tb.turn}
                      className={`ac-turn-band ${hoveredTurn === tb.turn ? 'on' : ''}`}
                      style={{ width: tb.count * (colW + gap) - gap }}
                      onMouseEnter={() => setHoveredTurn(tb.turn)}
                      onMouseLeave={() => setHoveredTurn(null)}
                      onClick={() => onSelectStep(tb.firstStep)}
                    >
                      T{tb.turn}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {metric === 'none' ? (
              <div className="ac-tl-axis ac-tl-axis-r" aria-hidden="true" />
            ) : (
              <div className="ac-tl-axis ac-tl-axis-r">
                <span>{formatMetricTick(metricCeiling, metric)}</span>
                <span>{formatMetricTick(metricCeiling * 0.5, metric)}</span>
                <span>{formatMetricTick(0, metric)}</span>
              </div>
            )}
          </div>

          {activeBar && (
            <div className="ac-brief">
              <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 6, fontSize: 11 }}>
                <strong>
                  Turn {activeBar.turn} · Step {activeBar.step}
                </strong>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                  <span style={{ color: 'var(--fg-1)' }}>
                    Est: {fmtTokens(activeBar.total)} ({activeBar.deltaTotal >= 0 ? `+${fmtTokens(activeBar.deltaTotal)}` : fmtTokens(activeBar.deltaTotal)})
                    {activeBar.actualInput !== undefined && ` · In: ${fmtTokens(activeBar.actualInput)}`}
                    {activeBar.actualOutput !== undefined && ` · Out: ${fmtTokens(activeBar.actualOutput)}`}
                  </span>
                  <span className="ac-src-chip">{fmtDuration(activeBar.durationMs)}</span>
                  {activeTps !== null && <span className="ac-src-chip">{Math.round(activeTps)} tok/s</span>}
                  {onJumpTrajectory && (
                    <button className="ac-btn sm" onClick={() => onJumpTrajectory(activeBar.step)}>
                      {t(locale, 'tab.trajectory')} #{activeBar.step}
                    </button>
                  )}
                </div>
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
