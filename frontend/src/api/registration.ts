import { moduleMeta } from '@/data/modules'
import { listRowsFresh, saveRows } from '@/data/local-store'
import { validate as validateRoute } from '@/domain/route'
import {
  createRouteRequest,
  findRouteRequestByRouteId,
  getRouteRequest,
  updateRouteRequest,
  type RouteRegistrationRequest,
} from '@/data/registration-store'
import { appendSessionReceipt, getQuerySession, linkSessionRequest } from '@/data/query-sessions'
import type { ActionResult, EntryRow } from '@/data/types'

export type RegistrationOutcome = ActionResult & {
  requestId?: string
  routeId?: number
  routeNo?: string
  duplicated?: boolean
  sessionId?: string
}

function emptyRouteValues(): Record<string, string> {
  const meta = moduleMeta('route')
  return Object.fromEntries(meta.fields.map((field) => [field, '']))
}

function recordLabel(row: EntryRow): string {
  const code = String(row['路径编号'] ?? '').trim()
  if (code) return `路径编号 ${code}`
  const no = String(row['登记编号'] ?? '').trim()
  if (no) return `登记编号 ${no}`
  return `编号 ${Number(row.id)}`
}

/**
 * 从点位旧查询清单把一条仍有效的点位带入步行路线登记。
 * 身份只认行 id 与查询会话的结果集：同名记录不会互相顶替，
 * 已撤回的 P7 不能被带入；P9 不在那次清单里也无法从该清单带入。
 */
export function startRouteFromSite(
  sessionId: string | null,
  siteRowId: number,
): RegistrationOutcome & { request?: RouteRegistrationRequest } {
  const siteRows = listRowsFresh('site')
  const siteRow = siteRows.find((row) => Number(row.id) === Number(siteRowId))
  if (!siteRow) {
    return { ok: false, code: 'SITE_ROW_MISSING', message: `没有找到编号为 ${siteRowId} 的观察点位，无法带入路线登记` }
  }
  if (String(siteRow.status) === '已撤回') {
    return {
      ok: false,
      code: 'SOURCE_WITHDRAWN',
      currentStatus: '已撤回',
      message: `${recordLabel(siteRow)} 的观察点位已被撤回，不能作为步行路线起点；请改用同一份清单中仍有效的记录（例如 P8），或先重新查询核对。`,
    }
  }

  let session = null as ReturnType<typeof getQuerySession>
  if (sessionId) {
    session = getQuerySession('site', sessionId)
    if (!session) {
      return { ok: false, code: 'SESSION_MISSING', message: `原查询 ${sessionId} 已不存在，无法按该次清单带入点位` }
    }
    if (!session.resultIds.map(Number).includes(Number(siteRowId))) {
      return {
        ok: false,
        code: 'NOT_IN_QUERY_RESULT',
        message: `该点位不在查询 ${sessionId} 当时的结果清单内；历史清单只能带入当时已查到的点位，新点位请先重新查询核对。`,
      }
    }
  }

  const pathCode = String(siteRow['路径编号'] ?? '').trim() || `SITE-${Number(siteRow.id)}`
  const values = emptyRouteValues()
  values['起始点位'] = pathCode

  const request = createRouteRequest({
    values,
    source: session
      ? {
          moduleKey: 'site',
          sessionId: session.id,
          rowId: Number(siteRow.id),
          pathCode,
          pointName: String(siteRow['点位名称'] ?? ''),
        }
      : null,
    message: `已从查询 ${session?.id ?? '（未关联查询）'} 的清单带入实际起点 ${pathCode}`,
  })

  if (session) linkSessionRequest('site', session.id, request.id)

  return {
    ok: true,
    requestId: request.id,
    sessionId: session?.id,
    request,
    message: `已把实际起点 ${pathCode} 带入步行路线登记请求 ${request.id}${session ? `（原查询编号 ${session.id}）` : ''}，请补全终止点位与路段长度。`,
  }
}

