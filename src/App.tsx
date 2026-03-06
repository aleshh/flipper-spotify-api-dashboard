import { useEffect, useMemo, useRef, useState } from 'react'
import Papa from 'papaparse'
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import './App.css'

type SpotifyFields = {
  event?: string
  method?: string
  endpoint?: string
  endpointGroup?: string
  source?: string
  page?: string
  purpose?: string
  isAuthenticated?: boolean
  queryLength?: number | null
  albumId?: string
  albumIdsCount?: number | null
  status?: number | null
  durationMs?: number | null
  retryAfter?: string | null
  cache?: string | null
  revalidate?: number | null
}

type LogRow = {
  uploadId: string
  timeUtc: string
  timestampMs: number | null
  requestPath: string
  requestMethod: string
  requestQueryString: string
  responseStatusCode: number | null
  requestId: string
  requestUserAgent: string | null
  level: string
  environment: string
  branch: string
  vercelCache: string
  type: string
  functionName: string
  host: string
  deploymentDomain: string
  deploymentId: string
  durationMs: number | null
  region: string
  maxMemoryUsed: number | null
  memorySize: number | null
  message: string | null
  projectId: string
  traceId: string
  sessionId: string
  invocationId: string
  instanceId: string
  concurrency: number | null
  path: string
  route: string
  logCategory: string
  userAgentType: string
  spotify?: SpotifyFields | null
  effectiveStatus: number | null
  statusClass: string
}

type Filters = {
  start: string
  end: string
  categories: string[]
  userAgents: string[]
  methods: string[]
  regions: string[]
  statusClasses: string[]
  vercelCache: string[]
  routeQuery: string
}

type UploadSummary = {
  id: string
  filename: string
  label: string
  rows: number
  added: number
  skipped: number
  minTs: number | null
  maxTs: number | null
}

type ParseProgress = {
  fileName: string
  loaded: number
  total: number | null
  index: number
  count: number
}

type TableColumn = {
  key: string
  label: string
  getValue: (row: LogRow) => string | number | null
  getSortValue?: (row: LogRow) => string | number | null
}

type FieldSummary = {
  unique?: number
  topValues?: Array<{ value: string; count: number }>
  min?: number
  max?: number
  avg?: number
  count?: number
}

type FieldDef = {
  key: string
  label: string
  description: string
  summarize: 'top' | 'numeric' | 'none'
  getValue: (row: LogRow) => string | number | boolean | null | undefined
}

const BOT_SIGNATURES = [
  'bot',
  'crawler',
  'spider',
  'facebook',
  'meta-externalagent',
  'amazonbot',
  'bingbot',
  'slurp',
  'duckduckbot',
  'embedly',
  'whatsapp',
  'telegram',
  'discord',
  'slack',
  'linkedin',
  'pinterest',
]

const STATUS_CLASSES = ['2xx', '3xx', '4xx', '5xx', 'none']

const LATENCY_BINS = [0, 25, 50, 100, 200, 400, 800, 1600, 3200]

const MAX_MESSAGE_LENGTH = 2000

const TABLE_PAGE_SIZES = [50, 100, 250, 500]

const AUTO_IMPORT_FILES = Object.entries(
  import.meta.glob('/imports/*.csv', { eager: true, as: 'url' })
) as Array<[string, string]>

const AUTO_IMPORT_LIST = AUTO_IMPORT_FILES.map(([filePath, url]) => ({
  filePath,
  url,
  name: filePath.split('/').pop() ?? filePath,
}))

const toNumber = (value?: string): number | null => {
  if (!value) return null
  const numeric = Number(value)
  return Number.isFinite(numeric) ? numeric : null
}

const safeLower = (value?: string) => (value || '').toLowerCase()

const formatNumber = (value: number | null, digits = 0) => {
  if (value === null || Number.isNaN(value)) return '—'
  return value.toLocaleString(undefined, {
    maximumFractionDigits: digits,
    minimumFractionDigits: digits,
  })
}

const formatDuration = (value: number | null) => {
  if (value === null || Number.isNaN(value)) return '—'
  if (value < 1000) return `${formatNumber(value)} ms`
  return `${formatNumber(value / 1000, 2)} s`
}

const formatPercent = (value: number | null) => {
  if (value === null || Number.isNaN(value)) return '—'
  return `${(value * 100).toFixed(1)}%`
}

const formatValue = (value: unknown) => {
  if (value === null || value === undefined || value === '') return '—'
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'number') return formatNumber(value)
  return String(value)
}

const toLocalInput = (timestampMs: number) => {
  const date = new Date(timestampMs)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate()
  )}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

const formatShortTime = (timestampMs: number) => {
  const date = new Date(timestampMs)
  return `${date.getMonth() + 1}/${date.getDate()} ${String(
    date.getHours()
  ).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

const formatDateTime = (timestampMs: number) => {
  const date = new Date(timestampMs)
  return date.toLocaleString()
}

const formatDateRange = (minTs: number | null, maxTs: number | null) => {
  if (minTs === null || maxTs === null) return '—'
  return `${formatDateTime(minTs)} → ${formatDateTime(maxTs)}`
}

const classifyUserAgent = (ua: string) => {
  const lower = safeLower(ua)
  if (!lower) return 'unknown'
  if (BOT_SIGNATURES.some((bot) => lower.includes(bot))) return 'bot'
  return 'browser'
}

const parsePath = (requestPath: string) => {
  const trimmed = (requestPath || '').trim()
  if (!trimmed) return { host: '', path: '' }
  if (trimmed.startsWith('/')) {
    return { host: '', path: trimmed }
  }
  const withScheme = trimmed.includes('://') ? trimmed : `https://${trimmed}`
  try {
    const url = new URL(withScheme)
    return { host: url.host, path: url.pathname }
  } catch {
    const [host, ...rest] = trimmed.split('/')
    return { host: host || '', path: `/${rest.join('/')}` }
  }
}

const deriveRoute = (functionName: string, path: string) => {
  if (functionName) return functionName
  const segment = path.split('/').filter(Boolean)[0]
  return segment ? `/${segment}` : 'unknown'
}

const extractString = (source: string, key: string) => {
  const regex = new RegExp(`${key}\\s*:\\s*'([^']*)'`, 'm')
  const match = source.match(regex)
  return match ? match[1] : undefined
}

const extractNumber = (source: string, key: string) => {
  const regex = new RegExp(`${key}\\s*:\\s*([0-9]+)`, 'm')
  const match = source.match(regex)
  if (!match) return null
  const value = Number(match[1])
  return Number.isFinite(value) ? value : null
}

const extractBoolean = (source: string, key: string) => {
  const regex = new RegExp(`${key}\\s*:\\s*(true|false)`, 'm')
  const match = source.match(regex)
  if (!match) return undefined
  return match[1] === 'true'
}

const parseSpotifyMessage = (message: string): SpotifyFields | null => {
  if (!message || !message.includes('[spotify]')) return null
  const payload = message.slice(message.indexOf('[spotify]') + 9)
  const endpoint = extractString(payload, 'endpoint')
  const endpointGroup = endpoint
    ? (() => {
        try {
          const url = new URL(endpoint)
          const parts = url.pathname.split('/').filter(Boolean)
          const group = parts.slice(0, 2).join('/')
          return `${extractString(payload, 'method') || 'GET'} /${group}`
        } catch {
          return endpoint
        }
      })()
    : undefined

  return {
    event: extractString(payload, 'event'),
    method: extractString(payload, 'method'),
    endpoint,
    endpointGroup,
    source: extractString(payload, 'source'),
    page: extractString(payload, 'page'),
    purpose: extractString(payload, 'purpose'),
    isAuthenticated: extractBoolean(payload, 'isAuthenticated'),
    queryLength: extractNumber(payload, 'queryLength'),
    albumId: extractString(payload, 'albumId'),
    albumIdsCount: extractNumber(payload, 'albumIdsCount'),
    status: extractNumber(payload, 'status'),
    durationMs: extractNumber(payload, 'durationMs'),
    retryAfter: extractString(payload, 'retryAfter'),
    cache: extractString(payload, 'cache'),
    revalidate: extractNumber(payload, 'revalidate'),
  }
}

const deriveLogCategory = (message: string, level: string, spotify?: SpotifyFields | null) => {
  if (spotify) return 'spotify'
  const lower = safeLower(message)
  if (lower.startsWith('[perf]')) return 'perf'
  if (level === 'warning' || level === 'error' || lower.includes('error')) return 'error'
  if (message) return 'log'
  return 'request'
}

const statusToClass = (status: number | null) => {
  if (!status) return 'none'
  const hundred = Math.floor(status / 100)
  if (hundred === 2) return '2xx'
  if (hundred === 3) return '3xx'
  if (hundred === 4) return '4xx'
  if (hundred === 5) return '5xx'
  return 'none'
}

