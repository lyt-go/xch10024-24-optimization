import type { EntryRow } from './types'
import { notifyStoreChange } from './store-events'

// 步行路线登记请求（同一次登记的稳定载体）：
// 从点位旧清单带入 P8 时创建，原稿（终点、长度等）即时落盘；
// 发起页面关闭、另一个窗口凭同一请求打开时，仍能续办或确认。
// 重送以 requestId / routeId 幂等，同一次登记只产生一条路线。

export const ROUTE_REQUEST_STORAGE_KEY = 'field-notebook:route-requests-v1'

export type RouteRequestStatus = 'draft' | 'submitted' | 'confirmed' | 'blocked'

export type RouteRequestSource = {
  moduleKey: 'site'
  /** 原查询编号（北坡那次已提交查询） */
  sessionId: string
  /** 带入的点位记录稳定 id（P8 的行 id，绝不按名称匹配） */
  rowId: number
  /** 带入时的实际路径编号，例如 P8 */
  pathCode: string
  pointName: string
}

export type RouteRequestEvent = {
  at: string
  type: 'created' | 'draft-saved' | 'submitted' | 'confirmed' | 'blocked'
  message: string
}

export type RouteRegistrationRequest = {
  id: string
  kind: 'route'
  moduleKey: 'route'
  status: RouteRequestStatus
  /** 表单原稿（七个业务字段），关闭页面也保留终点与长度 */
  values: Record<string, string>
  source: RouteRequestSource | null
  /** 已生成的路线记录 id（幂等键） */
  routeId: number | null
  routeNo: string
  error: string | null
  createdAt: string
  updatedAt: string
  events: RouteRequestEvent[]
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function nowIso(): string {
  return new Date().toISOString()
}

export function listRouteRequests(): RouteRegistrationRequest[] {
  if (typeof window === 'undefined' || !window.localStorage) return []
  try {
    const raw = window.localStorage.getItem(ROUTE_REQUEST_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as RouteRegistrationRequest[]
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export function getRouteRequest(requestId: string): RouteRegistrationRequest | null {
  return listRouteRequests().find((request) => request.id === requestId) ?? null
}

function writeRouteRequests(requests: RouteRegistrationRequest[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return
  window.localStorage.setItem(ROUTE_REQUEST_STORAGE_KEY, JSON.stringify(requests))
  notifyStoreChange(ROUTE_REQUEST_STORAGE_KEY)
}

function nextRequestId(requests: RouteRegistrationRequest[]): string {
  const prefix = 'RR-ROUTE-'
  let max = 0
  for (const request of requests) {
    const match = request.id.match(/^RR-ROUTE-(\d+)$/)
    if (match) max = Math.max(max, Number(match[1]))
  }
  return `${prefix}${String(max + 1).padStart(4, '0')}`
}

export function createRouteRequest(input: {
  values: Record<string, string>
  source: RouteRequestSource | null
  message?: string
}): RouteRegistrationRequest {
  const requests = listRouteRequests()
  const timestamp = nowIso()
  const request: RouteRegistrationRequest = {
    id: nextRequestId(requests),
    kind: 'route',
    moduleKey: 'route',
    status: 'draft',
    values: clone(input.values),
    source: input.source ? clone(input.source) : null,
    routeId: null,
    routeNo: '',
    error: null,
    createdAt: timestamp,
    updatedAt: timestamp,
    events: [
      {
        at: timestamp,
        type: 'created',
        message: input.message ?? '登记请求已创建，原稿已保留',
      },
    ],
  }
  writeRouteRequests([...requests, request])
  return clone(request)
}

export function updateRouteRequest(
  requestId: string,
  updater: (request: RouteRegistrationRequest) => RouteRegistrationRequest,
): RouteRegistrationRequest | null {
  const requests = listRouteRequests()
  const index = requests.findIndex((request) => request.id === requestId)
  if (index < 0) return null
  const updated = updater(clone(requests[index]))
  updated.updatedAt = nowIso()
  requests[index] = updated
  writeRouteRequests(requests)
  return clone(updated)
}

/** 只保存表单原稿（输入即落盘），不改变生命周期状态。 */
export function saveRouteRequestDraft(
  requestId: string,
  values: Record<string, string>,
): RouteRegistrationRequest | null {
  return updateRouteRequest(requestId, (request) => {
    request.values = clone(values)
    if (request.status === 'blocked') request.status = 'draft'
    request.error = null
    return request
  })
}

export function findRouteRequestByRouteId(routeId: number): RouteRegistrationRequest | null {
  return listRouteRequests().find((request) => Number(request.routeId) === Number(routeId)) ?? null
}

/** 路线记录上携带的来源信息（写进 EntryRow 的附加字段）。 */
export type RouteProvenance = {
  来源查询编号: string
  登记请求编号: string
  来源点位ID: number | string
  来源路径编号: string
}

export function provenanceOf(row: EntryRow): Partial<RouteProvenance> {
  return {
    来源查询编号: String(row['来源查询编号'] ?? ''),
    登记请求编号: String(row['登记请求编号'] ?? ''),
    来源点位ID: (row['来源点位ID'] as number | string | undefined) ?? '',
    来源路径编号: String(row['来源路径编号'] ?? ''),
  }
}