/**
 * 提交（或重送）一次路线登记请求。
 * 同一个 requestId 只允许生成一条路线：重送返回已存在的路线，不新增。
 * 若起点来源点位已被撤回 / 缺失，则保留原稿并返回冲突，不写入路线。
 */
export function submitRouteRequest(
  requestId: string,
  rawValues: Record<string, string>,
): RegistrationOutcome {
  const request = getRouteRequest(requestId)
  if (!request) {
    return { ok: false, code: 'REQUEST_MISSING', requestId, message: `找不到登记请求 ${requestId}，原稿可能已被清除` }
  }

  const meta = moduleMeta('route')
  const values: Record<string, string> = { ...emptyRouteValues() }
  for (const field of meta.fields) {
    values[field] = String(rawValues[field] ?? request.values[field] ?? '').trim()
  }

  // 先把原稿落盘（终点、长度等），任何失败都不丢原稿。
  updateRouteRequest(requestId, (current) => {
    current.values = values
    current.error = null
    return current
  })

  // 幂等：该请求已经生成过路线，重送只回执同一条。
  if (request.routeId !== null) {
    const existing = listRowsFresh('route').find((row) => Number(row.id) === Number(request.routeId))
    if (existing) {
      return {
        ok: true,
        requestId,
        routeId: Number(existing.id),
        routeNo: String(existing['登记编号'] ?? ''),
        duplicated: true,
        sessionId: request.source?.sessionId,
        message: `登记请求 ${requestId} 已生成路线 ${String(existing['登记编号'] ?? `#${existing.id}`)}，重送不会重复创建。`,
      }
    }
  }

  const missing = ['起始点位', '终止点位', '路段长度'].filter((field) => !values[field])
  if (missing.length) {
    updateRouteRequest(requestId, (current) => {
      current.status = 'draft'
      current.error = `缺少必填字段：${missing.join('、')}`
      current.events.push({
        at: new Date().toISOString(),
        type: 'blocked',
        message: `提交未完成，缺少必填字段：${missing.join('、')}；原稿已保留`,
      })
      return current
    })
    return {
      ok: false,
      code: 'VALIDATION',
      requestId,
      message: `缺少必填字段：${missing.join('、')}。原稿的终点和长度已保留，可继续补全后提交。`,
    }
  }

  // 按稳定 id 核对来源点位的当前状态，并以当前实际路径编号作为起点。
  let actualStart = values['起始点位']
  const source = request.source
  if (source) {
    const sourceRow = listRowsFresh('site').find((row) => Number(row.id) === Number(source.rowId))
    if (!sourceRow) {
      updateRouteRequest(requestId, (current) => {
        current.status = 'blocked'
        current.error = `来源点位 ${source.pathCode || source.rowId} 已不存在`
        return current
      })
      return {
        ok: false,
        code: 'SOURCE_MISSING',
        requestId,
        sessionId: source.sessionId,
        message: `原清单带入的点位（行 ${source.rowId}）已不存在，登记暂不能确认；原稿已保留，可返回原查询重新核对后续办。`,
      }
    }
    if (String(sourceRow.status) === '已撤回') {
      updateRouteRequest(requestId, (current) => {
        current.status = 'blocked'
        current.error = `来源起点 ${source.pathCode || ''} 已撤回`
        current.events.push({
          at: new Date().toISOString(),
          type: 'blocked',
          message: `起点 ${source.pathCode} 当前为已撤回，登记不能确认；原稿保留`,
        })
        return current
      })
      return {
        ok: false,
        code: 'SOURCE_WITHDRAWN',
        currentStatus: '已撤回',
        requestId,
        sessionId: source.sessionId,
        message: `实际起点 ${String(sourceRow['路径编号'] ?? source.pathCode)} 已被撤回，这条路线登记暂不能确认；终点和长度原稿已保留，可从原查询改用有效点位后按同一次登记续办。`,
      }
    }
    actualStart = String(sourceRow['路径编号'] ?? '').trim() || source.pathCode
    values['起始点位'] = actualStart
  }

  const routeRows = listRowsFresh('route')
  const routeId = Math.max(0, ...routeRows.map((row) => Number(row.id) || 0)) + 1
  const routeNo = values['登记编号'] || `ROUT-${String(routeId).padStart(4, '0')}`
  const provenanceNote = request.source?.sessionId ? `来源查询编号：${request.source.sessionId}` : ''
  const requestNote = `登记请求：${request.id}`
  const noteParts = [values['附注'], provenanceNote, requestNote].filter((part) => part && part.trim())

  const entry: EntryRow = {
    id: routeId,
    ...Object.fromEntries(
      meta.fields.map((field) => [
        field,
        field === '登记编号' ? routeNo : field === '附注' ? noteParts.join('；') : values[field] ?? '',
      ]),
    ),
    status: meta.statuses[0],
    pending: true,
    abnormal: false,
    来源查询编号: request.source?.sessionId ?? '',
    登记请求编号: request.id,
    来源点位ID: request.source?.rowId ?? '',
    来源路径编号: request.source?.pathCode ?? '',
  }

  saveRows('route', [...routeRows, entry])

  updateRouteRequest(requestId, (current) => {
    current.status = 'submitted'
    current.routeId = routeId
    current.routeNo = routeNo
    current.values = values
    current.error = null
    current.events.push({
      at: new Date().toISOString(),
      type: 'submitted',
      message: `路线已写入：${routeNo}，实际起点 ${actualStart}${request.source?.sessionId ? `，关联原查询 ${request.source.sessionId}` : ''}`,
    })
    return current
  })

  if (request.source) linkSessionRequest('site', request.source.sessionId, request.id)

  return {
    ok: true,
    requestId,
    routeId,
    routeNo,
    sessionId: request.source?.sessionId,
    message: `步行路线已登记（${routeNo}），实际起点 ${actualStart}${request.source?.sessionId ? `，已关联原查询编号 ${request.source.sessionId}` : ''}；请执行「确认路线」完成确认。`,
  }
}

