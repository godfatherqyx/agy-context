import type { App } from '@modelcontextprotocol/ext-apps'
import { useState } from 'react'
import { dayKeyOf, fmtPct, fmtTokens } from '../../shared/categories.js'
import { t } from '../../shared/i18n.js'
import { formatCost } from '../../shared/pricing.js'
import type { CostCurrency, Locale, SessionSnapshot, TimelineGranularity, TimelineMetric, TimelineMode } from '../../shared/types.js'
import { CommandExecutionsCard, ContextBrowserCard, EventsCard, FileActivityCard } from './DetailCards.js'
import { TimelineCard } from './TimelineCard.js'
import { StackedCompositionBar, TimingDonutCard, TokenDonutCard } from './shared.js'

export function ContextView({
  app,
  locale,
  currency,
  snapshot,
  defaultGranularity,
  defaultMode,
  defaultMetric,
  onInspectDsh,
  onOpenFleet,
  onJumpTrajectory,
}: {
  app: App
  locale: Locale
  currency: CostCurrency
  snapshot: SessionSnapshot
  defaultGranularity: TimelineGranularity
  defaultMode: TimelineMode
  defaultMetric: TimelineMetric
  onInspectDsh: (sessionId?: string, jobId?: string) => void
  onOpenFleet: () => void
  onJumpTrajectory: (step: number) => void
}) {
  const [pinnedStep, setPinnedStep] = useState<number | null>(null)
  const topTools = Object.entries(snapshot.toolTally).sort((a, b) => b[1] - a[1]).slice(0, 6)
  const topProgs = Object.entries(snapshot.programTally).sort((a, b) => b[1] - a[1]).slice(0, 5)
  const subagentCount = snapshot.fleet.nodes.filter(n => n.kind === 'subagent').length

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="ac-grid-3">
        <div className="ac-card">
          <div className="ac-card-hdr">
            <span className="ac-card-title">{t(locale, 'stats.title')}</span>
            <span className="ac-card-sub">{snapshot.model ?? snapshot.kind}</span>
          </div>

          <div className="ac-core-kpis">
            <div className="ac-kv steps">
              <b>{snapshot.steps}</b>
              <span>{t(locale, 'stats.steps')}</span>
            </div>
            <div className="ac-kv turns">
              <b>{snapshot.turns}</b>
              <span>{t(locale, 'stats.turns')}</span>
            </div>
            <div className="ac-kv answers">
              <b>{snapshot.answers}</b>
              <span>{t(locale, 'stats.answers')}</span>
            </div>
            <div className="ac-kv dsh">
              <b>{snapshot.dshCallCount}</b>
              <span>DSH MCP</span>
            </div>
            <div className="ac-kv ac-kv-wide">
              <b>{formatCost(snapshot.costUsd, currency)}</b>
              <span>
                {t(locale, 'stats.cost')} · {fmtPct(snapshot.tokens.cacheHitRate)}
                {(() => {
                  const todayLedger = snapshot.dailyLedger?.[dayKeyOf(Date.now())]
                  if (
                    todayLedger &&
                    todayLedger.billedTokens > 0 &&
                    todayLedger.billedTokens < snapshot.tokens.totalBilledTokens
                  ) {
                    return (
                      <>
                        {' '}
                        · {t(locale, 'stats.todayUsage')} {fmtTokens(todayLedger.billedTokens)} ({formatCost(todayLedger.costUsd, currency)})
                      </>
                    )
                  }
                  return null
                })()}
              </span>
            </div>
          </div>

          <div className="ac-ledger">
            <div>
              <div className="ac-ledger-sec-head">
                <span>{t(locale, 'stats.toolCalls')}</span>
                <span>{snapshot.toolCalls}</span>
              </div>
              <div className="ac-ledger-chips">
                {topTools.map(([name, count]) => (
                  <span key={name} className="ac-ledger-chip">
                    <span>{name}</span>
                    <b>{count}</b>
                  </span>
                ))}
              </div>
            </div>

            <div>
              <div className="ac-ledger-sec-head">
                <span>{t(locale, 'stats.commands')} & {t(locale, 'tab.fleet')}</span>
                <button className="ac-link-btn" onClick={onOpenFleet} style={{ fontSize: 11 }}>
                  {snapshot.fleet.nodes.length} agents
                </button>
              </div>
              <div className="ac-ledger-chips">
                {topProgs.map(([name, count]) => (
                  <span key={name} className="ac-ledger-chip">
                    <span>{name}</span>
                    <b>{count}</b>
                  </span>
                ))}
                <span className="ac-ledger-chip">
                  <span>{t(locale, 'stats.subagents')}</span>
                  <b>{subagentCount}</b>
                </span>
                <span className="ac-ledger-chip">
                  <span>{t(locale, 'stats.compactions')}</span>
                  <b>{snapshot.compactions}</b>
                </span>
              </div>
            </div>
          </div>
        </div>

        <TokenDonutCard
          locale={locale}
          byRing={snapshot.tokens.byRing}
          totalBilled={snapshot.tokens.totalBilledTokens}
          cacheHitRate={snapshot.tokens.cacheHitRate}
          uncached={snapshot.tokens.uncachedInputTokens}
          cacheRead={snapshot.tokens.cacheReadTokens}
          output={snapshot.tokens.outputTokens}
        />

        <TimingDonutCard
          locale={locale}
          wallMs={snapshot.timing.wallMs}
          modelMs={snapshot.timing.modelMs}
          toolsMs={snapshot.timing.toolsMs}
          otherMs={snapshot.timing.otherMs}
          avgTps={snapshot.timing.avgTps}
          spans={snapshot.timing.spans}
        />
      </div>

      <div className="ac-card">
        <div className="ac-card-hdr">
          <span className="ac-card-title">{t(locale, 'overview.title')}</span>
          <span className="ac-card-sub">
            {fmtTokens(snapshot.current.total)} / {fmtTokens(snapshot.current.contextWindow)}
          </span>
        </div>
        <StackedCompositionBar
          locale={locale}
          categories={{
            system: snapshot.current.system,
            tools: snapshot.current.tools,
            user: snapshot.current.user,
            inject: snapshot.current.inject,
            skill: snapshot.current.skill,
            assistant: snapshot.current.assistant,
            tool: snapshot.current.tool,
          }}
          contextWindow={snapshot.current.contextWindow}
          maxOutputTokens={snapshot.current.maxOutputTokens}
          total={snapshot.current.total}
        />
      </div>

      <TimelineCard
        locale={locale}
        requests={snapshot.requests}
        pinnedStep={pinnedStep}
        onSelectStep={setPinnedStep}
        onJumpTrajectory={onJumpTrajectory}
        defaultGranularity={defaultGranularity}
        defaultMode={defaultMode}
        defaultMetric={defaultMetric}
      />

      <ContextBrowserCard
        app={app}
        locale={locale}
        sessionId={snapshot.id}
        sessionKind={snapshot.kind}
        items={snapshot.browserItems}
        pinnedStep={pinnedStep}
        onClearPin={() => setPinnedStep(null)}
        onInspectDsh={onInspectDsh}
        onJumpTrajectory={onJumpTrajectory}
      />

      <div className="ac-grid-2">
        <EventsCard locale={locale} events={snapshot.events} onJumpTrajectory={onJumpTrajectory} />
        <FileActivityCard app={app} locale={locale} files={snapshot.files} />
      </div>

      <CommandExecutionsCard locale={locale} commands={snapshot.commands} programTally={snapshot.programTally} />
    </div>
  )
}
