import { MODULE_BY_KEY } from '@/data/modules'
import { allRows, listRows, listRowsFresh, resetRows, saveRows } from '@/data/local-store'
import type { ActionResult, EntryRow, ModuleMeta, OverviewResult, PageResult } from '@/data/types'
import { domainFor } from '@/domain'
import { recordRouteConfirmationReceipt } from './registration'
import type { QuerySession } from '@/data/query-sessions'

// 会写进数据的「往回走」动作：命中就把这条记录标成异常态，看板上能一眼看出来。
const NEGATIVE_ACTIONS = ['撤回', '撤销', '作废', '拒绝', '驳回', '停用', '忽略', '下线', '回滚']

export function moduleMeta(key: string): ModuleMeta {
  const meta = MODULE_BY_KEY.get(key)
  if (!meta) {
    throw new Error(`没有登记名为 ${key} 的业务模块`)
  }
  return meta
}

export function filterRows(rows: EntryRow[], filters: Record<string, string>): EntryRow[] {
  const pairs = Object.entries(filters).filter(([, value]) => value.trim() !== '')
  if (pairs.length === 0) {
    return rows
  }
  return rows.filter((row) =>
    pairs.every(([field, value]) => String(row[field] ?? '').includes(value.trim())),
  )
}

export function listEntries(key: string, filters: Record<string, string> = {}): PageResult {
  const matched = filterRows(listRowsFresh(key), filters)
  return { items: matched, total: matched.length, page: 1, size: matched.length }
}

export function createEntry(key: string, values: Record<string, string>): ActionResult {
  const meta = moduleMeta(key)
  const missing = domainFor(key).validate(values)
  if (missing.length) {
    return { ok: false, message: `缺少必填字段：${missing.join('、')}` }
  }
  const rows = listRowsFresh(key)
  const id = Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
  const entry: EntryRow = {
    id,
    ...Object.fromEntries(meta.fields.map((field) => [field, values[field]?.trim() ?? ''])),
    status: meta.statuses[0],
    pending: true,
    abnormal: false,
  }
  saveRows(key, [...rows, entry])
  return { ok: true, message: `${meta.entity}已登记` }
}

function recordLabel(meta: ModuleMeta, row: EntryRow): string {
  const codeField = meta.key === 'site' || meta.key === 'route' ? '路径编号' : ''
  if (codeField && String(row[codeField] ?? '').trim()) {
    return `${codeField} ${String(row[codeField]).trim()}`
  }
  if (String(row['登记编号'] ?? '').trim()) {
    return `登记编号 ${String(row['登记编号']).trim()}`
  }
  const firstName = meta.fields[0]
  if (firstName && String(row[firstName] ?? '').trim()) {
    return String(row[firstName]).trim()
  }
  return `编号 ${Number(row.id)}`
}

export function runAction(key: string, id: number, action: string): ActionResult {
  const meta = moduleMeta(key)
  const target = domainFor(key).actionTarget(action)
  if (!target) {
    return { ok: false, message: `${meta.entity}没有登记「${action}」这个动作` }
  }
  // 动作执行前一律重读最新数据：其他窗口可能已经撤回/确认过这条记录。
  const rows = listRowsFresh(key)
  const index = rows.findIndex((row) => Number(row.id) === id)
  if (index < 0) {
    return { ok: false, code: 'ROW_MISSING', message: `没有找到编号为 ${id} 的${meta.entity}，请重新查询后再操作` }
  }
  const current = rows[index]
  const label = recordLabel(meta, current)

  // 状态冲突防护：已撤回的记录不允许被「确认」类动作重新激活。
  if (String(current.status) === '已撤回' && target !== '已撤回') {
    return {
      ok: false,
      code: 'RECORD_WITHDRAWN',
      currentStatus: '已撤回',
      message: `${meta.entity}「${label}」当前状态为「已撤回」（可能已在另一个窗口撤回），原操作「${action}」已不可用，不会把它重新确认；请重新查询核对，或改用清单中仍有效的其他记录。`,
    }
  }

  // 幂等：记录已经处于目标状态时不重复写、不产生副作用。
  if (String(current.status) === target) {
    return { ok: true, message: `${meta.entity}「${label}」已是「${target}」状态，无需重复执行「${action}」` }
  }

  const hold = meta.hold
  if (hold && action === hold.action) {
    const link = current[hold.match_field]
    if (!link || listRows(hold.source).some(row => row[hold.match_field] === link && row.status === hold.source_status)) {
      return { ok: false, message: hold.message }
    }
  }
  const lastStatus = meta.statuses[meta.statuses.length - 1]
  const updated: EntryRow = {
    ...current,
    status: target,
    pending: target !== lastStatus && target !== '已确认',
    abnormal: NEGATIVE_ACTIONS.some((verb) => action.startsWith(verb)),
  }
  const next = [...rows]
  next[index] = updated
  saveRows(key, next)

  // 步行路线确认成功后，把实际起点与原查询编号回执到来源查询会话。
  let receiptNote = ''
  if (key === 'route' && target === '已确认') {
    const receipt = recordRouteConfirmationReceipt(updated)
    if (receipt?.sessionId) {
      receiptNote = `；引用回执已写入原查询 ${receipt.sessionId}`
    }
  }

  return { ok: true, message: `${meta.entity}「${label}」已${action}，当前状态「${target}」${receiptNote}` }
}