const shouldStoreMessage = (message: string, logCategory: string, level: string) => {
  if (!message) return null
  if (
    logCategory === 'spotify' ||
    logCategory === 'error' ||
    level === 'warning' ||
    level === 'error' ||
    message.toLowerCase().includes('error')
  ) {
    return message.slice(0, MAX_MESSAGE_LENGTH)
  }
  return null
}

const shouldStoreUserAgent = (userAgentType: string, userAgent: string) => {
  if (!userAgent) return null
  if (userAgentType === 'browser') return null
  return userAgent.slice(0, 512)
}

const parseRow = (raw: Record<string, string>, uploadId: string): LogRow | null => {
  if (!raw || Object.keys(raw).length === 0) return null
  const message = raw.message || ''
  const spotify = parseSpotifyMessage(message)
  const { host, path } = parsePath(raw.requestPath || '')
  const functionName = raw['function'] || ''
  const route = deriveRoute(functionName, path)
  const responseStatusCode = toNumber(raw.responseStatusCode)
  const effectiveStatus = spotify?.status ?? responseStatusCode
  const logCategory = deriveLogCategory(message, raw.level || '', spotify)
  const userAgentType = classifyUserAgent(raw.requestUserAgent || '')

  return {
    uploadId,
    timeUtc: raw.TimeUTC || '',
    timestampMs: toNumber(raw.timestampInMs),
    requestPath: raw.requestPath || '',
    requestMethod: raw.requestMethod || '',
    requestQueryString: raw.requestQueryString || '',
    responseStatusCode,
    requestId: raw.requestId || '',
    requestUserAgent: shouldStoreUserAgent(userAgentType, raw.requestUserAgent || ''),
    level: raw.level || '',
    environment: raw.environment || '',
    branch: raw.branch || '',
    vercelCache: raw.vercelCache || 'unknown',
    type: raw.type || 'unknown',
    functionName,
    host: raw.host || host,
    deploymentDomain: raw.deploymentDomain || '',
    deploymentId: raw.deploymentId || '',
    durationMs: toNumber(raw.durationMs),
    region: raw.region || 'unknown',
    maxMemoryUsed: toNumber(raw.maxMemoryUsed),
    memorySize: toNumber(raw.memorySize),
    message: shouldStoreMessage(message, logCategory, raw.level || ''),
    projectId: raw.projectId || '',
    traceId: raw.traceId || '',
    sessionId: raw.sessionId || '',
    invocationId: raw.invocationId || '',
    instanceId: raw.instanceId || '',
    concurrency: toNumber(raw.concurrency),
    path,
    route,
    logCategory,
    userAgentType,
    spotify,
    effectiveStatus,
    statusClass: statusToClass(effectiveStatus),
  }
}

const hashString = (input: string) => {
  let hash = 2166136261
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(16)
}

const buildDedupeKey = (raw: Record<string, string>, parsed: LogRow) => {
  const parts = [
    parsed.timestampMs ?? '',
    raw.requestId || '',
    raw.requestPath || '',
    raw.requestMethod || '',
    raw.message || '',
  ]
  return hashString(parts.join('|'))
}

const uniqueCount = (rows: LogRow[], selector: (row: LogRow) => string) => {
  const set = new Set<string>()
  rows.forEach((row) => {
    const value = selector(row)
    if (value) set.add(value)
  })
  return set.size
}

const average = (values: number[]) => {
  if (!values.length) return null
  return values.reduce((sum, v) => sum + v, 0) / values.length
}

const percentile = (values: number[], p: number) => {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const index = Math.ceil((p / 100) * sorted.length) - 1
  return sorted[Math.max(0, Math.min(index, sorted.length - 1))]
}

const groupCount = (rows: LogRow[], selector: (row: LogRow) => string) => {
  const map = new Map<string, number>()
  rows.forEach((row) => {
    const key = selector(row) || 'unknown'
    map.set(key, (map.get(key) || 0) + 1)
  })
  return Array.from(map.entries())
    .map(([key, value]) => ({ key, value }))
    .sort((a, b) => b.value - a.value)
}

const groupCountNumeric = (rows: LogRow[], selector: (row: LogRow) => number | null) => {
  const map = new Map<number, number>()
  rows.forEach((row) => {
    const key = selector(row)
    if (key === null) return
    map.set(key, (map.get(key) || 0) + 1)
  })
  return Array.from(map.entries())
    .map(([key, value]) => ({ key, value }))
    .sort((a, b) => b.value - a.value)
}

const getTimeBucket = (min: number, max: number) => {
  const span = max - min
  const minute = 60 * 1000
  const hour = 60 * minute
  const day = 24 * hour
  if (span <= 3 * hour) return minute
  if (span <= 3 * day) return 15 * minute
  if (span <= 21 * day) return hour
  if (span <= 90 * day) return day
  return 7 * day
}

const buildTimeSeries = (rows: LogRow[], bucketSize: number) => {
  const map = new Map<number, { time: number; total: number; spotify: number; errors: number }>()
  rows.forEach((row) => {
    if (!row.timestampMs) return
    const bucket = Math.floor(row.timestampMs / bucketSize) * bucketSize
    const current = map.get(bucket) || { time: bucket, total: 0, spotify: 0, errors: 0 }
    current.total += 1
    if (row.spotify) current.spotify += 1
    if (row.effectiveStatus && row.effectiveStatus >= 400) current.errors += 1
    map.set(bucket, current)
  })
  return Array.from(map.values()).sort((a, b) => a.time - b.time)
}

const buildLatencyBins = (values: number[]) => {
  const buckets = LATENCY_BINS.map((edge, index) => {
    const next = LATENCY_BINS[index + 1]
    return {
      key: next ? `${edge}-${next}` : `${edge}+`,
      min: edge,
      max: next ?? Infinity,
      value: 0,
    }
  })
  values.forEach((value) => {
    const bucket = buckets.find((b) => value >= b.min && value < b.max)
    if (bucket) bucket.value += 1
  })
  return buckets
}

const labelFromFilename = (filename: string) => {
  const lower = filename.toLowerCase()
  const candidates = [/(\d{4}-\d{2}-\d{2})/, /(\d{4}_\d{2}_\d{2})/, /(\d{8})/]
  for (const pattern of candidates) {
    const match = lower.match(pattern)
    if (!match) continue
    const raw = match[1]
    let normalized = raw.replace(/_/g, '-')
    if (/^\d{8}$/.test(normalized)) {
      normalized = `${normalized.slice(0, 4)}-${normalized.slice(4, 6)}-${normalized.slice(6, 8)}`
    }
    const date = new Date(`${normalized}T00:00:00`)
    if (!Number.isNaN(date.getTime())) {
      return date.toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
    }
  }
  return filename
}

const TABLE_COLUMNS: TableColumn[] = [
  {
    key: 'time',
    label: 'Time',
    getValue: (row) => (row.timestampMs ? formatDateTime(row.timestampMs) : row.timeUtc),
    getSortValue: (row) => row.timestampMs ?? 0,
  },
  {
    key: 'route',
    label: 'Route',
    getValue: (row) => row.route,
  },
  {
    key: 'method',
    label: 'Method',
    getValue: (row) => row.requestMethod,
  },
  {
    key: 'status',
    label: 'Status',
    getValue: (row) => row.effectiveStatus ?? '',
    getSortValue: (row) => row.effectiveStatus ?? -1,
  },
  {
    key: 'region',
    label: 'Region',
    getValue: (row) => row.region,
  },
  {
    key: 'cache',
    label: 'Cache',
    getValue: (row) => row.vercelCache,
  },
  {
    key: 'userAgent',
    label: 'User Agent',
    getValue: (row) => row.userAgentType,
  },
  {
    key: 'category',
    label: 'Category',
    getValue: (row) => row.logCategory,
  },
  {
    key: 'spotifyStatus',
    label: 'Spotify Status',
    getValue: (row) => row.spotify?.status ?? '',
    getSortValue: (row) => row.spotify?.status ?? -1,
  },
  {
    key: 'spotifyEndpoint',
    label: 'Spotify Endpoint',
    getValue: (row) => row.spotify?.endpointGroup || row.spotify?.endpoint || '',
  },
  {
    key: 'path',
    label: 'Path',
    getValue: (row) => row.requestPath,
  },
]

