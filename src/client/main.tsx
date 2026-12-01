import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps'
import { useCallback, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { t } from '../shared/i18n.js'
import type {
  OverviewResponse,
  SessionKind,
  SessionSnapshot,
  UserPreferences,
} from '../shared/types.js'
import { ContextView } from './components/ContextView.js'
import { DshMcpView } from './components/DshMcpView.js'
import { FleetView } from './components/FleetView.js'
import { InsightsView } from './components/InsightsView.js'
import { SettingsModal } from './components/SettingsModal.js'
import { TrajectoryView } from './components/TrajectoryView.js'

type TabKey = 'insights' | 'context' | 'trajectory' | 'dsh' | 'fleet'

const DEFAULT_PREFS: UserPreferences = {
  locale: 'zh',
  currency: 'cny',
  defaultRange: '30d',
  defaultGranularity: 'step',
  defaultTimelineMode: 'total',
  showDurationCurve: true,
  autoRefreshMs: 5000,
}

interface InitialBootstrap {
  initialTab?: TabKey
  activeConversationId?: string | null
  activeDshSessionId?: string | null
  preferences?: UserPreferences
}

function DashboardApp() {
  const [app] = useState(() => new App({ name: 'AGY Context', version: '0.1.0' }, {}))
  const [connected, setConnected] = useState(false)
  const [tab, setTab] = useState<TabKey>('context')
  const [prefs, setPrefs] = useState<UserPreferences>(DEFAULT_PREFS)
  const [showSettings, setShowSettings] = useState(false)
  const [liveOn, setLiveOn] = useState(true)

  const [sessionId, setSessionId] = useState<string | null>(null)
  const [sessionKind, setSessionKind] = useState<SessionKind>('antigravity')
  const [snapshot, setSnapshot] = useState<SessionSnapshot | null>(null)
  const [dshDeepTarget, setDshDeepTarget] = useState<string | null>(null)
  const [highlightStep, setHighlightStep] = useState<number | null>(null)

  const [range, setRange] = useState<OverviewResponse['range']>('30d')
  const [sourceFilter, setSourceFilter] = useState<OverviewResponse['sourceFilter']>('all')
  const [selectedDay, setSelectedDay] = useState<string | null>(null)
  const [overview, setOverview] = useState<OverviewResponse | null>(null)
  const [loading, setLoading] = useState(false)

  const applyTheme = useCallback((ctx: ReturnType<App['getHostContext']>) => {
    if (!ctx) return
    if (ctx.theme) {
      applyDocumentTheme(ctx.theme)
      document.documentElement.setAttribute('data-theme', ctx.theme)
    }
    if (ctx.styles?.variables) {
      applyHostStyleVariables(ctx.styles.variables)
    }
  }, [])

  const fetchSession = useCallback(
    async (id: string | null, kind: SessionKind) => {
      if (!connected) return
      setLoading(true)
      try {
        const res = await app.callServerTool({
          name: 'agy_ctx_session_detail',
          arguments: { ...(id ? { sessionId: id } : {}), kind },
        })
        const sc = res.structuredContent as { snapshot?: SessionSnapshot } | undefined
        if (sc?.snapshot) {
          setSnapshot(sc.snapshot)
          setSessionId(sc.snapshot.id)
          setSessionKind(sc.snapshot.kind)
        }
      } catch {
        // ignore transient errors
      } finally {
        setLoading(false)
      }
    },
    [app, connected],
  )

  const fetchOverview = useCallback(
    async (r: OverviewResponse['range'], sf: OverviewResponse['sourceFilter'], day: string | null) => {
      if (!connected) return
      try {
        const res = await app.callServerTool({
          name: 'agy_ctx_overview',
          arguments: { range: r, sourceFilter: sf, ...(day ? { day } : {}) },
        })
        const sc = res.structuredContent as OverviewResponse | undefined
        if (sc && sc.kpis) setOverview(sc)
      } catch {
        // ignore
      }
    },
    [app, connected],
  )

  useEffect(() => {
    app.ontoolinput = ({ arguments: args }) => {
      const a = (args ?? {}) as Record<string, unknown>
      if (a.tab === 'insights' || a.tab === 'context' || a.tab === 'trajectory' || a.tab === 'dsh' || a.tab === 'fleet') {
        setTab(a.tab)
      }
      if (typeof a.dshSessionId === 'string' && a.dshSessionId) {
        setDshDeepTarget(a.dshSessionId)
      }
    }

    app.ontoolresult = (result) => {
      const sc = result.structuredContent as InitialBootstrap | undefined
      if (!sc) return
      if (sc.preferences) {
        setPrefs(sc.preferences)
        setRange(sc.preferences.defaultRange)
      }
      if (sc.initialTab) setTab(sc.initialTab)
      if (sc.activeDshSessionId) setDshDeepTarget(sc.activeDshSessionId)
      if (sc.activeConversationId) {
        setSessionId(sc.activeConversationId)
        setSessionKind('antigravity')
      }
    }

    app.onhostcontextchanged = (ctx) => {
      applyTheme(ctx)
    }

    void app.connect().then(() => {
      applyTheme(app.getHostContext())
      setConnected(true)
    })
  }, [app, applyTheme])

  useEffect(() => {
    if (!connected) return
    void fetchSession(sessionId, sessionKind)
    void fetchOverview(range, sourceFilter, selectedDay)
  }, [connected, sessionId, sessionKind, range, sourceFilter, selectedDay, fetchSession, fetchOverview])

  useEffect(() => {
    if (!connected || !liveOn || prefs.autoRefreshMs <= 0) return
    const timer = setInterval(() => {
      void fetchSession(sessionId, sessionKind)
      if (tab === 'insights') {
        void fetchOverview(range, sourceFilter, selectedDay)
      }
    }, prefs.autoRefreshMs)
    return () => clearInterval(timer)
  }, [connected, liveOn, prefs.autoRefreshMs, tab, sessionId, sessionKind, range, sourceFilter, selectedDay, fetchSession, fetchOverview])

  const locale = prefs.locale

  const savePrefs = async (next: UserPreferences) => {
    setPrefs(next)
    setRange(next.defaultRange)
    setShowSettings(false)
    try {
      await app.callServerTool({
        name: 'agy_ctx_preferences',
        arguments: { action: 'set', patch: next },
      })
    } catch {
      // ignore
    }
  }

  const handleInspectDsh = (dshSid?: string) => {
    if (dshSid) setDshDeepTarget(dshSid)
    setTab('dsh')
  }

  const handleOpenSession = (id: string, kind: SessionKind) => {
    setSessionId(id)
    setSessionKind(kind)
    setHighlightStep(null)
    setTab('context')
  }

  const handleJumpTrajectory = (step: number) => {
    setHighlightStep(step)
    setTab('trajectory')
  }

  const agyList = overview?.sessions.filter(s => s.kind === 'antigravity') ?? []
  const dshList = overview?.sessions.filter(s => s.kind === 'dsh') ?? []

  return (
    <div className="ac-shell">
      <header className="ac-header">
        <div className="ac-brand">
          <span className="ac-brand-dot" />
          <span>{t(locale, 'app.title')}</span>
        </div>

        <nav className="ac-tabs">
          <button className={`ac-tab ${tab === 'insights' ? 'active' : ''}`} onClick={() => setTab('insights')}>
            {t(locale, 'tab.insights')}
          </button>
          <button className={`ac-tab ${tab === 'context' ? 'active' : ''}`} onClick={() => setTab('context')}>
            {t(locale, 'tab.context')}
          </button>
          <button className={`ac-tab ${tab === 'trajectory' ? 'active' : ''}`} onClick={() => setTab('trajectory')}>
            {t(locale, 'tab.trajectory')}
            {snapshot && snapshot.trajectory.length > 0 && (
              <span className="ac-badge">{snapshot.trajectory.length}</span>
            )}
          </button>
          <button className={`ac-tab ${tab === 'dsh' ? 'active' : ''}`} onClick={() => setTab('dsh')}>
            {t(locale, 'tab.dsh')}
            {snapshot && snapshot.dshCallCount > 0 && <span className="ac-badge">{snapshot.dshCallCount}</span>}
          </button>
          <button className={`ac-tab ${tab === 'fleet' ? 'active' : ''}`} onClick={() => setTab('fleet')}>
            {t(locale, 'tab.fleet')}
            {snapshot && snapshot.fleet.nodes.length > 1 && (
              <span className="ac-badge">{snapshot.fleet.nodes.length}</span>
            )}
          </button>
        </nav>

        <div className="ac-hdr-right">
          {overview && overview.sessions.length > 0 && (
            <select
              className="ac-select"
              value={`${sessionKind}:${sessionId ?? ''}`}
              onChange={e => {
                const [k, ...rest] = e.target.value.split(':')
                const id = rest.join(':')
                if (id) handleOpenSession(id, k as SessionKind)
              }}
              aria-label={t(locale, 'hdr.selectSession')}
            >
              {agyList.length > 0 && (
                <optgroup label={t(locale, 'hdr.agySessions')}>
                  {agyList.map(s => (
                    <option key={`antigravity:${s.id}`} value={`antigravity:${s.id}`}>
                      [AGY] {s.title}
                    </option>
                  ))}
                </optgroup>
              )}
              {dshList.length > 0 && (
                <optgroup label={t(locale, 'hdr.dshSessions')}>
                  {dshList.map(s => (
                    <option key={`dsh:${s.id}`} value={`dsh:${s.id}`}>
                      [DSH] {s.title}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          )}

          <button
            className="ac-btn"
            onClick={() => {
              void fetchSession(sessionId, sessionKind)
              void fetchOverview(range, sourceFilter, selectedDay)
            }}
          >
            {t(locale, 'hdr.refresh')}
          </button>

          <button className={`ac-btn ${liveOn ? 'on' : ''}`} onClick={() => setLiveOn(v => !v)}>
            {t(locale, 'hdr.live')}
          </button>

          <button
            className="ac-btn"
            onClick={() =>
              void savePrefs({
                ...prefs,
                locale: prefs.locale === 'zh' ? 'en' : 'zh',
              })
            }
          >
            {prefs.locale === 'zh' ? 'EN' : '中文'}
          </button>

          <button className="ac-btn" onClick={() => setShowSettings(true)}>
            {t(locale, 'hdr.settings')}
          </button>
        </div>
      </header>

      <main className="ac-main">
        {tab === 'insights' && (
          <InsightsView
            locale={locale}
            currency={prefs.currency}
            overview={overview}
            range={range}
            sourceFilter={sourceFilter}
            selectedDay={selectedDay}
            onChangeRange={r => {
              setRange(r)
              setSelectedDay(null)
            }}
            onChangeSource={setSourceFilter}
            onSelectDay={setSelectedDay}
            onOpenSession={handleOpenSession}
          />
        )}

        {tab === 'context' &&
          (snapshot ? (
            <ContextView
              app={app}
              locale={locale}
              currency={prefs.currency}
              snapshot={snapshot}
              defaultGranularity={prefs.defaultGranularity}
              defaultMode={prefs.defaultTimelineMode}
              defaultDurationCurve={prefs.showDurationCurve}
              onInspectDsh={handleInspectDsh}
              onOpenFleet={() => setTab('fleet')}
              onJumpTrajectory={handleJumpTrajectory}
            />
          ) : (
            <div className="ac-card">
              <div className="ac-empty">{loading ? 'Loading...' : 'No session selected'}</div>
            </div>
          ))}

        {tab === 'trajectory' &&
          (snapshot ? (
            <TrajectoryView
              app={app}
              locale={locale}
              sessionId={snapshot.id}
              sessionKind={snapshot.kind}
              steps={snapshot.trajectory}
              highlightStep={highlightStep}
              onLocateContext={() => setTab('context')}
              onInspectDsh={handleInspectDsh}
            />
          ) : (
            <div className="ac-card">
              <div className="ac-empty">{loading ? 'Loading...' : 'No session selected'}</div>
            </div>
          ))}

        {tab === 'dsh' && (
          <DshMcpView
            app={app}
            locale={locale}
            currency={prefs.currency}
            sessionDshCalls={snapshot?.dshCalls ?? []}
            initialDshSessionId={dshDeepTarget}
            onOpenDshAsMainSession={id => handleOpenSession(id, 'dsh')}
          />
        )}

        {tab === 'fleet' &&
          (snapshot ? (
            <FleetView
              locale={locale}
              currency={prefs.currency}
              snapshot={snapshot}
              onInspectDsh={handleInspectDsh}
            />
          ) : (
            <div className="ac-card">
              <div className="ac-empty">No session selected</div>
            </div>
          ))}
      </main>

      {showSettings && (
        <SettingsModal
          prefs={prefs}
          onSave={next => void savePrefs(next)}
          onClose={() => setShowSettings(false)}
        />
      )}
    </div>
  )
}

const rootEl = document.getElementById('root')
if (rootEl) {
  createRoot(rootEl).render(<DashboardApp />)
}
