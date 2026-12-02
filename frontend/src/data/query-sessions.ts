import type { EntryRow } from './types'
import { notifyStoreChange } from './store-events'

// 查询会话（已提交的查询）：
// 每次点击「查询」都会把当时实际命中的记录按 id 钉成一份快照，
// 浏览器返回 / 跨窗口变化 / 后续新增记录都不会改写这份清单。
// 未提交的查询框内容（草稿）单独保存在 WorkspaceState.draftFilters，
// 与已提交会话严格分开，且所有状态按模块 key 隔离。

export const SESSION_STORAGE_KEY = 'field-notebook:query-sessions'
export const WORKSPACE_STATE_KEY = 'field-notebook:workspace-state'

export type QueryReceipt = {
  kind: 'route-registered' | 'route-confirmed'
  requestId: string
  routeId: number
  routeNo: string
  startPoint: string
  at: string
  message?: string
}

export type QuerySession = {
  /** 原查询编号，例如 Q-SITE-0001，会写进路线登记的来源查询字段 */
  id: string
  moduleKey: string
  /** 本次实际提交的条件（已去除空白项） */
  filters: Record<string, string>
  /** 条件的人类可读摘要，例如「区域名称=北坡」 */
  summary: string
  createdAt: string
  submittedAt: string
  /** 当时实际查到的记录 id，顺序即查询结果顺序 */
  resultIds: number[]
  /** 当时结果的完整快照（含当时状态），导出旧清单用它 */
  snapshot: EntryRow[]
  /** 从这份清单发起的路线登记请求 */
  requestIds: string[]
  /** 路线登记回写到本查询的引用回执 */
  receipts: QueryReceipt[]
}