const RECORD_FIELDS: Array<{ title: string; fields: FieldDef[] }> = [
  {
    title: 'Request',
    fields: [
      {
        key: 'timeUtc',
        label: 'Time UTC',
        description: 'Original log timestamp in UTC.',
        summarize: 'none',
        getValue: (row) => row.timeUtc,
      },
      {
        key: 'timestampMs',
        label: 'Timestamp (ms)',
        description: 'Unix epoch milliseconds for the request.',
        summarize: 'numeric',
        getValue: (row) => row.timestampMs,
      },
      {
        key: 'route',
        label: 'Route',
        description: 'Derived route or function path serving the request.',
        summarize: 'top',
        getValue: (row) => row.route,
      },
      {
        key: 'requestPath',
        label: 'Request path',
        description: 'Full request URL/path from the log row.',
        summarize: 'none',
        getValue: (row) => row.requestPath,
      },
      {
        key: 'requestMethod',
        label: 'Method',
        description: 'HTTP method (GET, POST, etc.).',
        summarize: 'top',
        getValue: (row) => row.requestMethod,
      },
      {
        key: 'requestQueryString',
        label: 'Query string',
        description: 'Raw query string parameters.',
        summarize: 'none',
        getValue: (row) => row.requestQueryString,
      },
      {
        key: 'effectiveStatus',
        label: 'Effective status',
        description: 'HTTP status after Spotify overrides (if any).',
        summarize: 'top',
        getValue: (row) => row.effectiveStatus,
      },
      {
        key: 'statusClass',
        label: 'Status class',
        description: 'Status grouped as 2xx/3xx/4xx/5xx.',
        summarize: 'top',
        getValue: (row) => row.statusClass,
      },
      {
        key: 'durationMs',
        label: 'Duration (ms)',
        description: 'End-to-end request duration in milliseconds.',
        summarize: 'numeric',
        getValue: (row) => row.durationMs,
      },
      {
        key: 'region',
        label: 'Region',
        description: 'Vercel edge region handling the request.',
        summarize: 'top',
        getValue: (row) => row.region,
      },
      {
        key: 'vercelCache',
        label: 'Vercel cache',
        description: 'Cache outcome (HIT/MISS/etc.).',
        summarize: 'top',
        getValue: (row) => row.vercelCache,
      },
      {
        key: 'userAgentType',
        label: 'User agent type',
        description: 'Bot vs browser classification from user agent.',
        summarize: 'top',
        getValue: (row) => row.userAgentType,
      },
      {
        key: 'requestUserAgent',
        label: 'User agent',
        description: 'Stored only for bots/unknown to save memory.',
        summarize: 'none',
        getValue: (row) => row.requestUserAgent,
      },
    ],
  },
  {
    title: 'Runtime',
    fields: [
      {
        key: 'requestId',
        label: 'Request ID',
        description: 'Vercel request id (high cardinality).',
        summarize: 'none',
        getValue: (row) => row.requestId,
      },
      {
        key: 'sessionId',
        label: 'Session ID',
        description: 'Session id if emitted by runtime (high cardinality).',
        summarize: 'none',
        getValue: (row) => row.sessionId,
      },
      {
        key: 'level',
        label: 'Level',
        description: 'Log severity level (info/warning/error).',
        summarize: 'top',
        getValue: (row) => row.level,
      },
      {
        key: 'environment',
        label: 'Environment',
        description: 'Runtime environment (production, preview, etc.).',
        summarize: 'top',
        getValue: (row) => row.environment,
      },
      {
        key: 'branch',
        label: 'Branch',
        description: 'Git branch associated with deployment.',
        summarize: 'top',
        getValue: (row) => row.branch,
      },
      {
        key: 'type',
        label: 'Type',
        description: 'Vercel log type (function, middleware).',
        summarize: 'top',
        getValue: (row) => row.type,
      },
      {
        key: 'functionName',
        label: 'Function',
        description: 'Serverless function name or route file.',
        summarize: 'top',
        getValue: (row) => row.functionName,
      },
      {
        key: 'host',
        label: 'Host',
        description: 'Host header from request.',
        summarize: 'top',
        getValue: (row) => row.host,
      },
      {
        key: 'deploymentDomain',
        label: 'Deployment domain',
        description: 'Primary domain for the deployment.',
        summarize: 'top',
        getValue: (row) => row.deploymentDomain,
      },
      {
        key: 'deploymentId',
        label: 'Deployment ID',
        description: 'Vercel deployment identifier (high cardinality).',
        summarize: 'none',
        getValue: (row) => row.deploymentId,
      },
      {
        key: 'maxMemoryUsed',
        label: 'Max memory used',
        description: 'Peak memory usage in MB, when available.',
        summarize: 'numeric',
        getValue: (row) => row.maxMemoryUsed,
      },
      {
        key: 'memorySize',
        label: 'Memory size',
        description: 'Configured memory size for the function.',
        summarize: 'numeric',
        getValue: (row) => row.memorySize,
      },
      {
        key: 'concurrency',
        label: 'Concurrency',
        description: 'Concurrent executions on the instance.',
        summarize: 'numeric',
        getValue: (row) => row.concurrency,
      },
      {
        key: 'logCategory',
        label: 'Log category',
        description: 'Derived category (request, perf, error, spotify).',
        summarize: 'top',
        getValue: (row) => row.logCategory,
      },
      {
        key: 'message',
        label: 'Message',
        description: 'Stored message (spotify/perf/error only).',
        summarize: 'none',
        getValue: (row) => row.message,
      },
    ],
  },
  {
    title: 'Spotify',
    fields: [
      {
        key: 'spotifyStatus',
        label: 'Spotify status',
        description: 'Status returned from the Spotify API.',
        summarize: 'top',
        getValue: (row) => row.spotify?.status,
      },
      {
        key: 'spotifyMethod',
        label: 'Spotify method',
        description: 'HTTP method used for Spotify API request.',
        summarize: 'top',
        getValue: (row) => row.spotify?.method,
      },
      {
        key: 'spotifyEndpoint',
        label: 'Spotify endpoint',
        description: 'Spotify API endpoint that was called.',
        summarize: 'top',
        getValue: (row) => row.spotify?.endpointGroup || row.spotify?.endpoint,
      },
      {
        key: 'spotifyPurpose',
        label: 'Spotify purpose',
        description: 'Purpose tag from the Spotify log payload.',
        summarize: 'top',
        getValue: (row) => row.spotify?.purpose,
      },
      {
        key: 'spotifySource',
        label: 'Spotify source',
        description: 'Source tag from Spotify payload.',
        summarize: 'top',
        getValue: (row) => row.spotify?.source,
      },
      {
        key: 'spotifyDuration',
        label: 'Spotify duration',
        description: 'Duration for the Spotify API call.',
        summarize: 'numeric',
        getValue: (row) => row.spotify?.durationMs,
      },
      {
        key: 'spotifyCache',
        label: 'Spotify cache',
        description: 'Cache directive for the Spotify response.',
        summarize: 'top',
        getValue: (row) => row.spotify?.cache,
      },
      {
        key: 'spotifyRetryAfter',
        label: 'Retry after',
        description: 'Retry-After value for rate limits.',
        summarize: 'top',
        getValue: (row) => row.spotify?.retryAfter,
      },
      {
        key: 'spotifyAlbumId',
        label: 'Album ID',
        description: 'Spotify album id if present.',
        summarize: 'none',
        getValue: (row) => row.spotify?.albumId,
      },
      {
        key: 'spotifyAlbumIdsCount',
        label: 'Album IDs count',
        description: 'Number of album ids in Spotify request.',
        summarize: 'numeric',
        getValue: (row) => row.spotify?.albumIdsCount ?? null,
      },
    ],
  },
]

const PillGroup = ({
  label,
  options,
  selected,
  onChange,
}: {
  label: string
  options: string[]
  selected: string[]
  onChange: (next: string[]) => void
}) => {
  const isActive = (value: string) => selected.includes(value)
  const toggle = (value: string) => {
    if (value === 'All') {
      onChange([])
      return
    }
    if (isActive(value)) {
      onChange(selected.filter((item) => item !== value))
    } else {
      onChange([...selected, value])
    }
  }

  return (
    <div className="filter-group">
      <label>{label}</label>
      <div className="filter-options">
        <button
          type="button"
          className={`pill ${selected.length === 0 ? 'active' : ''}`}
          onClick={() => toggle('All')}
        >
          All
        </button>
        {options.map((option) => (
          <button
            key={option}
            type="button"
            className={`pill ${isActive(option) ? 'active' : ''}`}
            onClick={() => toggle(option)}
          >
            {option}
          </button>
        ))}
      </div>
    </div>
  )
}

