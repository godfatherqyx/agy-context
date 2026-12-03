export type Category =
  | 'system'
  | 'tools'
  | 'user'
  | 'inject'
  | 'skill'
  | 'assistant'
  | 'tool'

export type RingCategory =
  | 'system'
  | 'tools'
  | 'user'
  | 'inject'
  | 'skill'
  | 'toolCalls'
  | 'thinking'
  | 'answers'

export type SessionKind = 'antigravity' | 'dsh'

export type Locale = 'zh' | 'en'

export type CostCurrency = 'usd' | 'cny'

export type TimelineGranularity = 'step' | 'turn'

export type TimelineMode = 'total' | 'delta'

export type TimelineMetric = 'duration' | 'throughput' | 'cache' | 'none'

export interface ContextBreakdown {
  system: number
  tools: number
  user: number
  inject: number
  skill: number
  assistant: number
  assistantReasoning: number
  assistantAnswerTokens: number
  assistantCallTokens: number
  tool: number
  total: number
  contextWindow: number
  maxOutputTokens: number
}

export interface TokenStats {
  uncachedInputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  outputTokens: number
  totalBilledTokens: number
  cacheHitRate: number
  byRing: Record<RingCategory, number>
}

export interface TimingStats {
  wallMs: number
  modelMs: number
  toolsMs: number
  otherMs: number
  calls: number
  toolCalls: number
  avgTps: number | null
  spans: TimingSpan[]
}

export interface TimingSpan {
  kind: 'model' | 'tools' | 'other'
  start: number
  end: number
  label?: string
}

export interface MilestoneFlag {
  kind:
    | 'compaction'
    | 'inject'
    | 'skill'
    | 'model'
    | 'error'
    | 'agent'
    | 'dsh'
    | 'longest'
    | 'growth'
  label: string
  detail?: string
}

export interface RequestPoint {
  step: number
  turn: number
  time: number
  durationMs: number
  model?: string
  provider?: string
  categories: Record<Category, number>
  deltaCategories: Record<Category, number>
  total: number
  deltaTotal: number
  actualInputTokens?: number
  actualCacheReadTokens?: number
  actualOutputTokens?: number
  brief?: {
    user?: string
    incoming?: string
    response?: string
    tools?: string[]
  }
  milestones: MilestoneFlag[]
  dnaItems?: DnaItem[]
}

export interface DnaItem {
  id: string
  cat: Category
  label: string
  tokens: number
  introducedStep: number
  sourceNodeId?: string
}

export type EventKind =
  | 'inject'
  | 'compaction'
  | 'prune'
  | 'skill'
  | 'model'
  | 'error'
  | 'agent'
  | 'dsh'

export interface ContextEvent {
  id: string
  kind: EventKind
  step: number
  turn: number
  time: number
  title: string
  source?: string
  tokenDelta?: number
  detail?: string
  dshSessionId?: string
  dshJobId?: string
}

export type AssistantKind = 'thinking' | 'tools' | 'answer'

export interface BrowserItem {
  id: string
  step: number
  turn: number
  time: number
  cat: Category
  title: string
  subtitle?: string
  tokens: number
  preview: string
  hasMore: boolean
  truncated?: boolean
  assistantKinds?: AssistantKind[]
  toolName?: string
  toolStatus?: 'ok' | 'error' | 'running'
  toolSource?: string
  skillName?: string
  dshCallId?: string
  dshSessionId?: string
  dshJobId?: string
  dshState?: string
}

export interface FileOpLogEntry {
  step: number
  time: number
  kind: 'read' | 'write' | 'search' | 'image'
  tool: string
  addedLines?: number
  removedLines?: number
  browserItemId?: string
}

export interface FileActivityEntry {
  path: string
  name: string
  reads: number
  writes: number
  searches: number
  images: number
  addedLines: number
  removedLines: number
  lastTime: number
  lastStep: number
  ops: FileOpLogEntry[]
}