export type WorkspaceState = {
  /** 浏览器返回后应恢复为当前清单的已提交查询 */
  activeSessionId: string | null
  /** 查询框里尚未提交的内容（例如改成了「南坡」） */
  draftFilters: Record<string, string>
  updatedAt: string
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function nowIso(): string {
  return new Date().toISOString()
}

function readJsonMap<T>(key: string): Record<string, T[]> {
  if (typeof window === 'undefined' || !window.localStorage) return {}
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, T[]>
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function writeJsonMap<T>(key: string, map: Record<string, T[]>): void {
  if (typeof window === 'undefined' || !window.localStorage) return
  window.localStorage.setItem(key, JSON.stringify(map))
  notifyStoreChange(key)
}

function readWorkspaceMap(): Record<string, WorkspaceState> {
  if (typeof window === 'undefined' || !window.localStorage) return {}
  try {
    const raw = window.localStorage.getItem(WORKSPACE_STATE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, WorkspaceState>
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function writeWorkspaceMap(map: Record<string, WorkspaceState>): void {
  if (typeof window === 'undefined' || !window.localStorage) return
  window.localStorage.setItem(WORKSPACE_STATE_KEY, JSON.stringify(map))
  notifyStoreChange(WORKSPACE_STATE_KEY)
}

export function normalizeFilters(filters: Record<string, string> | undefined | null): Record<string, string> {
  const result: Record<string, string> = {}
  for (const [field, value] of Object.entries(filters ?? {})) {
    const text = String(value ?? '').trim()
    if (text) result[field] = text
  }
  return result
}

export function summarizeFilters(filters: Record<string, string>): string {
  const pairs = Object.entries(normalizeFilters(filters))
  if (!pairs.length) return '无条件（全部记录）'
  return pairs.map(([field, value]) => `${field}=${value}`).join('，')
}

function nextSessionId(moduleKey: string, sessions: QuerySession[]): string {
  const prefix = `Q-${moduleKey.toUpperCase()}-`
  let max = 0
  for (const session of sessions) {
    const match = session.id.match(/^Q-[A-Z0-9]+-(\d+)$/)
    if (match && session.id.startsWith(prefix)) {
      max = Math.max(max, Number(match[1]))
    }
  }
  return `${prefix}${String(max + 1).padStart(4, '0')}`
}

export function listQuerySessions(moduleKey: string): QuerySession[] {
  const map = readJsonMap<QuerySession>(SESSION_STORAGE_KEY)
  return [...(map[moduleKey] ?? [])].sort((a, b) => a.submittedAt.localeCompare(b.submittedAt))
}

export function getQuerySession(moduleKey: string, sessionId: string): QuerySession | null {
  return listQuerySessions(moduleKey).find((session) => session.id === sessionId) ?? null
}

/** 提交一次查询：钉住当时的结果集，生成带编号的查询会话。 */
export function createQuerySession(
  moduleKey: string,
  filters: Record<string, string>,
  matchedRows: EntryRow[],
): QuerySession {
  const map = readJsonMap<QuerySession>(SESSION_STORAGE_KEY)
  const sessions = map[moduleKey] ?? []
  const normalized = normalizeFilters(filters)
  const timestamp = nowIso()
  const session: QuerySession = {
    id: nextSessionId(moduleKey, sessions),
    moduleKey,
    filters: normalized,
    summary: summarizeFilters(normalized),
    createdAt: timestamp,
    submittedAt: timestamp,
    resultIds: matchedRows.map((row) => Number(row.id)),
    snapshot: clone(matchedRows),
    requestIds: [],
    receipts: [],
  }
  map[moduleKey] = [...sessions, session]
  writeJsonMap(SESSION_STORAGE_KEY, map)
  return clone(session)
}

export function updateQuerySession(
  moduleKey: string,
  sessionId: string,
  updater: (session: QuerySession) => QuerySession,
): QuerySession | null {
  const map = readJsonMap<QuerySession>(SESSION_STORAGE_KEY)
  const sessions = map[moduleKey] ?? []
  const index = sessions.findIndex((session) => session.id === sessionId)
  if (index < 0) return null
  const updated = updater(clone(sessions[index]))
  sessions[index] = updated
  map[moduleKey] = sessions
  writeJsonMap(SESSION_STORAGE_KEY, map)
  return clone(updated)
}

export function linkSessionRequest(moduleKey: string, sessionId: string, requestId: string): void {
  updateQuerySession(moduleKey, sessionId, (session) => {
    if (!session.requestIds.includes(requestId)) session.requestIds.push(requestId)
    return session
  })
}

export function appendSessionReceipt(
  moduleKey: string,
  sessionId: string,
  receipt: QueryReceipt,
): QuerySession | null {
  return updateQuerySession(moduleKey, sessionId, (session) => {
    const exists = session.receipts.some(
      (item) => item.kind === receipt.kind && item.routeId === receipt.routeId && item.requestId === receipt.requestId,
    )
    if (!exists) session.receipts.push(receipt)
    if (receipt.requestId && !session.requestIds.includes(receipt.requestId)) {
      session.requestIds.push(receipt.requestId)
    }
    return session
  })
}

export function loadWorkspaceState(moduleKey: string): WorkspaceState {
  const map = readWorkspaceMap()
  const state = map[moduleKey]
  return {
    activeSessionId: state?.activeSessionId ?? null,
    draftFilters: state?.draftFilters ?? {},
    updatedAt: state?.updatedAt ?? '',
  }
}

/** 合并保存某模块的工作台恢复状态；只传需要更新的字段。 */
export function saveWorkspaceState(
  moduleKey: string,
  patch: Partial<WorkspaceState>,
): WorkspaceState {
  const map = readWorkspaceMap()
  const current = map[moduleKey] ?? { activeSessionId: null, draftFilters: {}, updatedAt: '' }
  const next: WorkspaceState = {
    activeSessionId: patch.activeSessionId === undefined ? current.activeSessionId : patch.activeSessionId,
    draftFilters: patch.draftFilters === undefined ? current.draftFilters : clone(patch.draftFilters),
    updatedAt: nowIso(),
  }
  map[moduleKey] = next
  writeWorkspaceMap(map)
  return clone(next)
}

/**
 * 把钉住的快照与当前数据按稳定 id 对账：
 * 身份始终以记录 id 为准（同名 P8 绝不会被当成 P7），
 * 状态列展示当前最新状态，并标记与查询当时的差异。
 */
export type ReconciledRow = EntryRow & {
  __snapshotStatus: string
  __currentStatus: string
  __statusChanged: boolean
  __missing: boolean
}

export function reconcileSessionRows(session: QuerySession, liveRows: EntryRow[]): ReconciledRow[] {
  const liveById = new Map<number, EntryRow>()
  for (const row of liveRows) liveById.set(Number(row.id), row)
  return session.snapshot.map((snapshot) => {
    const id = Number(snapshot.id)
    const live = liveById.get(id)
    const snapshotStatus = String(snapshot.status ?? '')
    const currentStatus = live ? String(live.status ?? '') : snapshotStatus
    return {
      ...clone(snapshot),
      status: currentStatus,
      __snapshotStatus: snapshotStatus,
      __currentStatus: currentStatus,
      __statusChanged: Boolean(live) && currentStatus !== snapshotStatus,
      __missing: !live,
    }
  })
}