function App() {
  const [rows, setRows] = useState<LogRow[]>([])
  const [uploads, setUploads] = useState<UploadSummary[]>([])
  const [isParsing, setIsParsing] = useState(false)
  const [progress, setProgress] = useState<ParseProgress | null>(null)
  const [error, setError] = useState<string>('')
  const [autoRange, setAutoRange] = useState(true)
  const [activeTab, setActiveTab] = useState<'dashboard' | 'table' | 'record'>('dashboard')
  const [tableUploadId, setTableUploadId] = useState('all')
  const [tableSearch, setTableSearch] = useState('')
  const [tableFilters, setTableFilters] = useState<Record<string, string>>({})
  const [sortConfig, setSortConfig] = useState<{ key: string; direction: 'asc' | 'desc' } | null>(
    null
  )
  const [pageSize, setPageSize] = useState(100)
  const [page, setPage] = useState(1)
  const [recordUploadId, setRecordUploadId] = useState('all')
  const [recordSearch, setRecordSearch] = useState('')
  const [recordSort, setRecordSort] = useState<'asc' | 'desc'>('desc')
  const [recordIndex, setRecordIndex] = useState(0)
  const [filters, setFilters] = useState<Filters>({
    start: '',
    end: '',
    categories: [],
    userAgents: [],
    methods: [],
    regions: [],
    statusClasses: [],
    vercelCache: [],
    routeQuery: '',
  })

  const dedupeRef = useRef<Set<string>>(new Set())
  const autoImportRef = useRef(false)

  const timeExtent = useMemo(() => {
    if (!rows.length) return null
    let min = Infinity
    let max = -Infinity
    rows.forEach((row) => {
      if (!row.timestampMs) return
      min = Math.min(min, row.timestampMs)
      max = Math.max(max, row.timestampMs)
    })
    if (!Number.isFinite(min) || !Number.isFinite(max)) return null
    return { min, max }
  }, [rows])

  useEffect(() => {
    if (!timeExtent || !autoRange) return
    setFilters((current) => ({
      ...current,
      start: toLocalInput(timeExtent.min),
      end: toLocalInput(timeExtent.max),
    }))
  }, [timeExtent, autoRange])

  useEffect(() => {
    if (!AUTO_IMPORT_LIST.length) return
    handleAutoImports()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const options = useMemo(() => {
    const categories = new Set<string>()
    const userAgents = new Set<string>()
    const methods = new Set<string>()
    const regions = new Set<string>()
    const vercelCache = new Set<string>()
    rows.forEach((row) => {
      if (row.logCategory) categories.add(row.logCategory)
      if (row.userAgentType) userAgents.add(row.userAgentType)
      if (row.requestMethod) methods.add(row.requestMethod)
      if (row.region) regions.add(row.region)
      if (row.vercelCache) vercelCache.add(row.vercelCache)
    })
    return {
      categories: Array.from(categories),
      userAgents: Array.from(userAgents),
      methods: Array.from(methods),
      regions: Array.from(regions),
      vercelCache: Array.from(vercelCache),
    }
  }, [rows])

  const filteredRows = useMemo(() => {
    if (!rows.length) return []
    const startMs = filters.start ? new Date(filters.start).getTime() : null
    const endMs = filters.end ? new Date(filters.end).getTime() : null
    const query = filters.routeQuery.trim().toLowerCase()

    return rows.filter((row) => {
      if (startMs && row.timestampMs && row.timestampMs < startMs) return false
      if (endMs && row.timestampMs && row.timestampMs > endMs) return false
      if (filters.categories.length && !filters.categories.includes(row.logCategory)) return false
      if (filters.userAgents.length && !filters.userAgents.includes(row.userAgentType)) return false
      if (filters.methods.length && !filters.methods.includes(row.requestMethod)) return false
      if (filters.regions.length && !filters.regions.includes(row.region)) return false
      if (filters.statusClasses.length && !filters.statusClasses.includes(row.statusClass)) return false
      if (filters.vercelCache.length && !filters.vercelCache.includes(row.vercelCache)) return false
      if (query) {
        const haystack = `${row.route} ${row.requestPath} ${row.spotify?.endpoint || ''}`.toLowerCase()
        if (!haystack.includes(query)) return false
      }
      return true
    })
  }, [rows, filters])

  const spotifyRows = useMemo(() => filteredRows.filter((row) => row.spotify), [filteredRows])

  const summary = useMemo(() => {
    const total = filteredRows.length
    const spotifyCount = spotifyRows.length
    const uniqueRequests = uniqueCount(filteredRows, (row) => row.requestId)
    const uniqueSessions = uniqueCount(filteredRows, (row) => row.sessionId)
    const errorCount = filteredRows.filter(
      (row) => row.effectiveStatus !== null && row.effectiveStatus >= 400
    ).length
    const durations = filteredRows
      .map((row) => row.durationMs)
      .filter((value): value is number => value !== null)
    const spotifyDurations = spotifyRows
      .map((row) => row.spotify?.durationMs ?? null)
      .filter((value): value is number => value !== null)

    return {
      total,
      spotifyCount,
      uniqueRequests,
      uniqueSessions,
      errorRate: total ? errorCount / total : null,
      avgDuration: average(durations),
      p95Duration: percentile(durations, 95),
      avgSpotifyDuration: average(spotifyDurations),
      p95SpotifyDuration: percentile(spotifyDurations, 95),
    }
  }, [filteredRows, spotifyRows])

  const timeSeries = useMemo(() => {
    if (!timeExtent) return []
    const bucket = getTimeBucket(timeExtent.min, timeExtent.max)
    return buildTimeSeries(filteredRows, bucket)
  }, [filteredRows, timeExtent])

  const statusDistribution = useMemo(
    () => groupCount(filteredRows, (row) => row.statusClass),
    [filteredRows]
  )

  const userAgentDistribution = useMemo(
    () => groupCount(filteredRows, (row) => row.userAgentType),
    [filteredRows]
  )

  const regionDistribution = useMemo(
    () => groupCount(filteredRows, (row) => row.region),
    [filteredRows]
  )

  const cacheDistribution = useMemo(
    () => groupCount(filteredRows, (row) => row.vercelCache),
    [filteredRows]
  )

  const routeDistribution = useMemo(
    () => groupCount(filteredRows, (row) => row.route).slice(0, 8),
    [filteredRows]
  )

  const spotifyStatusDistribution = useMemo(
    () => groupCountNumeric(spotifyRows, (row) => row.spotify?.status ?? null).slice(0, 8),
    [spotifyRows]
  )

  const spotifyEndpointDistribution = useMemo(
    () =>
      groupCount(
        spotifyRows,
        (row) => row.spotify?.endpointGroup || row.spotify?.endpoint || 'unknown'
      ).slice(0, 8),
    [spotifyRows]
  )

  const spotifyPurposeDistribution = useMemo(
    () => groupCount(spotifyRows, (row) => row.spotify?.purpose || 'unknown').slice(0, 8),
    [spotifyRows]
  )

  const latencyBins = useMemo(() => {
    const durations = filteredRows
      .map((row) => row.durationMs)
      .filter((value): value is number => value !== null)
    return buildLatencyBins(durations)
  }, [filteredRows])

  const spotifyLatencyBins = useMemo(() => {
    const durations = spotifyRows
      .map((row) => row.spotify?.durationMs ?? null)
      .filter((value): value is number => value !== null)
    return buildLatencyBins(durations)
  }, [spotifyRows])

  const topSpotifyErrors = useMemo(() => {
    const map = new Map<string, { endpoint: string; status: number; count: number }>()
    spotifyRows.forEach((row) => {
      if (!row.spotify?.status || row.spotify.status < 400) return
      const endpoint = row.spotify.endpointGroup || row.spotify.endpoint || 'unknown'
      const key = `${endpoint}::${row.spotify.status}`
      const current = map.get(key) || {
        endpoint,
        status: row.spotify.status,
        count: 0,
      }
      current.count += 1
      map.set(key, current)
    })
    return Array.from(map.values()).sort((a, b) => b.count - a.count).slice(0, 8)
  }, [spotifyRows])

  const columnMap = useMemo(() => new Map(TABLE_COLUMNS.map((col) => [col.key, col])), [])

  const tableFilteredRows = useMemo(() => {
    const search = tableSearch.trim().toLowerCase()
    const activeFilters = Object.entries(tableFilters).filter(([, value]) => value.trim())

    return rows.filter((row) => {
      if (tableUploadId !== 'all' && row.uploadId !== tableUploadId) return false

      if (search) {
        const haystack = `${row.requestPath} ${row.route} ${row.requestMethod} ${row.region} ${row.logCategory} ${
          row.spotify?.endpointGroup || ''
        } ${row.spotify?.endpoint || ''}`.toLowerCase()
        if (!haystack.includes(search)) return false
      }

      for (const [key, value] of activeFilters) {
        const column = columnMap.get(key)
        if (!column) continue
        const rawValue = column.getValue(row)
        const text = rawValue === null || rawValue === undefined ? '' : String(rawValue).toLowerCase()
        if (!text.includes(value.toLowerCase())) return false
      }

      return true
    })
  }, [rows, tableUploadId, tableSearch, tableFilters, columnMap])

  const sortedTableRows = useMemo(() => {
    if (!sortConfig) return tableFilteredRows
    const column = columnMap.get(sortConfig.key)
    if (!column) return tableFilteredRows
    const direction = sortConfig.direction === 'asc' ? 1 : -1

    return [...tableFilteredRows].sort((a, b) => {
      const aValue = column.getSortValue ? column.getSortValue(a) : column.getValue(a)
      const bValue = column.getSortValue ? column.getSortValue(b) : column.getValue(b)

      if (aValue === null || aValue === undefined) return 1
      if (bValue === null || bValue === undefined) return -1

      if (typeof aValue === 'number' && typeof bValue === 'number') {
        return direction * (aValue - bValue)
      }

      return direction * String(aValue).localeCompare(String(bValue))
    })
  }, [tableFilteredRows, sortConfig, columnMap])

  const totalPages = Math.max(1, Math.ceil(sortedTableRows.length / pageSize))

  useEffect(() => {
    setPage(1)
  }, [tableUploadId, tableSearch, tableFilters, pageSize])

  useEffect(() => {
    if (page > totalPages) setPage(totalPages)
  }, [page, totalPages])

  const pageStart = (page - 1) * pageSize
  const pageRows = sortedTableRows.slice(pageStart, pageStart + pageSize)
  const pageEnd = pageStart + pageRows.length

  const toggleSort = (key: string) => {
    setSortConfig((current) => {
      if (!current || current.key !== key) return { key, direction: 'asc' }
      if (current.direction === 'asc') return { key, direction: 'desc' }
      return null
    })
  }

  const sortIndicator = (key: string) => {
    if (!sortConfig || sortConfig.key !== key) return ''
    return sortConfig.direction === 'asc' ? '▲' : '▼'
  }

  const clearTableFilters = () => {
    setTableSearch('')
    setTableFilters({})
    setSortConfig(null)
    setPage(1)
  }

  const recordRows = useMemo(() => {
    const search = recordSearch.trim().toLowerCase()
    const filtered = rows.filter((row) => {
      if (recordUploadId !== 'all' && row.uploadId !== recordUploadId) return false
      if (!search) return true
      const haystack = `${row.requestPath} ${row.route} ${row.requestMethod} ${row.region} ${row.logCategory} ${
        row.spotify?.endpointGroup || ''
      } ${row.spotify?.endpoint || ''}`.toLowerCase()
      return haystack.includes(search)
    })

    const sorted = [...filtered].sort((a, b) => {
      const aValue = a.timestampMs ?? 0
      const bValue = b.timestampMs ?? 0
      return recordSort === 'asc' ? aValue - bValue : bValue - aValue
    })

    return sorted
  }, [rows, recordUploadId, recordSearch, recordSort])

  const activeRecord = recordRows[recordIndex] ?? null

  const recordFieldStats = useMemo(() => {
    const stats = new Map<string, FieldSummary & { counts?: Map<string, number>; sum?: number }>()
    const fieldDefs = RECORD_FIELDS.flatMap((section) => section.fields)

    fieldDefs.forEach((field) => {
      stats.set(field.key, {})
    })

    recordRows.forEach((row) => {
      fieldDefs.forEach((field) => {
        const value = field.getValue(row)
        if (value === null || value === undefined || value === '') return
        const summary = stats.get(field.key)
        if (!summary) return

        if (field.summarize === 'top') {
          const key = String(value)
          if (!summary.counts) summary.counts = new Map()
          summary.counts.set(key, (summary.counts.get(key) || 0) + 1)
        } else if (field.summarize === 'numeric') {
          const num = typeof value === 'number' ? value : Number(value)
          if (!Number.isFinite(num)) return
          summary.count = (summary.count || 0) + 1
          summary.sum = (summary.sum || 0) + num
          summary.min = summary.min === undefined ? num : Math.min(summary.min, num)
          summary.max = summary.max === undefined ? num : Math.max(summary.max, num)
        }
      })
    })

    fieldDefs.forEach((field) => {
      const summary = stats.get(field.key)
      if (!summary) return
      if (field.summarize === 'top' && summary.counts) {
        const entries = Array.from(summary.counts.entries()).sort((a, b) => b[1] - a[1])
        summary.unique = summary.counts.size
        summary.topValues = entries.slice(0, 3).map(([value, count]) => ({ value, count }))
        delete summary.counts
      }
      if (field.summarize === 'numeric' && summary.count) {
        summary.avg = summary.sum ? summary.sum / summary.count : undefined
        delete summary.sum
      }
    })

    return stats
  }, [recordRows])

  const recordStatusDistribution = useMemo(
    () => groupCount(recordRows, (row) => row.statusClass),
    [recordRows]
  )

  const recordMethodDistribution = useMemo(
    () => groupCount(recordRows, (row) => row.requestMethod),
    [recordRows]
  )

  useEffect(() => {
    setRecordIndex(0)
  }, [recordUploadId, recordSearch, recordSort])

  useEffect(() => {
    if (recordIndex >= recordRows.length) {
      setRecordIndex(Math.max(0, recordRows.length - 1))
    }
  }, [recordIndex, recordRows.length])

  const buildFieldTooltip = (field: FieldDef) => {
    const summary = recordFieldStats.get(field.key)
    const lines: string[] = [field.description]

    if (field.summarize === 'top' && summary?.topValues?.length) {
      lines.push(`Unique values: ${summary.unique ?? summary.topValues.length}`)
      lines.push(
        `Top values: ${summary.topValues
          .map((item) => `${item.value} (${item.count})`)
          .join(', ')}`
      )
    }

    if (field.summarize === 'numeric' && summary?.count) {
      const min = summary.min ?? null
      const max = summary.max ?? null
      const avg = summary.avg ?? null
      lines.push(`Min/Avg/Max: ${formatNumber(min)} / ${formatNumber(avg, 1)} / ${formatNumber(max)}`)
    }

    if (field.summarize === 'none') {
      lines.push('High-cardinality or verbose field; summary omitted.')
    }

    return lines.join('\n')
  }

  const parseUrlFile = (
    file: { name: string; url: string },
    index: number,
    count: number
  ) =>
    new Promise<UploadSummary>((resolve, reject) => {
      const collected: LogRow[] = []
      const uploadId = `${Date.now()}-${Math.random().toString(16).slice(2)}`
      let added = 0
      let skipped = 0
      let rowsParsed = 0
      let minTs: number | null = null
      let maxTs: number | null = null

      Papa.parse<Record<string, string>>(file.url, {
        download: true,
        header: true,
        skipEmptyLines: true,
        worker: true,
        chunk: (results: Papa.ParseResult<Record<string, string>>) => {
          results.data.forEach((raw: Record<string, string>) => {
            rowsParsed += 1
            const parsed = parseRow(raw, uploadId)
            if (!parsed) return
            const key = buildDedupeKey(raw, parsed)
            if (dedupeRef.current.has(key)) {
              skipped += 1
              return
            }
            dedupeRef.current.add(key)
            collected.push(parsed)
            added += 1
            if (parsed.timestampMs !== null) {
              minTs = minTs === null ? parsed.timestampMs : Math.min(minTs, parsed.timestampMs)
              maxTs = maxTs === null ? parsed.timestampMs : Math.max(maxTs, parsed.timestampMs)
            }
          })
          if (results.meta.cursor) {
            setProgress({
              fileName: file.name,
              loaded: results.meta.cursor,
              total: null,
              index,
              count,
            })
          }
        },
        complete: () => {
          setRows((current) => [...current, ...collected])
          const summary: UploadSummary = {
            id: uploadId,
            filename: file.name,
            label: labelFromFilename(file.name),
            rows: rowsParsed,
            added,
            skipped,
            minTs,
            maxTs,
          }
          resolve(summary)
        },
        error: (error: Error) => {
          reject(error)
        },
      })
    })

  const parseFile = (file: File, index: number, count: number) =>
    new Promise<UploadSummary>((resolve, reject) => {
      const collected: LogRow[] = []
      const uploadId = `${Date.now()}-${Math.random().toString(16).slice(2)}`
      let added = 0
      let skipped = 0
      let rowsParsed = 0
      let minTs: number | null = null
      let maxTs: number | null = null

      Papa.parse<Record<string, string>>(file, {
        header: true,
        skipEmptyLines: true,
        worker: true,
        chunk: (results: Papa.ParseResult<Record<string, string>>) => {
          results.data.forEach((raw: Record<string, string>) => {
            rowsParsed += 1
            const parsed = parseRow(raw, uploadId)
            if (!parsed) return
            const key = buildDedupeKey(raw, parsed)
            if (dedupeRef.current.has(key)) {
              skipped += 1
              return
            }
            dedupeRef.current.add(key)
            collected.push(parsed)
            added += 1
            if (parsed.timestampMs !== null) {
              minTs = minTs === null ? parsed.timestampMs : Math.min(minTs, parsed.timestampMs)
              maxTs = maxTs === null ? parsed.timestampMs : Math.max(maxTs, parsed.timestampMs)
            }
          })
          if (results.meta.cursor) {
            setProgress({
              fileName: file.name,
              loaded: results.meta.cursor,
              total: file.size,
              index,
              count,
            })
          }
        },
        complete: () => {
          setRows((current) => [...current, ...collected])
          const summary: UploadSummary = {
            id: uploadId,
            filename: file.name,
            label: labelFromFilename(file.name),
            rows: rowsParsed,
            added,
            skipped,
            minTs,
            maxTs,
          }
          resolve(summary)
        },
        error: (error: Error) => {
          reject(error)
        },
      })
    })

  const handleFiles = async (files: FileList | File[]) => {
    const list = Array.from(files)
    if (!list.length) return
    setError('')
    setIsParsing(true)

    for (let i = 0; i < list.length; i += 1) {
      const file = list[i]
      try {
        const summary = await parseFile(file, i + 1, list.length)
        setUploads((current) => [summary, ...current])
      } catch (err) {
        setError(`Failed to parse ${file.name}: ${String(err)}`)
      }
    }

    setIsParsing(false)
    setProgress(null)
  }

  const handleAutoImports = async () => {
    if (!AUTO_IMPORT_LIST.length) return
    if (autoImportRef.current) return
    autoImportRef.current = true
    setIsParsing(true)
    setError('')

    for (let i = 0; i < AUTO_IMPORT_LIST.length; i += 1) {
      const file = AUTO_IMPORT_LIST[i]
      try {
        const summary = await parseUrlFile(file, i + 1, AUTO_IMPORT_LIST.length)
        setUploads((current) => [summary, ...current])
      } catch (err) {
        setError(`Failed to auto-import ${file.name}: ${String(err)}`)
      }
    }

    setIsParsing(false)
    setProgress(null)
  }

  const resetAll = () => {
    dedupeRef.current = new Set()
    autoImportRef.current = false
    setRows([])
    setUploads([])
    setAutoRange(true)
    setFilters({
      start: '',
      end: '',
      categories: [],
      userAgents: [],
      methods: [],
      regions: [],
      statusClasses: [],
      vercelCache: [],
      routeQuery: '',
    })
    clearTableFilters()
    setTableUploadId('all')
    setRecordUploadId('all')
    setRecordSearch('')
    setRecordIndex(0)
  }

  const applyFullRange = () => {
    if (!timeExtent) return
    setAutoRange(true)
    setFilters((current) => ({
      ...current,
      start: toLocalInput(timeExtent.min),
      end: toLocalInput(timeExtent.max),
    }))
  }

  const recordUploadLabel = useMemo(() => {
    if (recordUploadId === 'all') return 'All uploads'
    return uploads.find((upload) => upload.id === recordUploadId)?.label || 'Selected upload'
  }, [recordUploadId, uploads])

  const recordJson = useMemo(() => {
    if (!activeRecord) return ''
    return JSON.stringify({ ...activeRecord, spotify: activeRecord.spotify ?? null }, null, 2)
  }, [activeRecord])

  return (
    <div className="app">
      <section className="hero">
        <div className="hero-card fade-in">
          <h1 className="hero-title">Flipper Spotify API Traffic Lab</h1>
          <p className="hero-subtitle">
            Import Vercel log exports, then explore request volume, Spotify API health, and cache
            behavior across time, routes, and regions. Upload multiple files and we’ll de-duplicate
            overlapping rows in memory.
          </p>
          <div className="hero-meta">
            <span className="badge">Client-side processing</span>
            <span className="badge">Multi-file support</span>
            <span className="badge">Deduped in memory</span>
          </div>
        </div>
        <div className="upload-card fade-in">
          <h2>Load log exports</h2>
          <div className="upload-actions">
            <label className="upload-button" htmlFor="csv-upload">
              Choose CSVs
            </label>
            <input
              id="csv-upload"
              type="file"
              accept=".csv,text/csv"
              multiple
              style={{ display: 'none' }}
              onChange={(event) => {
                const files = event.target.files
                if (files?.length) {
                  handleFiles(files)
                  event.currentTarget.value = ''
                }
              }}
            />
            <button className="secondary-button" type="button" onClick={resetAll}>
              Clear data
            </button>
          </div>
          <div className="upload-note">
            {uploads.length ? `${uploads.length} files loaded` : 'No file loaded yet.'}
          </div>
          {AUTO_IMPORT_LIST.length ? (
            <div className="upload-note">
              Auto-imports enabled: {AUTO_IMPORT_LIST.length} CSV file
              {AUTO_IMPORT_LIST.length === 1 ? '' : 's'} detected in /imports.
            </div>
          ) : (
            <div className="upload-note">
              Place CSVs in public/imports to auto-load them (restart dev server after adding).
            </div>
          )}
          {isParsing && progress ? (
            <div className="upload-note">
              Parsing {progress.fileName} ({progress.index}/{progress.count})…{' '}
              {progress.total
                ? `${formatNumber((progress.loaded / progress.total) * 100, 1)}%`
                : '…'}
            </div>
          ) : null}
          {error ? <div className="upload-note">{error}</div> : null}
        </div>
      </section>

      <div className="tab-bar">
        <button
          type="button"
          className={`tab-button ${activeTab === 'dashboard' ? 'active' : ''}`}
          onClick={() => setActiveTab('dashboard')}
        >
          Dashboard
        </button>
        <button
          type="button"
          className={`tab-button ${activeTab === 'table' ? 'active' : ''}`}
          onClick={() => setActiveTab('table')}
        >
          Table view
        </button>
        <button
          type="button"
          className={`tab-button ${activeTab === 'record' ? 'active' : ''}`}
          onClick={() => setActiveTab('record')}
        >
          Record view
        </button>
      </div>

      {activeTab === 'dashboard' ? (
        <>
          <section className="panel fade-in">
            <div className="panel-header">
              <h2 className="panel-title">Snapshot</h2>
              <span className="mono">{formatNumber(summary.total)} rows</span>
            </div>
            {rows.length === 0 ? (
              <div className="notice">Upload a CSV to populate the dashboard.</div>
            ) : (
              <div className="stats-grid">
                <div className="stat-card">
                  <span className="stat-label">Spotify events</span>
                  <span className="stat-value">{formatNumber(summary.spotifyCount)}</span>
                </div>
                <div className="stat-card">
                  <span className="stat-label">Unique request IDs</span>
                  <span className="stat-value">{formatNumber(summary.uniqueRequests)}</span>
                </div>
                <div className="stat-card">
                  <span className="stat-label">Unique sessions</span>
                  <span className="stat-value">{formatNumber(summary.uniqueSessions)}</span>
                </div>
                <div className="stat-card">
                  <span className="stat-label">Error rate</span>
                  <span className="stat-value">{formatPercent(summary.errorRate)}</span>
                </div>
                <div className="stat-card">
                  <span className="stat-label">Avg request duration</span>
                  <span className="stat-value">{formatDuration(summary.avgDuration)}</span>
                </div>
                <div className="stat-card">
                  <span className="stat-label">P95 request duration</span>
                  <span className="stat-value">{formatDuration(summary.p95Duration)}</span>
                </div>
                <div className="stat-card">
                  <span className="stat-label">Avg Spotify duration</span>
                  <span className="stat-value">{formatDuration(summary.avgSpotifyDuration)}</span>
                </div>
                <div className="stat-card">
                  <span className="stat-label">P95 Spotify duration</span>
                  <span className="stat-value">{formatDuration(summary.p95SpotifyDuration)}</span>
                </div>
              </div>
            )}
          </section>

          {uploads.length > 0 ? (
            <section className="panel fade-in">
              <div className="panel-header">
                <h2 className="panel-title">Uploads</h2>
                <span className="mono">{uploads.length} total</span>
              </div>
              <table className="table">
                <thead>
                  <tr>
                    <th>Label</th>
                    <th>Filename</th>
                    <th>Rows parsed</th>
                    <th>Added</th>
                    <th>Skipped</th>
                    <th>Time range</th>
                  </tr>
                </thead>
                <tbody>
                  {uploads.map((upload) => (
                    <tr key={upload.id}>
                      <td>{upload.label}</td>
                      <td>{upload.filename}</td>
                      <td>{formatNumber(upload.rows)}</td>
                      <td>{formatNumber(upload.added)}</td>
                      <td>{formatNumber(upload.skipped)}</td>
                      <td>{formatDateRange(upload.minTs, upload.maxTs)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ) : null}

          {rows.length > 0 ? (
            <section className="panel fade-in">
              <div className="panel-header">
                <h2 className="panel-title">Filters</h2>
                <div className="panel-actions">
                  <span className="mono">{formatNumber(filteredRows.length)} rows</span>
                  <button className="ghost-button" type="button" onClick={applyFullRange}>
                    Use full range
                  </button>
                </div>
              </div>
              <div className="filter-grid">
                <div className="filter-group">
                  <label>Start</label>
                  <input
                    className="filter-input"
                    type="datetime-local"
                    value={filters.start}
                    onChange={(event) => {
                      setAutoRange(false)
                      setFilters((current) => ({ ...current, start: event.target.value }))
                    }}
                  />
                </div>
                <div className="filter-group">
                  <label>End</label>
                  <input
                    className="filter-input"
                    type="datetime-local"
                    value={filters.end}
                    onChange={(event) => {
                      setAutoRange(false)
                      setFilters((current) => ({ ...current, end: event.target.value }))
                    }}
                  />
                </div>
                <div className="filter-group">
                  <label>Route, endpoint, or path contains</label>
                  <input
                    className="filter-input"
                    type="text"
                    value={filters.routeQuery}
                    placeholder="album, /artist, /v1/search"
                    onChange={(event) =>
                      setFilters((current) => ({ ...current, routeQuery: event.target.value }))
                    }
                  />
                </div>
              </div>
              <div className="filter-grid" style={{ marginTop: 16 }}>
                <PillGroup
                  label="Log category"
                  options={options.categories}
                  selected={filters.categories}
                  onChange={(next) => setFilters((current) => ({ ...current, categories: next }))}
                />
                <PillGroup
                  label="User agent"
                  options={options.userAgents}
                  selected={filters.userAgents}
                  onChange={(next) => setFilters((current) => ({ ...current, userAgents: next }))}
                />
                <PillGroup
                  label="Method"
                  options={options.methods}
                  selected={filters.methods}
                  onChange={(next) => setFilters((current) => ({ ...current, methods: next }))}
                />
                <PillGroup
                  label="Region"
                  options={options.regions}
                  selected={filters.regions}
                  onChange={(next) => setFilters((current) => ({ ...current, regions: next }))}
                />
                <PillGroup
                  label="Vercel cache"
                  options={options.vercelCache}
                  selected={filters.vercelCache}
                  onChange={(next) => setFilters((current) => ({ ...current, vercelCache: next }))}
                />
                <PillGroup
                  label="Status class"
                  options={STATUS_CLASSES}
                  selected={filters.statusClasses}
                  onChange={(next) => setFilters((current) => ({ ...current, statusClasses: next }))}
                />
              </div>
            </section>
          ) : null}

          {rows.length > 0 ? (
            <section className="charts-grid fade-in">
              <div className="chart-card">
                <p className="chart-title">Traffic over time</p>
                <div className="chart-wrap">
                  <ResponsiveContainer>
                    <LineChart data={timeSeries}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(18,41,56,0.12)" />
                      <XAxis dataKey="time" tickFormatter={formatShortTime} />
                      <YAxis />
                      <Tooltip labelFormatter={(value) => formatDateTime(Number(value))} />
                      <Legend />
                      <Line type="monotone" dataKey="total" stroke="#1f6f8b" strokeWidth={2} />
                      <Line type="monotone" dataKey="spotify" stroke="#f3a712" strokeWidth={2} />
                      <Line type="monotone" dataKey="errors" stroke="#c84b31" strokeWidth={2} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="chart-card">
                <p className="chart-title">Status class mix</p>
                <div className="chart-wrap">
                  <ResponsiveContainer>
                    <AreaChart data={statusDistribution}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(18,41,56,0.12)" />
                      <XAxis dataKey="key" />
                      <YAxis />
                      <Tooltip />
                      <Area type="monotone" dataKey="value" stroke="#1f6f8b" fill="#b7d8e2" />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="chart-card">
                <p className="chart-title">Top routes</p>
                <div className="chart-wrap">
                  <ResponsiveContainer>
                    <BarChart data={routeDistribution} layout="vertical" margin={{ left: 24 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(18,41,56,0.12)" />
                      <XAxis type="number" />
                      <YAxis type="category" dataKey="key" width={120} />
                      <Tooltip />
                      <Bar dataKey="value" fill="#1f6f8b" />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="chart-card">
                <p className="chart-title">User agents</p>
                <div className="chart-wrap">
                  <ResponsiveContainer>
                    <PieChart>
                      <Pie
                        data={userAgentDistribution}
                        dataKey="value"
                        nameKey="key"
                        innerRadius={40}
                        outerRadius={90}
                        fill="#1f6f8b"
                      />
                      <Tooltip />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="chart-card">
                <p className="chart-title">Regions</p>
                <div className="chart-wrap">
                  <ResponsiveContainer>
                    <BarChart data={regionDistribution}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(18,41,56,0.12)" />
                      <XAxis dataKey="key" />
                      <YAxis />
                      <Tooltip />
                      <Bar dataKey="value" fill="#2b9348" />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="chart-card">
                <p className="chart-title">Vercel cache</p>
                <div className="chart-wrap">
                  <ResponsiveContainer>
                    <BarChart data={cacheDistribution}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(18,41,56,0.12)" />
                      <XAxis dataKey="key" />
                      <YAxis />
                      <Tooltip />
                      <Bar dataKey="value" fill="#f3a712" />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="chart-card">
                <p className="chart-title">Spotify status codes</p>
                <div className="chart-wrap">
                  <ResponsiveContainer>
                    <BarChart data={spotifyStatusDistribution}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(18,41,56,0.12)" />
                      <XAxis dataKey="key" />
                      <YAxis />
                      <Tooltip />
                      <Bar dataKey="value" fill="#c84b31" />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="chart-card">
                <p className="chart-title">Spotify endpoint groups</p>
                <div className="chart-wrap">
                  <ResponsiveContainer>
                    <BarChart data={spotifyEndpointDistribution} layout="vertical" margin={{ left: 24 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(18,41,56,0.12)" />
                      <XAxis type="number" />
                      <YAxis type="category" dataKey="key" width={140} />
                      <Tooltip />
                      <Bar dataKey="value" fill="#1f6f8b" />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="chart-card">
                <p className="chart-title">Spotify purpose</p>
                <div className="chart-wrap">
                  <ResponsiveContainer>
                    <BarChart data={spotifyPurposeDistribution}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(18,41,56,0.12)" />
                      <XAxis dataKey="key" />
                      <YAxis />
                      <Tooltip />
                      <Bar dataKey="value" fill="#1f6f8b" />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="chart-card">
                <p className="chart-title">Request latency (ms)</p>
                <div className="chart-wrap">
                  <ResponsiveContainer>
                    <BarChart data={latencyBins}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(18,41,56,0.12)" />
                      <XAxis dataKey="key" />
                      <YAxis />
                      <Tooltip />
                      <Bar dataKey="value" fill="#1f6f8b" />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="chart-card">
                <p className="chart-title">Spotify latency (ms)</p>
                <div className="chart-wrap">
                  <ResponsiveContainer>
                    <BarChart data={spotifyLatencyBins}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(18,41,56,0.12)" />
                      <XAxis dataKey="key" />
                      <YAxis />
                      <Tooltip />
                      <Bar dataKey="value" fill="#f3a712" />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </section>
          ) : null}

          {rows.length > 0 ? (
            <section className="panel fade-in">
              <div className="panel-header">
                <h2 className="panel-title">Top Spotify error endpoints</h2>
                <span className="mono">{formatNumber(topSpotifyErrors.length)} groups</span>
              </div>
              {topSpotifyErrors.length === 0 ? (
                <div className="notice">No Spotify errors in the current filters.</div>
              ) : (
                <table className="table">
                  <thead>
                    <tr>
                      <th>Endpoint</th>
                      <th>Status</th>
                      <th>Count</th>
                    </tr>
                  </thead>
                  <tbody>
                    {topSpotifyErrors.map((row) => (
                      <tr key={`${row.endpoint}-${row.status}`}>
                        <td>{row.endpoint}</td>
                        <td>{row.status}</td>
                        <td>{formatNumber(row.count)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          ) : null}
        </>
      ) : null}

      {activeTab === 'table' ? (
        <section className="panel table-panel fade-in">
          <div className="panel-header">
            <h2 className="panel-title">Log table</h2>
            <span className="mono">{formatNumber(tableFilteredRows.length)} rows</span>
          </div>

          {rows.length === 0 ? (
            <div className="notice">Upload a CSV to view table rows.</div>
          ) : (
            <>
              <div className="table-controls">
                <div className="table-control">
                  <label>Upload</label>
                  <select
                    className="filter-input"
                    value={tableUploadId}
                    onChange={(event) => setTableUploadId(event.target.value)}
                  >
                    <option value="all">All uploads</option>
                    {uploads.map((upload) => (
                      <option key={upload.id} value={upload.id}>
                        {upload.label} — {upload.filename}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="table-control">
                  <label>Search</label>
                  <input
                    className="filter-input"
                    type="text"
                    value={tableSearch}
                    placeholder="route, endpoint, region, cache"
                    onChange={(event) => setTableSearch(event.target.value)}
                  />
                </div>
                <div className="table-control">
                  <label>Rows per page</label>
                  <select
                    className="filter-input"
                    value={pageSize}
                    onChange={(event) => setPageSize(Number(event.target.value))}
                  >
                    {TABLE_PAGE_SIZES.map((size) => (
                      <option key={size} value={size}>
                        {size}
                      </option>
                    ))}
                  </select>
                </div>
                <button className="ghost-button" type="button" onClick={clearTableFilters}>
                  Clear filters
                </button>
              </div>

              <div className="table-scroll">
                <table className="table table-compact">
                  <thead>
                    <tr>
                      {TABLE_COLUMNS.map((column) => (
                        <th key={column.key}>
                          <button
                            className="sort-button"
                            type="button"
                            onClick={() => toggleSort(column.key)}
                          >
                            <span>{column.label}</span>
                            <span className="sort-indicator">{sortIndicator(column.key)}</span>
                          </button>
                        </th>
                      ))}
                    </tr>
                    <tr>
                      {TABLE_COLUMNS.map((column) => (
                        <th key={`${column.key}-filter`}>
                          <input
                            className="table-filter"
                            type="text"
                            value={tableFilters[column.key] || ''}
                            placeholder="Filter"
                            onChange={(event) =>
                              setTableFilters((current) => ({
                                ...current,
                                [column.key]: event.target.value,
                              }))
                            }
                          />
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {pageRows.map((row, index) => (
                      <tr key={`${row.requestId}-${row.timestampMs}-${index}`}>
                        {TABLE_COLUMNS.map((column) => (
                          <td key={`${row.requestId}-${column.key}-${index}`}>
                            {column.getValue(row)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="table-footer">
                <span className="mono">
                  Showing {formatNumber(pageStart + 1)}–{formatNumber(pageEnd)} of{' '}
                  {formatNumber(sortedTableRows.length)}
                </span>
                <div className="pagination">
                  <button
                    className="ghost-button"
                    type="button"
                    onClick={() => setPage(1)}
                    disabled={page === 1}
                  >
                    First
                  </button>
                  <button
                    className="ghost-button"
                    type="button"
                    onClick={() => setPage(Math.max(1, page - 1))}
                    disabled={page === 1}
                  >
                    Prev
                  </button>
                  <span className="mono">
                    Page {page} / {totalPages}
                  </span>
                  <button
                    className="ghost-button"
                    type="button"
                    onClick={() => setPage(Math.min(totalPages, page + 1))}
                    disabled={page >= totalPages}
                  >
                    Next
                  </button>
                  <button
                    className="ghost-button"
                    type="button"
                    onClick={() => setPage(totalPages)}
                    disabled={page >= totalPages}
                  >
                    Last
                  </button>
                </div>
              </div>
            </>
          )}
        </section>
      ) : null}

      {activeTab === 'record' ? (
        <section className="panel record-panel fade-in">
          <div className="panel-header">
            <h2 className="panel-title">Record viewer</h2>
            <span className="mono">{recordUploadLabel}</span>
          </div>

          {rows.length === 0 ? (
            <div className="notice">Upload a CSV to explore records.</div>
          ) : (
            <>
              <div className="record-controls">
                <div className="record-control">
                  <label>Upload</label>
                  <select
                    className="filter-input"
                    value={recordUploadId}
                    onChange={(event) => setRecordUploadId(event.target.value)}
                  >
                    <option value="all">All uploads</option>
                    {uploads.map((upload) => (
                      <option key={upload.id} value={upload.id}>
                        {upload.label} — {upload.filename}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="record-control">
                  <label>Search</label>
                  <input
                    className="filter-input"
                    type="text"
                    value={recordSearch}
                    placeholder="route, endpoint, region"
                    onChange={(event) => setRecordSearch(event.target.value)}
                  />
                </div>
                <div className="record-control">
                  <label>Sort order</label>
                  <select
                    className="filter-input"
                    value={recordSort}
                    onChange={(event) => setRecordSort(event.target.value as 'asc' | 'desc')}
                  >
                    <option value="desc">Newest first</option>
                    <option value="asc">Oldest first</option>
                  </select>
                </div>
              </div>

              <div className="record-nav">
                <button
                  className="ghost-button"
                  type="button"
                  onClick={() => setRecordIndex(0)}
                  disabled={recordIndex === 0}
                >
                  First
                </button>
                <button
                  className="ghost-button"
                  type="button"
                  onClick={() => setRecordIndex((value) => Math.max(0, value - 1))}
                  disabled={recordIndex === 0}
                >
                  Prev
                </button>
                <span className="mono">
                  Record {recordIndex + 1} of {formatNumber(recordRows.length)}
                </span>
                <button
                  className="ghost-button"
                  type="button"
                  onClick={() => setRecordIndex((value) => Math.min(recordRows.length - 1, value + 1))}
                  disabled={recordIndex >= recordRows.length - 1}
                >
                  Next
                </button>
                <button
                  className="ghost-button"
                  type="button"
                  onClick={() => setRecordIndex(Math.max(0, recordRows.length - 1))}
                  disabled={recordIndex >= recordRows.length - 1}
                >
                  Last
                </button>
                <div className="record-jump">
                  <label>Jump to</label>
                  <input
                    className="filter-input"
                    type="number"
                    min={1}
                    max={recordRows.length}
                    value={recordRows.length ? recordIndex + 1 : 0}
                    onChange={(event) => {
                      const next = Number(event.target.value)
                      if (!Number.isFinite(next)) return
                      setRecordIndex(Math.min(Math.max(next - 1, 0), recordRows.length - 1))
                    }}
                  />
                </div>
              </div>

              <div className="record-grid">
                <div className="record-main">
                  {activeRecord ? (
                    RECORD_FIELDS.map((section) => (
                      <div key={section.title} className="record-section">
                        <h3>{section.title}</h3>
                        <div className="record-fields">
                          {section.fields.map((field) => {
                            const value = field.getValue(activeRecord)
                            const summary = recordFieldStats.get(field.key)
                            const summaryText =
                              field.summarize === 'top' && summary?.topValues?.length
                                ? `Top: ${summary.topValues
                                    .map((item) => `${item.value} (${item.count})`)
                                    .join(', ')}`
                                : field.summarize === 'numeric' && summary?.count
                                  ? `Avg ${formatNumber(summary.avg ?? null, 1)} · Min ${formatNumber(
                                      summary.min ?? null
                                    )} · Max ${formatNumber(summary.max ?? null)}`
                                  : '—'

                            return (
                              <div key={field.key} className="record-field">
                                <span className="field-label" data-tooltip={buildFieldTooltip(field)}>
                                  {field.label}
                                </span>
                                <span className="field-value mono">{formatValue(value)}</span>
                                <span className="field-meta">{summaryText}</span>
                              </div>
                            )
                          })}
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="notice">No record matches the current filters.</div>
                  )}
                </div>
                <div className="record-side">
                  <div className="record-card">
                    <h3>Record JSON</h3>
                    <pre className="record-json">{recordJson}</pre>
                  </div>
                  <div className="record-card">
                    <h3>Context charts</h3>
                    <div className="record-chart">
                      <p className="chart-title">Status classes</p>
                      <div className="chart-wrap">
                        <ResponsiveContainer>
                          <BarChart data={recordStatusDistribution}>
                            <CartesianGrid strokeDasharray="3 3" stroke="rgba(18,41,56,0.12)" />
                            <XAxis dataKey="key" />
                            <YAxis />
                            <Tooltip />
                            <Bar dataKey="value" fill="#1f6f8b" />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    </div>
                    <div className="record-chart">
                      <p className="chart-title">Methods</p>
                      <div className="chart-wrap">
                        <ResponsiveContainer>
                          <PieChart>
                            <Pie
                              data={recordMethodDistribution}
                              dataKey="value"
                              nameKey="key"
                              innerRadius={40}
                              outerRadius={80}
                              fill="#f3a712"
                            />
                            <Tooltip />
                          </PieChart>
                        </ResponsiveContainer>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </>
          )}
        </section>
      ) : null}
    </div>
  )
}

export default App
