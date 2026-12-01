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
        return false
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
  const maxDailyCost = useMemo(
    () => Math.max(0.0001, ...(overview?.daily7d ?? []).map(d => d.costUsd)),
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

  const renderTallyCard = (
    titleKey: string,
    items: OverviewResponse['skills'],
    dotColor: string,
    clickableWorkspace = false,
  ) => {
    const maxC = items[0]?.count ?? 1
    return (
      <div className="ac-card" style={{ height: 245 }}>
        <div className="ac-card-hdr">
          <span className="ac-card-title">{t(locale, titleKey)}</span>
          <span className="ac-card-sub">{items.length}</span>
        </div>
        {items.length === 0 ? (
          <div className="ac-empty">—</div>
        ) : (
          <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 2 }}>
            {items.map(it => {
              const active = clickableWorkspace && tallyFilter === it.name
              return (
                <button
                  key={it.name}
                  className={`ac-tally-row ${active ? 'on' : ''}`}
                  onClick={() => {
                    if (clickableWorkspace) setTallyFilter(active ? null : it.name)
                    else setSearch(it.name)
                  }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0, flex: 1 }}>
                    <span style={{ width: 7, height: 7, borderRadius: '50%', background: dotColor, flex: 'none' }} />
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontFamily: 'var(--font-mono)', fontSize: 11 }}>
                      {it.name}
                    </span>
                  </span>
                  <span className="ac-card-sub">{it.count}</span>
                  <span
                    className="ac-tally-bar"
                    style={{ width: `${Math.max(8, (it.count / maxC) * 86)}%`, background: dotColor }}
                  />
                </button>
              )
            })}
          </div>
        )}
      </div>
    )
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
      </div>

      {/* Top 3-column row matching dsh-context */}
      <div className="ac-grid-3">
        <div className="ac-card">
          <div className="ac-card-hdr">
            <span className="ac-card-title">KPI</span>
            <span className="ac-card-sub">
              AGY {overview.kpis.antigravityCount} · DSH {overview.kpis.dshCount}
            </span>
          </div>
          <div className="ac-grid-2" style={{ gap: 7 }}>
            <div className="ac-stat">
              <span className="ac-stat-lbl">{t(locale, 'insights.sessions')}</span>
              <span className="ac-stat-val">{overview.kpis.sessionCount}</span>
              <span className="ac-stat-sub">{t(locale, 'stats.turns')}: {overview.kpis.turns}</span>
            </div>
            <div className="ac-stat">
              <span className="ac-stat-lbl">{t(locale, 'tokens.total')}</span>
              <span className="ac-stat-val">{fmtTokens(overview.kpis.billedTokens)}</span>
              <span className="ac-stat-sub">{t(locale, 'stats.cacheHit')}: {fmtPct(overview.kpis.cacheHitRate)}</span>
            </div>
            <div className="ac-stat">
              <span className="ac-stat-lbl">{t(locale, 'stats.cost')}</span>
              <span className="ac-stat-val">{formatCost(overview.kpis.costUsd, currency)}</span>
              <span className="ac-stat-sub">DSH MCP: {overview.kpis.dshMcpRuns}</span>
            </div>
            <div className="ac-stat">
              <span className="ac-stat-lbl">{t(locale, 'stats.toolCalls')}</span>
              <span className="ac-stat-val">{overview.kpis.toolCalls}</span>
              <span className="ac-stat-sub">{fmtDuration(overview.kpis.wallMs)}</span>
            </div>
          </div>
        </div>

        {/* 7-Day Paired Bars (Tokens + Cost) */}
        <div className="ac-card">
          <div className="ac-card-hdr">
            <span className="ac-card-title">{t(locale, 'insights.daily7d')}</span>
            <div style={{ display: 'flex', gap: 8, fontSize: 10, color: 'var(--fg-1)' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                <span className="ac-dot" style={{ background: 'var(--blue)' }} />
                Tokens
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                <span className="ac-dot" style={{ background: 'var(--green)' }} />
                Cost
              </span>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 6, height: 118, paddingTop: 14, flex: 1 }}>
            {overview.daily7d.map(d => {
              const tokH = (d.tokens / maxDailyTok) * 100
              const costH = (d.costUsd / maxDailyCost) * 100
              return (
                <div
                  key={d.day}
                  style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, height: '100%', justifyContent: 'flex-end' }}
                  title={`${d.day}: ${fmtTokens(d.tokens)} tok · ${formatCost(d.costUsd, currency)}`}
                >
                  <div style={{ display: 'flex', alignItems: 'flex-end', gap: 3, height: '82%', width: '100%', justifyContent: 'center' }}>
                    <div
                      style={{
                        width: 9,
                        height: `${Math.max(d.tokens > 0 ? 6 : 2, tokH)}%`,
                        background: 'color-mix(in srgb, var(--blue) 78%, transparent)',
                        borderRadius: '3px 3px 0 0',
                      }}
                    />
                    <div
                      style={{
                        width: 9,
                        height: `${Math.max(d.costUsd > 0 ? 6 : 2, costH)}%`,
                        background: 'color-mix(in srgb, var(--green) 78%, transparent)',
                        borderRadius: '3px 3px 0 0',
                      }}
                    />
                  </div>
                  <span style={{ fontSize: 9.5, color: 'var(--fg-2)' }}>{d.day.slice(5)}</span>
                </div>
              )
            })}
          </div>
        </div>

        {/* 8-Week Activity Heatmap */}
        <div className="ac-card">
          <div className="ac-card-hdr">
            <span className="ac-card-title">{t(locale, 'insights.heatmap')}</span>
            {selectedDay && (
              <button className="ac-btn sm" onClick={() => onSelectDay(null)}>
                {selectedDay} ×
              </button>
            )}
          </div>
          <div className="ac-heatmap-wrap" style={{ margin: 'auto 0' }}>
            <div className="ac-heatmap">
              {weeks.map((wk, wi) => (
                <div key={wi} className="ac-heat-col">
                  {wk.map(cell => {
                    const ratio = cell.tokens > 0 ? cell.tokens / maxHeatTok : 0
                    const alpha = ratio === 0 ? 0 : ratio < 0.25 ? 0.28 : ratio < 0.5 ? 0.5 : ratio < 0.75 ? 0.72 : 0.92
                    const bg = alpha > 0 ? `color-mix(in srgb, var(--blue) ${Math.round(alpha * 100)}%, transparent)` : undefined
                    return (
                      <button
                        key={cell.day}
                        className={`ac-heat-cell ${selectedDay === cell.day ? 'selected' : ''}`}
                        style={bg ? { background: bg } : undefined}
                        title={`${cell.day}: ${fmtTokens(cell.tokens)} tok (${cell.sessions} sessions)`}
                        onClick={() => onSelectDay(selectedDay === cell.day ? null : cell.day)}
                      />
                    )
                  })}
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 3, alignSelf: 'flex-end', fontSize: 10, color: 'var(--fg-2)' }}>
              <span>{t(locale, 'insights.less')}</span>
              {[0, 0.28, 0.5, 0.72, 0.92].map((a, i) => (
                <span
                  key={i}
                  className="ac-heat-cell"
                  style={{
                    width: 10,
                    height: 10,
                    cursor: 'default',
                    ...(a > 0 ? { background: `color-mix(in srgb, var(--blue) ${Math.round(a * 100)}%, transparent)` } : {}),
                  }}
                />
              ))}
              <span>{t(locale, 'insights.more')}</span>
            </div>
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

      {/* 4-column Tally Tiles matching dsh-context */}
      <div className="ac-grid-4">
        {renderTallyCard('insights.skills', overview.skills, 'var(--orange)')}
        {renderTallyCard('insights.tools', overview.tools, 'var(--blue)')}
        {renderTallyCard('insights.commands', overview.commands, 'var(--teal)')}
        {renderTallyCard('insights.workspaces', overview.workspaces, 'var(--indigo)', true)}
      </div>

      <div className="ac-card">
        <div className="ac-card-hdr">
          <span className="ac-card-title">
            {t(locale, 'insights.sessions')} ({filteredSessions.length})
            {tallyFilter && (
              <button className="ac-btn sm" onClick={() => setTallyFilter(null)}>
                {tallyFilter.split('/').pop()} ×
              </button>
            )}
          </span>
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
              style={{ width: 185 }}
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
                onClick={() => onOpenSession(s.id, s.kind)}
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
                  <span>
                    {fmtTokens(s.billedTokens)} tok · {formatCost(s.costUsd, currency)}
                    {s.lifetimeBilledTokens !== undefined && s.lifetimeBilledTokens > s.billedTokens && (
                      <span style={{ color: 'var(--fg-2)', marginLeft: 4 }}>
                        ({t(locale, 'insights.totalPrefix')} {fmtTokens(s.lifetimeBilledTokens)})
                      </span>
                    )}
                  </span>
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