export interface CommandExecution {
  id: string
  step: number
  turn: number
  time: number
  durationMs: number
  tool: string
  command: string
  description?: string
  programs: string[]
  exitCode: number | null
  status: 'ok' | 'error' | 'running' | 'unknown'
  preview?: string
  browserItemId?: string
}

export interface FleetNode {
  id: string
  kind: 'root' | 'subagent' | 'dsh'
  label: string
  role?: string
  model?: string
  provider?: string
  status: 'running' | 'finished' | 'failed' | 'idle'
  parentId?: string
  contextTokens?: number
  contextWindow?: number
  billedTokens?: number
  costUsd?: number
  steps?: number
  durationMs?: number
  dshSessionId?: string
  dshJobId?: string
  conversationId?: string
}

export interface FleetEdge {
  from: string
  to: string
  kind: 'subagent' | 'dsh'
  label?: string
}

export interface FleetSwimlaneEvent {
  id: string
  nodeId: string
  nodeLabel: string
  time: number
  step?: number
  kind: 'delegation' | 'reply' | 'status' | 'error'
  summary: string
  detail?: string
  targetNodeId?: string
  dshSessionId?: string
  dshJobId?: string
}

export interface DshSummaryPreview {
  sessionId: string
  title?: string
  model?: string
  provider?: string
  contextWindow: number
  steps: number
  turns: number
  toolCalls: number
  billedTokens: number
  cacheHitRate: number
  costUsd: number | null
  currentTotal: number
  topTools: Array<{ name: string; count: number }>
  filePath: string
}

export interface DshMcpCallRecord {
  id: string
  toolCallId?: string
  step: number
  turn: number
  toolName: 'dsh_run' | 'dsh_task_start' | 'dsh_task_status' | 'dsh_task_result'
  jobId?: string
  sessionId?: string
  task: string
  cwd?: string
  requestedModel?: string
  requestedProvider?: string
  permissionMode?: string
  reasoningEffort?: string
  state: 'running' | 'finished' | 'failed' | 'unknown'
  startedAt: number
  endedAt?: number
  elapsedSeconds?: number
  answer?: string
  answerPreview?: string
  errors?: string[]
  pollCount: number
  dshSummary?: DshSummaryPreview
}

export type TrajectoryKind =
  | 'user'
  | 'thinking'
  | 'tool'
  | 'assistant'
  | 'compaction'
  | 'inject'
  | 'error'
  | 'dsh'

export interface TrajectoryStep {
  id: string
  step: number
  turn: number
  time: number
  durationMs?: number
  kind: TrajectoryKind
  title: string
  subtitle?: string
  preview: string
  hasMore: boolean
  tokens: number
  model?: string
  actualInputTokens?: number
  actualCacheReadTokens?: number
  actualOutputTokens?: number
  toolName?: string
  toolSource?: string
  toolStatus?: 'ok' | 'error' | 'running'
  argsPreview?: string
  browserItemId?: string
  dshSessionId?: string
  dshJobId?: string
  dshState?: string
  dshTask?: string
  dshAnswer?: string
  dshModel?: string
  dshSteps?: number
  dshToolCalls?: number
}

export interface SessionDayLedger {
  day: string
  uncachedInputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  outputTokens: number
  billedTokens: number
  costUsd: number
  requests: number
  steps: number
  turns: number
  toolCalls: number
  dshCalls: number
  wallMs: number
  modelMs: number
  toolsMs: number
  otherMs: number
  byRing: Record<RingCategory, number>
  toolTally: Record<string, number>
  programTally: Record<string, number>
  skillTally: Record<string, number>
  lastTime: number
}