/**
 * 路线被「确认路线」流转到已确认后调用：
 * 把实际起点与原查询编号写成查询会话的引用回执，并把请求置为 confirmed。
 * 只追加回执，绝不改写旧查询钉住的清单快照。
 */
export function recordRouteConfirmationReceipt(routeRow: EntryRow): {
  requestId: string
  sessionId: string
  receiptAt: string
} | null {
  const requestId = String(routeRow['登记请求编号'] ?? '').trim()
  const sessionId = String(routeRow['来源查询编号'] ?? '').trim()
  const routeId = Number(routeRow.id)
  const receiptAt = new Date().toISOString()
  const routeNo = String(routeRow['登记编号'] ?? `ROUT-${String(routeId).padStart(4, '0')}`)
  const startPoint = String(routeRow['起始点位'] ?? '').trim()

  if (requestId) {
    const request = getRouteRequest(requestId) ?? findRouteRequestByRouteId(routeId)
    if (request) {
      updateRouteRequest(request.id, (current) => {
        current.status = 'confirmed'
        current.routeId = routeId
        current.routeNo = routeNo
        current.error = null
        current.events.push({
          at: receiptAt,
          type: 'confirmed',
          message: `路线 ${routeNo} 已确认，实际起点 ${startPoint || '—'}${sessionId ? `，回执写入查询 ${sessionId}` : ''}`,
        })
        return current
      })
    }
  }

  if (sessionId) {
    appendSessionReceipt('site', sessionId, {
      kind: 'route-confirmed',
      requestId: requestId || `route-${routeId}`,
      routeId,
      routeNo,
      startPoint,
      at: receiptAt,
      message: `路线 ${routeNo} 已确认：实际起点 ${startPoint || '—'}`,
    })
  }

  return requestId || sessionId ? { requestId, sessionId, receiptAt } : null
}