export function resetModule(key: string): PageResult {
  resetRows(key)
  return listEntries(key)
}

function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value)
  if (/^[=+@-]/.test(text)) text = `'${text}`
  return `"${text.replace(/"/g, '""')}"`
}

export function exportEntries(
  key: string,
  filters: Record<string, string> = {},
): { filename: string; content: string } {
  const meta = moduleMeta(key)
  const header = ['id', ...meta.fields, 'status']
  const lines = [header.map(csvCell).join(',')]
  for (const row of filterRows(listRowsFresh(key), filters)) {
    lines.push([row.id, ...meta.fields.map((field) => row[field] ?? ''), row.status].map(csvCell).join(','))
  }
  return { filename: `${meta.key}.csv`, content: `\uFEFF${lines.join('\n')}` }
}

/**
 * \u5BFC\u51FA\u67D0\u6B21\u5DF2\u63D0\u4EA4\u67E5\u8BE2\u9489\u4F4F\u7684\u6E05\u5355\uFF1A
 * \u884C\u96C6\u5408\u4E0E\u72B6\u6001\u90FD\u6CBF\u7528\u67E5\u8BE2\u5F53\u65F6\u7684\u5FEB\u7167\uFF08P7\u3001P8 \u53CA\u5F53\u65F6\u72B6\u6001\uFF09\uFF0C
 * \u4E0D\u53D7\u4E4B\u540E\u64A4\u56DE\u3001\u65B0\u589E P9 \u6216\u8DEF\u7EBF\u786E\u8BA4\u5F71\u54CD\u3002
 */
export function exportQuerySession(session: QuerySession): { filename: string; content: string } {
  const meta = moduleMeta(session.moduleKey)
  const header = ['id', ...meta.fields, 'status']
  const lines = [header.map(csvCell).join(',')]
  for (const row of session.snapshot) {
    lines.push([row.id, ...meta.fields.map((field) => row[field] ?? ''), row.status].map(csvCell).join(','))
  }
  return { filename: `${meta.key}-${session.id}.csv`, content: `\uFEFF${lines.join('\n')}` }
}

function triggerDownload(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
}

export function downloadEntries(key: string, filters: Record<string, string> = {}): void {
  const { filename, content } = exportEntries(key, filters)
  triggerDownload(filename, content)
}

export function downloadQuerySession(session: QuerySession): void {
  const { filename, content } = exportQuerySession(session)
  triggerDownload(filename, content)
}

export function loadOverview(): OverviewResult {
  const rows = allRows()
  const modules = [...MODULE_BY_KEY.values()].map((meta) => {
    const entries = rows[meta.key] ?? []
    return {
      name: meta.name,
      created: entries.length,
      pending: entries.filter((row) => row.pending).length,
      abnormal: entries.filter((row) => row.abnormal).length,
    }
  })
  const cards = [
    { label: '业务模块', value: modules.length },
    { label: '登记总量', value: modules.reduce((sum, item) => sum + item.created, 0) },
    { label: '待处理', value: modules.reduce((sum, item) => sum + item.pending, 0) },
    { label: '异常量', value: modules.reduce((sum, item) => sum + item.abnormal, 0) },
  ]
  return { cards, modules }
}
