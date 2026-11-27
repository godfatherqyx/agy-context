import { useMemo, useState } from 'react'
import { CAT_COLOR, CATEGORIES, fmtDateTime, fmtDuration, fmtPct, fmtTokens } from '../../shared/categories.js'
import { t } from '../../shared/i18n.js'
import { formatCost } from '../../shared/pricing.js'
import type { CostCurrency, Locale, OverviewResponse, SessionKind } from '../../shared/types.js'
import { TimingDonutCard, TokenDonutCard } from './shared.js'

export function InsightsView({
  locale,
  currency,
  overview,
  range,
  sourceFilter,
  selectedDay,
  onChangeRange,
  onChangeSource,
  onSelectDay,
  onOpenSession,
}: {
  locale: Locale
  currency: CostCurrency
  overview: OverviewResponse | null
  range: OverviewResponse['range']
  sourceFilter: OverviewResponse['sourceFilter']
  selectedDay: string | null
  onChangeRange: (r: OverviewResponse['range']) => void
  onChangeSource: (s: OverviewResponse['sourceFilter']) => void
  onSelectDay: (d: string | null) => void
  onOpenSession: (id: string, kind: SessionKind) => void
}) {
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<'recent' | 'tokens' | 'context'>('recent')
  const [tallyFilter, setTallyFilter] = useState<string | null>(null)

  const filteredSessions = useMemo(() => {
    if (!overview) return []
    const q = search.trim().toLowerCase()
    const list = overview.sessions.filter(s => {
      if (q) {
        const hay = `${s.title} ${s.workspace} ${s.model ?? ''} ${s.id}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      if (tallyFilter && !s.workspace.toLowerCase().includes(tallyFilter.toLowerCase())) {
        // Soft filter when workspace chip clicked
        return true
      }
      return true
    })
    list.sort((a, b) => {
      if (sort === 'tokens') return b.billedTokens - a.billedTokens
      if (sort === 'context') return b.contextUsed - a.contextUsed
      return b.updatedAt - a.updatedAt
    })
    return list
  }, [overview, search, sort, tallyFilter])

  const maxDailyTok = useMemo(
    () => Math.max(1, ...(overview?.daily7d ?? []).map(d => d.tokens)),
    [overview],
  )
  const maxHeatTok = useMemo(
    () => Math.max(1, ...(overview?.heatmap56d ?? []).map(d => d.tokens)),
    [overview],
  )

  if (!overview) {
    return (
      <div className="ac-card">
        <div className="ac-empty">Loading Context Insights...</div>
      </div>
    )
  }

  const weeks: typeof overview.heatmap56d[] = []
  for (let i = 0; i < overview.heatmap56d.length; i += 7) {
    weeks.push(overview.heatmap56d.slice(i, i + 7))
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="ac-card">
        <div className="ac-card-hdr">
          <span className="ac-card-title">{t(locale, 'insights.title')}</span>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            <div className="ac-pills">
              {(['today', '7d', '30d', 'all'] as const).map(r => (
                <button key={r} className={`ac-pill ${range === r ? 'on' : ''}`} onClick={() => onChangeRange(r)}>
                  {t(locale, `insights.${r}`)}
                </button>
              ))}
            </div>
            <div className="ac-pills">
              {(['all', 'antigravity', 'dsh'] as const).map(sf => (
                <button
                  key={sf}
                  className={`ac-pill ${sourceFilter === sf ? 'on' : ''}`}
                  onClick={() => onChangeSource(sf)}
                >
                  {t(locale, sf === 'all' ? 'insights.srcAll' : sf === 'antigravity' ? 'insights.srcAgy' : 'insights.srcDsh')}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="ac-kpi-grid">
          <div className="ac-stat">
            <span className="ac-stat-lbl">{t(locale, 'insights.sessions')}</span>
            <span className="ac-stat-val">{overview.kpis.sessionCount}</span>
            <span className="ac-stat-sub">AGY {overview.kpis.antigravityCount} · DSH {overview.kpis.dshCount}</span>
          </div>
          <div className="ac-stat">
            <span className="ac-stat-lbl">{t(locale, 'tokens.total')}</span>
            <span className="ac-stat-val">{fmtTokens(overview.kpis.billedTokens)}</span>
            <span className="ac-stat-sub">{t(locale, 'stats.cacheHit')}: {fmtPct(overview.kpis.cacheHitRate)}</span>
          </div>
          <div className="ac-stat">
            <span className="ac-stat-lbl">{t(locale, 'stats.cost')}</span>
            <span className="ac-stat-val">{formatCost(overview.kpis.costUsd, currency)}</span>
            <span className="ac-stat-sub">{t(locale, 'stats.turns')}: {overview.kpis.turns}</span>
          </div>
          <div className="ac-stat">
            <span className="ac-stat-lbl">{t(locale, 'stats.toolCalls')}</span>
            <span className="ac-stat-val">{overview.kpis.toolCalls}</span>
            <span className="ac-stat-sub">DSH MCP: {overview.kpis.dshMcpRuns}</span>
          </div>
          <div className="ac-stat">
            <span className="ac-stat-lbl">{t(locale, 'timing.total')}</span>
            <span className="ac-stat-val">{fmtDuration(overview.kpis.wallMs)}</span>
          </div>
        </div>
      </div>

      <div className="ac-grid-2">
        <div className="ac-card">
          <div className="ac-card-hdr">
            <span className="ac-card-title">{t(locale, 'insights.daily7d')}</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 6, height: 112, paddingTop: 12 }}>
            {overview.daily7d.map(d => {
              const hPct = (d.tokens / maxDailyTok) * 100
              return (
                <div
                  key={d.day}
                  style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3, height: '100%', justifyContent: 'flex-end' }}
                  title={`${d.day}: ${fmtTokens(d.tokens)} tok · ${formatCost(d.costUsd, currency)}`}
                >
                  <span style={{ fontSize: 9.5, color: 'var(--fg-1)' }}>{d.tokens > 0 ? fmtTokens(d.tokens) : ''}</span>
                  <div
                    style={{
                      width: '100%',
                      maxWidth: 28,
                      height: `${Math.max(d.tokens > 0 ? 6 : 2, hPct)}%`,
                      background: selectedDay === d.day ? '#f59e0b' : 'var(--accent)',
                      borderRadius: '4px 4px 1px 1px',
                    }}
                  />
                  <span style={{ fontSize: 9.5, color: 'var(--fg-2)' }}>{d.day.slice(5)}</span>
                </div>
              )
            })}
          </div>
        </div>

        <div className="ac-card">
          <div className="ac-card-hdr">
            <span className="ac-card-title">{t(locale, 'insights.heatmap')}</span>
            {selectedDay && (
              <button className="ac-btn sm" onClick={() => onSelectDay(null)}>
                {selectedDay} ×
              </button>
            )}
          </div>
          <div className="ac-heatmap">
            {weeks.map((wk, wi) => (
              <div key={wi} className="ac-heat-col">
                {wk.map(cell => {
                  const intensity = cell.tokens > 0 ? Math.max(0.2, Math.min(1, cell.tokens / maxHeatTok)) : 0
                  const bg = intensity > 0 ? `rgba(79, 70, 229, ${intensity.toFixed(2)})` : 'var(--bg-2)'
                  return (
                    <button
                      key={cell.day}
                      className={`ac-heat-cell ${selectedDay === cell.day ? 'selected' : ''}`}
                      style={{ background: bg }}
                      title={`${cell.day}: ${fmtTokens(cell.tokens)} tok (${cell.sessions} sessions)`}
                      onClick={() => onSelectDay(selectedDay === cell.day ? null : cell.day)}
                    />
                  )
                })}
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="ac-grid-2">
        <TokenDonutCard
          locale={locale}
          byRing={overview.tokenByRing}
          totalBilled={overview.kpis.billedTokens}
          cacheHitRate={overview.kpis.cacheHitRate}
        />
        <TimingDonutCard
          locale={locale}
          wallMs={overview.timing.wallMs}
          modelMs={overview.timing.modelMs}
          toolsMs={overview.timing.toolsMs}
          otherMs={overview.timing.otherMs}
        />
      </div>

      <div className="ac-grid-3">
        <div className="ac-card">
          <div className="ac-card-hdr">
            <span className="ac-card-title">{t(locale, 'insights.skills')}</span>
          </div>
          {overview.skills.length === 0 ? (
            <div className="ac-empty">—</div>
          ) : (
            <div className="ac-scroll-list" style={{ maxHeight: 160 }}>
              {overview.skills.map(sk => (
                <div key={sk.name} className="ac-donut-line">
                  <span>{sk.name}</span>
                  <span className="ac-card-sub">{sk.count}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="ac-card">
          <div className="ac-card-hdr">
            <span className="ac-card-title">{t(locale, 'insights.tools')}</span>
          </div>
          <div className="ac-scroll-list" style={{ maxHeight: 160 }}>
            {overview.tools.map(tl => (
              <div key={tl.name} className="ac-donut-line">
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{tl.name}</span>
                <span className="ac-card-sub">{tl.count}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="ac-card">
          <div className="ac-card-hdr">
            <span className="ac-card-title">{t(locale, 'insights.commands')}</span>
          </div>
          <div className="ac-scroll-list" style={{ maxHeight: 160 }}>
            {overview.commands.map(cm => (
              <div key={cm.name} className="ac-donut-line">
                <span>{cm.name}</span>
                <span className="ac-card-sub">{cm.count}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="ac-card">
        <div className="ac-card-hdr">
          <span className="ac-card-title">{t(locale, 'insights.sessions')} ({filteredSessions.length})</span>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            <div className="ac-pills">
              {(['recent', 'tokens', 'context'] as const).map(s => (
                <button key={s} className={`ac-pill ${sort === s ? 'on' : ''}`} onClick={() => setSort(s)}>
                  {t(locale, s === 'recent' ? 'insights.sortRecent' : s === 'tokens' ? 'insights.sortTokens' : 'insights.sortContext')}
                </button>
              ))}
            </div>
            <input
              className="ac-input"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder={t(locale, 'insights.searchSessions')}
              style={{ width: 180 }}
            />
          </div>
        </div>

        <div className="ac-session-cards">
          {filteredSessions.map(s => {
            const catSum = Object.values(s.categories).reduce((a, b) => a + b, 0) || 1
            return (
              <button
                key={`${s.kind}-${s.id}`}
                className="ac-session-card"
                onClick={() => {
                  setTallyFilter(null)
                  onOpenSession(s.id, s.kind)
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                  <span className={`ac-status-pill ${s.kind === 'dsh' ? 'ac-status-finished' : 'ac-status-running'}`}>
                    {s.kind === 'dsh' ? 'DSH' : 'AGY'}
                  </span>
                  <span className="ac-card-sub">{fmtDateTime(s.updatedAt)}</span>
                </div>
                <strong style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.title}</strong>
                <div className="ac-card-sub" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {s.model ?? 'unknown'} · {s.workspace}
                </div>
                <div className="ac-stacked-bar" style={{ height: 6 }}>
                  {CATEGORIES.map(c => {
                    const v = s.categories[c.key] || 0
                    if (v <= 0) return null
                    return (
                      <div
                        key={c.key}
                        className="ac-stacked-seg"
                        style={{ width: `${(v / catSum) * 100}%`, background: CAT_COLOR[c.key] }}
                      />
                    )
                  })}
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--fg-1)' }}>
                  <span>{fmtTokens(s.billedTokens)} tok · {formatCost(s.costUsd, currency)}</span>
                  <span>
                    {s.turns}T/{s.steps}S{s.dshCallCount > 0 ? ` · ${s.dshCallCount} DSH` : ''}
                  </span>
                </div>
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}