export interface SessionSnapshot {
  id: string
  kind: SessionKind
  title: string
  workspace?: string
  model?: string
  provider?: string
  createdAt: number
  updatedAt: number
  status: 'running' | 'idle' | 'error'
  turns: number
  steps: number
  humanInputs: number
  answers: number
  toolCalls: number
  compactions: number
  dshCallCount: number
  costUsd: number | null
  priceInfo?: {
    provider: string
    model: string
    hitPerM: number
    missPerM: number
    writePerM: number
    outPerM: number
    isDeepSeekPeak?: boolean
  }
  current: ContextBreakdown
  tokens: TokenStats
  timing: TimingStats
  requests: RequestPoint[]
  events: ContextEvent[]
  browserItems: BrowserItem[]
  files: FileActivityEntry[]
  commands: CommandExecution[]
  toolTally: Record<string, number>
  programTally: Record<string, number>
  skillTally: Record<string, number>
  fleet: {
    nodes: FleetNode[]
    edges: FleetEdge[]
    events: FleetSwimlaneEvent[]
  }
  dshCalls: DshMcpCallRecord[]
  trajectory: TrajectoryStep[]
  dailyLedger?: Record<string, SessionDayLedger>
  revision?: string
}

export interface DshToolSchemaItem {
  name: string
  description?: string
  parameters?: unknown
  tokens: number
  source: string
}

export interface DshSessionDetail {
  id: string
  title?: string
  cwd?: string
  provider?: string
  model?: string
  reasoningEffort?: string
  contextWindow: number
  maxOutputTokens: number
  createdAt: number
  updatedAt: number
  filePath: string
  turns: number
  steps: number
  toolCalls: number
  compactions: number
  costUsd: number | null
  current: ContextBreakdown
  tokens: TokenStats
  timing: TimingStats
  requests: RequestPoint[]
  events: ContextEvent[]
  systemPrompts: Array<{ seq: number; time: number; tokens: number; text: string }>
  toolSchemas: DshToolSchemaItem[]
  browserItems: BrowserItem[]
  files: FileActivityEntry[]
  commands: CommandExecution[]
  toolTally: Record<string, number>
  programTally: Record<string, number>
  linkedFromAgy?: {
    conversationId: string
    step: number
    jobId?: string
    task?: string
    answer?: string
    state?: string
  }
  trajectory: TrajectoryStep[]
  dailyLedger?: Record<string, SessionDayLedger>
}

export interface OverviewSessionCard {
  id: string
  kind: SessionKind
  title: string
  workspace: string
  model?: string
  provider?: string
  updatedAt: number
  createdAt: number
  turns: number
  steps: number
  billedTokens: number
  cacheHitRate: number
  costUsd: number | null
  contextUsed: number
  contextWindow: number
  categories: Record<Category, number>
  dshCallCount: number
  status: 'running' | 'idle' | 'error'
  lifetimeBilledTokens?: number
  lifetimeCostUsd?: number | null
}

export interface OverviewDayBucket {
  day: string
  tokens: number
  costUsd: number
  sessions: number
  requests: number
}

export interface OverviewTallyItem {
  name: string
  count: number
  lastTime: number
  sessions: number
}

export interface OverviewResponse {
  generatedAt: number
  hostToday?: string
  revision?: string
  range: 'today' | '7d' | '30d' | 'all'
  sourceFilter: 'all' | 'antigravity' | 'dsh'
  kpis: {
    sessionCount: number
    antigravityCount: number
    dshCount: number
    billedTokens: number
    costUsd: number
    cacheHitRate: number
    turns: number
    toolCalls: number
    wallMs: number
    dshMcpRuns: number
  }
  tokenByRing: Record<RingCategory, number>
  timing: {
    wallMs: number
    modelMs: number
    toolsMs: number
    otherMs: number
  }
  daily7d: OverviewDayBucket[]
  heatmap56d: OverviewDayBucket[]
  skills: OverviewTallyItem[]
  tools: OverviewTallyItem[]
  commands: OverviewTallyItem[]
  workspaces: OverviewTallyItem[]
  sessions: OverviewSessionCard[]
}

export interface StepContentResponse {
  itemId: string
  title: string
  cat: Category
  tokens: number
  content: string
  args?: string
  output?: string
  status?: string
  sourcePath?: string
}

export interface UserPreferences {
  locale: Locale
  currency: CostCurrency
  defaultRange: 'today' | '7d' | '30d' | 'all'
  defaultGranularity: TimelineGranularity
  defaultTimelineMode: TimelineMode
  showDurationCurve: boolean
  defaultTimelineMetric?: TimelineMetric
  autoRefreshMs: number
}
