<template>
  <section class="page" :data-module="meta.key">
    <header class="page-head">
      <div>
        <h2>{{ meta.name }}</h2>
        <p class="page-desc">{{ meta.desc }}</p>
      </div>
      <div class="page-actions">
        <button class="btn primary" data-testid="open-create" type="button" @click="openCreate">
          登记{{ meta.entity }}
        </button>
        <button class="btn" data-testid="export" type="button" @click="exportRows">
          导出{{ meta.name }}清单
        </button>
      </div>
    </header>

    <div class="stat-row">
      <article v-for="item in stats" :key="item.label" class="stat-card">
        <span class="stat-label">{{ item.label }}</span>
        <strong class="stat-value">{{ item.value }}</strong>
      </article>
    </div>

    <p class="status-legend">
      <span v-for="item in statusSummary" :key="item.status" class="legend-item">
        {{ item.status }}：{{ item.count }}
      </span>
    </p>

    <!-- 已提交查询的恢复条：与查询框里未提交的草稿严格区分 -->
    <section
      v-if="activeSession"
      class="session-bar"
      data-testid="query-session-bar"
      :data-session-id="activeSession.id"
    >
      <div class="session-head">
        <span class="session-tag">已提交查询</span>
        <strong class="session-id" data-testid="active-query-id">{{ activeSession.id }}</strong>
        <span class="session-filters" data-testid="active-query-filters">条件：{{ activeSession.summary }}</span>
        <span class="session-time">提交于 {{ formatTime(activeSession.submittedAt) }}</span>
      </div>
      <div class="session-result" data-testid="active-query-result">
        清单固定为当时实际查到的 {{ activeSession.resultIds.length }} 条：
        <span
          v-for="snapshotRow in activeSession.snapshot"
          :key="`chip-${snapshotRow.id}`"
          class="code-chip"
          :data-testid="`session-code-${snapshotRow.id}`"
          :data-code="rowCode(snapshotRow)"
        >
          {{ rowCode(snapshotRow) }}
        </span>
      </div>
      <p v-if="draftDirty" class="session-draft-notice" data-testid="draft-pending-notice">
        查询框中还有<strong>未提交</strong>条件「{{ draftSummary }}」，尚未生效；当前表格仍是已提交的
        {{ activeSession.id }}（{{ activeSession.summary }}）那次结果。点击「查询」才会按新条件重新检索。
      </p>
      <p v-if="conflictCount > 0" class="session-conflict" data-testid="session-conflict-notice">
        对账发现 {{ conflictCount }} 条清单记录在其他窗口已变更（如被撤回）。下表「当前状态」为最新状态；
        对已撤回记录执行确认会被拒绝，不会把它重新确认，也不会按名称错认成其他编号。
      </p>
      <p v-if="errorMessage" class="error-text session-message" data-testid="error-message">{{ errorMessage }}</p>
      <p v-else-if="infoMessage" class="info-text session-message" data-testid="action-message">{{ infoMessage }}</p>
      <div class="session-actions">
        <button class="btn" type="button" data-testid="reopen-active-session" @click="reopenSession(activeSession.id)">
          按此清单复查
        </button>
        <button class="btn primary" type="button" data-testid="export-active-session" @click="exportActiveSession">
          导出当时清单（含当时状态）
        </button>
      </div>
    </section>

    <form class="filter-bar" @submit.prevent="submitQuery">
      <label v-for="field in filterFields" :key="field" class="filter-item">
        <span>{{ field }}</span>
        <input
          v-model="draftFilters[field]"
          :data-testid="`filter-${field}`"
          :placeholder="`按${field}检索（回车或点查询提交）`"
          @input="persistDraft"
        />
      </label>
      <button class="btn primary" data-testid="query" type="submit">查询</button>
      <button class="btn ghost" data-testid="reset" type="button" @click="resetFilters">重置条件</button>
    </form>

    <p v-if="!activeSession && errorMessage" class="error-text" data-testid="error-message">{{ errorMessage }}</p>
    <p v-if="!activeSession && infoMessage" class="info-text" data-testid="action-message">{{ infoMessage }}</p>

    <!-- 本模块自己的查询历史：模块间完全隔离，步行路线的检索历史不会出现在点位页 -->
    <section v-if="sessions.length" class="history-panel" data-testid="query-history">
      <h3 class="panel-title">{{ meta.name }}查询历史（仅本模块，按原查询编号复查）</h3>
      <ul class="history-list">
        <li
          v-for="session in sessions"
          :key="session.id"
          class="history-item"
          :class="{ active: activeSession?.id === session.id }"
          :data-testid="`query-history-item-${session.id}`"
        >
          <button
            class="link history-reopen"
            type="button"
            :data-testid="`reopen-session-${session.id}`"
            @click="reopenSession(session.id)"
          >
            <strong>{{ session.id }}</strong>
            <span>{{ session.summary }} · {{ session.resultIds.length }} 条 · {{ formatTime(session.submittedAt) }}</span>
          </button>
          <button
            class="btn ghost small"
            type="button"
            :data-testid="`export-session-${session.id}`"
            @click="exportSession(session.id)"
          >
            导出
          </button>
        </li>
      </ul>
    </section>

    <!-- 步行路线：跨窗口同请求续办 / 确认面板 -->
    <section
      v-if="meta.key === 'route' && routeRequests.length"
      class="request-panel"
      data-testid="route-request-list"
    >
      <h3 class="panel-title">步行路线登记请求（同一请求可跨窗口续办，重送只生成一条路线）</h3>
      <article
        v-for="request in routeRequests"
        :key="request.id"
        class="request-card"
        :data-testid="`route-request-card-${request.id}`"
        :data-status="request.status"
      >
        <div class="request-meta">
          <div class="request-line">
            <strong data-testid="route-request-id">{{ request.id }}</strong>
            <span class="request-status" :data-status="request.status">{{ requestStatusText(request.status) }}</span>
            <span v-if="request.source" class="request-source" data-testid="route-source-query">
              来源查询编号：{{ request.source.sessionId }} · 实际起点 {{ routeStartOf(request) }}
            </span>
          </div>
          <div class="request-draft">
            原稿保留：起始 {{ request.values['起始点位'] || '—' }} ／ 终止 {{ request.values['终止点位'] || '—' }}
            ／ 长度 {{ request.values['路段长度'] || '—' }}
            <span v-if="request.routeNo">／ 路线编号 {{ request.routeNo }}</span>
          </div>
          <p v-if="request.error" class="error-text">{{ request.error }}</p>
        </div>
        <div class="page-actions">
          <button
            class="btn"
            type="button"
            :data-testid="`resume-request-${request.id}`"
            @click="openResumeRequest(request.id)"
          >
            {{ request.routeId ? '查看/补改原稿' : '继续填写并提交' }}
          </button>
          <button
            v-if="request.routeId && request.status !== 'confirmed'"
            class="btn primary"
            type="button"
            :data-testid="`confirm-request-${request.id}`"
            @click="confirmRequestRoute(request)"
          >
            确认路线
          </button>
          <span v-if="request.status === 'confirmed'" class="confirmed-note" data-testid="request-confirmed">
            已确认：{{ request.routeNo }}，起点 {{ routeStartOf(request) }}，回执已写回来源查询
          </span>
        </div>
      </article>
    </section>

    <!-- 观察点位：当前旧查询关联的路线登记与引用回执 -->
    <section
      v-if="meta.key === 'site' && linkedRequests.length"
      class="receipt-panel"
      data-testid="query-receipts"
    >
      <h3 class="panel-title">本查询关联的步行路线登记与引用回执（北坡清单本身不会被确认结果改写）</h3>
      <article
        v-for="request in linkedRequests"
        :key="request.id"
        class="receipt-card"
        :data-testid="`receipt-${request.id}`"
      >
        <div class="request-meta">
          <div class="request-line">
            <strong>{{ request.id }}</strong>
            <span class="request-status" :data-status="request.status">{{ requestStatusText(request.status) }}</span>
            <span v-if="request.routeNo">路线编号 {{ request.routeNo }}</span>
            <span>实际起点 {{ routeStartOf(request) }}</span>
          </div>
          <div class="request-draft">
            原稿：终点 {{ request.values['终止点位'] || '—' }} ／ 长度 {{ request.values['路段长度'] || '—' }}
          </div>
          <div
            v-if="receiptForRequest(request.id)"
            class="receipt-line"
            data-testid="route-receipt"
          >
            引用回执：路线 {{ receiptForRequest(request.id)?.routeNo }} 已确认，写入实际起点
            {{ receiptForRequest(request.id)?.startPoint }}（{{ formatTime(receiptForRequest(request.id)?.at ?? '') }}）
          </div>
        </div>
        <div class="page-actions">
          <button
            v-if="request.status !== 'confirmed'"
            class="btn primary"
            type="button"
            :data-testid="`continue-route-request-${request.id}`"
            @click="continueToRoute(request.id)"
          >
            返回步行路线按同一次登记续办
          </button>
          <span v-else class="confirmed-note">登记已闭环，无需重复提交</span>
        </div>
      </article>
    </section>

    <div class="table-scroll"><table class="data-table">
      <thead>
        <tr>
          <th v-for="column in meta.fields" :key="column">{{ column }}</th>
          <th>当前状态</th>
          <th>可执行动作</th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="row in rows"
          :key="String(row.id)"
          :data-testid="`row-${row.id}`"
          :data-status="String(row.status)"
          :data-selected="selectedRowId === Number(row.id)"
          :class="{ 'row-selected': selectedRowId === Number(row.id), 'row-withdrawn': String(row.status) === '已撤回' }"
          @click="selectRow(row)"
        >
          <td v-for="column in meta.fields" :key="column">{{ row[column] ?? '—' }}</td>
          <td>
            {{ row.status }}
            <span
              v-if="row.__statusChanged"
              class="status-change"
              :data-testid="`status-changed-${row.id}`"
            >
              （查询当时为「{{ row.__snapshotStatus }}」，已在其他窗口变更）
            </span>
            <span
              v-if="String(row.status) === '已撤回'"
              class="status-withdrawn-tag"
              :data-testid="`withdrawn-tag-${row.id}`"
            >
              已撤回 · 原确认选项不可用
            </span>
          </td>
          <td class="row-actions">
            <button
              v-for="action in meta.actions"
              :key="action"
              class="link"
              type="button"
              :data-testid="`action-${row.id}-${action}`"
              @click.stop="runAction(action, row)"
            >
              {{ action }}
            </button>
            <button
              v-if="meta.key === 'site'"
              class="link carry-link"
              type="button"
              :data-testid="`carry-to-route-${row.id}`"
              @click.stop="carryToRoute(row)"
            >
              带入步行路线
            </button>
          </td>
        </tr>
        <tr v-if="!rows.length">
          <td :colspan="meta.fields.length + 2" class="empty-state">
            暂无{{ meta.name }}数据，可先登记{{ meta.entity }}
          </td>
        </tr>
      </tbody>
    </table></div>

    <div v-if="showCreate" class="modal-backdrop" data-testid="create-modal">
      <form class="modal" @submit.prevent="submitCreate">
        <h3>登记{{ meta.entity }}</h3>
        <p v-if="resumeRequest" class="modal-resume-note" data-testid="modal-resume-note">
          正在续办登记请求 <strong data-testid="modal-resume-request-id">{{ resumeRequest.id }}</strong>
          <template v-if="resumeRequest.source">
            （来源查询编号 <strong>{{ resumeRequest.source.sessionId }}</strong>，起点 {{ resumeRequest.source.pathCode }}）
          </template>
          ；原稿终点和长度已保留，提交按同一次登记幂等处理。
        </p>
        <label v-for="field in meta.fields" :key="field" class="create-field">
          <span>{{ field }}</span>
          <input v-model="createValues[field]" :data-testid="`create-${field}`" :required="meta.fields.slice(0, 3).includes(field)" />
        </label>
        <p v-if="errorMessage" class="error-text" data-testid="modal-error">{{ errorMessage }}</p>
        <div class="page-actions">
          <button class="btn" type="button" @click="showCreate = false">取消</button>
          <button class="btn primary" data-testid="submit-create" type="submit" :disabled="creating">
            {{ creating ? '提交中…' : '确认登记' }}
          </button>
        </div>
      </form>
    </div>

    <footer class="page-foot">
      <span>共 {{ total }} 条{{ meta.name }}记录<span v-if="activeSession">（{{ activeSession.id }} 钉住的当时结果）</span></span>
      <span v-if="errorMessage && activeSession" class="error-text">{{ errorMessage }}</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import {
  createEntry,
  downloadEntries,
  downloadQuerySession,
  listEntries,
  moduleMeta,
  runAction as applyAction,
} from '@/api/local-service'
import { startRouteFromSite, submitRouteRequest } from '@/api/registration'
import { listRowsFresh, storageKey } from '@/data/local-store'
import {
  createQuerySession,
  getQuerySession,
  listQuerySessions,
  loadWorkspaceState,
  reconcileSessionRows,
  saveWorkspaceState,
  summarizeFilters,
  SESSION_STORAGE_KEY,
  WORKSPACE_STATE_KEY,
  type QuerySession,
  type ReconciledRow,
} from '@/data/query-sessions'
import {
  getRouteRequest,
  listRouteRequests,
  saveRouteRequestDraft,
  ROUTE_REQUEST_STORAGE_KEY,
  type RouteRegistrationRequest,
} from '@/data/registration-store'
import { onStoreChange } from '@/data/store-events'
import type { EntryRow } from '@/data/types'

const props = defineProps<{ moduleKey: string }>()
const route = useRoute()
const router = useRouter()
const meta = moduleMeta(props.moduleKey)
const filterFields = meta.fields.slice(0, 3)

type TableRow = EntryRow & Partial<ReconciledRow>

const emptyDraft = (): Record<string, string> => Object.fromEntries(filterFields.map((field) => [field, '']))
const emptyCreateValues = (): Record<string, string> =>
  Object.fromEntries(meta.fields.map((field) => [field, '']))

const rows = ref<TableRow[]>([])
const total = ref(0)
const errorMessage = ref('')
const infoMessage = ref('')
const draftFilters = ref<Record<string, string>>(emptyDraft())
const activeSession = ref<QuerySession | null>(null)
const sessions = ref<QuerySession[]>([])
const routeRequests = ref<RouteRegistrationRequest[]>([])
const showCreate = ref(false)
const creating = ref(false)
const createValues = ref<Record<string, string>>(emptyCreateValues())
const resumeRequestId = ref<string | null>(null)
const selectedRowId = ref<number | null>(null)

let requestNumber = 0
let unsubscribeStore: (() => void) | null = null

const stats = computed(() => [
  { label: meta.metrics[0], value: total.value },
  { label: meta.metrics[1], value: rows.value.filter((row) => row.status === meta.statuses[1]).length },
  {
    label: meta.metrics[2],
    value: rows.value.filter((row) => row.status === (meta.statuses.includes('已确认') ? '已确认' : meta.statuses[meta.statuses.length - 1])).length,
  },
])
const statusSummary = computed(() =>
  meta.statuses.map((status) => ({
    status,
    count: rows.value.filter((row) => String(row.status) === status).length,
  })),
)

const draftPairs = computed(() =>
  Object.entries(draftFilters.value).filter(([, value]) => value.trim() !== ''),
)
const draftSummary = computed(() => summarizeFilters(draftFilters.value))
const draftDirty = computed(() => {
  if (!activeSession.value) return false
  const committed = activeSession.value.filters
  const draft = Object.fromEntries(draftPairs.value)
  const keys = new Set([...Object.keys(committed), ...Object.keys(draft)])
  return [...keys].some((key) => (committed[key] ?? '') !== (draft[key] ?? ''))
})
const conflictCount = computed(
  () => rows.value.filter((row) => Boolean(row.__statusChanged) || String(row.status) === '已撤回').length,
)
const linkedRequests = computed(() =>
  routeRequests.value.filter((request) => request.source?.sessionId === activeSession.value?.id),
)
const resumeRequest = computed<RouteRegistrationRequest | null>(() => {
  if (!resumeRequestId.value) return null
  return routeRequests.value.find((request) => request.id === resumeRequestId.value) ?? getRouteRequest(resumeRequestId.value)
})

function formatTime(iso: string): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function requestStatusText(status: string): string {
  const map: Record<string, string> = {
    draft: '原稿已保存 · 待提交',
    submitted: '已登记 · 待确认',
    confirmed: '已确认',
    blocked: '暂不能确认 · 原稿保留',
  }
  return map[status] ?? status
}

function rowCode(row: EntryRow): string {
  return String(row['路径编号'] ?? row['登记编号'] ?? row[meta.fields[0]] ?? row.id)
}

function routeStartOf(request: RouteRegistrationRequest): string {
  return request.values['起始点位']?.trim() || request.source?.pathCode || '—'
}

function receiptForRequest(requestId: string) {
  return activeSession.value?.receipts.find((receipt) => receipt.requestId === requestId) ?? null
}

function renderSession(session: QuerySession): void {
  rows.value = reconcileSessionRows(session, listRowsFresh(meta.key)) as TableRow[]
  total.value = session.resultIds.length
}

async function reloadLive(): Promise<void> {
  const current = ++requestNumber
  errorMessage.value = ''
  try {
    const payload = await listEntries(meta.key, {})
    if (current !== requestNumber) return
    // 期间若已切换到钉住的查询会话，实时全量结果不得覆盖会话清单。
    if (activeSession.value) return
    rows.value = payload.items
    total.value = payload.total
  } catch (error) {
    if (current === requestNumber && !activeSession.value) {
      errorMessage.value = error instanceof Error ? error.message : '业务列表读取失败'
    }
  }
}

function refreshStores(): void {
  sessions.value = listQuerySessions(meta.key)
  routeRequests.value = listRouteRequests()
}

async function refreshAfterMutation(): Promise<void> {
  refreshStores()
  if (activeSession.value) {
    const fresh = getQuerySession(meta.key, activeSession.value.id)
    if (fresh) {
      activeSession.value = fresh
      renderSession(fresh)
      return
    }
  }
  await reloadLive()
}

/** 挂载时恢复：已提交会话决定清单，未提交草稿回填查询框，二者互不覆盖。 */
function hydrate(): void {
  refreshStores()
  const workspace = loadWorkspaceState(meta.key)
  draftFilters.value = { ...emptyDraft(), ...workspace.draftFilters }
  if (workspace.activeSessionId) {
    const session = getQuerySession(meta.key, workspace.activeSessionId)
    if (session) {
      activeSession.value = session
      renderSession(session)
      return
    }
  }
  activeSession.value = null
  void reloadLive()
}

function persistDraft(): void {
  saveWorkspaceState(meta.key, { draftFilters: { ...draftFilters.value } })
}

async function submitQuery(): Promise<void> {
  errorMessage.value = ''
  infoMessage.value = ''
  const filters = { ...draftFilters.value }
  try {
    const payload = listEntries(meta.key, filters)
    const session = createQuerySession(meta.key, filters, payload.items)
    activeSession.value = session
    refreshStores()
    renderSession(session)
    saveWorkspaceState(meta.key, {
      activeSessionId: session.id,
      draftFilters: { ...draftFilters.value },
    })
    infoMessage.value = `已提交查询 ${session.id}（${session.summary}），钉住当时实际查到的 ${session.resultIds.length} 条记录。`
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '查询失败'
  }
}

function resetFilters(): void {
  draftFilters.value = emptyDraft()
  activeSession.value = null
  selectedRowId.value = null
  errorMessage.value = ''
  infoMessage.value = ''
  saveWorkspaceState(meta.key, { activeSessionId: null, draftFilters: emptyDraft() })
  void reloadLive()
}

function reopenSession(sessionId: string): void {
  const session = getQuerySession(meta.key, sessionId)
  if (!session) {
    errorMessage.value = `查询 ${sessionId} 已不存在`
    return
  }
  activeSession.value = session
  refreshStores()
  draftFilters.value = { ...emptyDraft(), ...session.filters }
  saveWorkspaceState(meta.key, {
    activeSessionId: session.id,
    draftFilters: { ...draftFilters.value },
  })
  renderSession(session)
  errorMessage.value = ''
  infoMessage.value = `已从原位置复查 ${session.id}：${session.summary}，清单仍是那次实际查到的 ${session.resultIds.length} 条（后续新增记录不会混入）。`
}

async function exportRows(): Promise<void> {
  errorMessage.value = ''
  try {
    if (activeSession.value) {
      downloadQuerySession(activeSession.value)
    } else {
      await downloadEntries(meta.key, draftFilters.value)
    }
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '导出失败'
  }
}

function exportActiveSession(): void {
  if (!activeSession.value) return
  errorMessage.value = ''
  try {
    downloadQuerySession(activeSession.value)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '导出失败'
  }
}

function exportSession(sessionId: string): void {
  const session = getQuerySession(meta.key, sessionId)
  if (!session) return
  errorMessage.value = ''
  try {
    downloadQuerySession(session)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '导出失败'
  }
}

function openCreate(): void {
  resumeRequestId.value = null
  createValues.value = emptyCreateValues()
  errorMessage.value = ''
  showCreate.value = true
}

function openResume(requestId: string, openModal: boolean): void {
  const request = getRouteRequest(requestId)
  if (!request) {
    errorMessage.value = `找不到登记请求 ${requestId}，请从登记请求列表重新续办`
    return
  }
  resumeRequestId.value = request.id
  createValues.value = { ...emptyCreateValues(), ...request.values }
  // 显式续办（面板按钮 / 查询参数变化）打开表单；
  // 首次深链挂载时由调用方按请求状态决定：已生成路线则留在面板上确认。
  showCreate.value = openModal
  errorMessage.value = ''
}

function openResumeRequest(requestId: string): void {
  const request = getRouteRequest(requestId)
  if (!request) {
    errorMessage.value = `找不到登记请求 ${requestId}`
    return
  }
  resumeRequestId.value = request.id
  createValues.value = { ...emptyCreateValues(), ...request.values }
  showCreate.value = true
  void router.replace({ path: '/route', query: { request: request.id } })
}

async function continueToRoute(requestId: string): Promise<void> {
  await router.push({ path: '/route', query: { request: requestId } })
}

function selectRow(row: TableRow): void {
  selectedRowId.value = Number(row.id)
}

async function submitCreate(): Promise<void> {
  creating.value = true
  errorMessage.value = ''
  infoMessage.value = ''
  try {
    if (meta.key === 'route' && resumeRequestId.value) {
      const outcome = submitRouteRequest(resumeRequestId.value, createValues.value)
      if (!outcome.ok) {
        errorMessage.value = outcome.message
        return
      }
      showCreate.value = false
      resumeRequestId.value = null
      infoMessage.value = outcome.message
      // 登记已写入：退出该模块此前的钉住查询视图，回到实时列表让新路线可见；
      // 历史查询会话仍保留在查询历史里，可随时复查。
      activeSession.value = null
      saveWorkspaceState(meta.key, { activeSessionId: null })
      refreshStores()
      await reloadLive()
      return
    }

    const result = await createEntry(meta.key, createValues.value)
    if (!result.ok) throw new Error(result.message)
    showCreate.value = false
    infoMessage.value = result.message
    // 普通登记成功后回到实时列表展示新记录；钉住的历史查询仍保留在查询历史中。
    if (activeSession.value) {
      activeSession.value = null
      saveWorkspaceState(meta.key, { activeSessionId: null })
    }
    await reloadLive()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '登记失败'
  } finally {
    creating.value = false
  }
}

async function runAction(action: string, row: TableRow): Promise<void> {
  errorMessage.value = ''
  infoMessage.value = ''
  try {
    const result = await applyAction(meta.key, Number(row.id), action)
    if (!result.ok) {
      errorMessage.value = result.message
      return
    }
    infoMessage.value = result.message
    await refreshAfterMutation()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '操作失败'
  }
}

function carryToRoute(row: TableRow): void {
  errorMessage.value = ''
  infoMessage.value = ''
  const outcome = startRouteFromSite(activeSession.value?.id ?? null, Number(row.id))
  if (!outcome.ok || !outcome.request) {
    errorMessage.value = outcome.message
    return
  }
  infoMessage.value = outcome.message
  routeRequests.value = listRouteRequests()
  void router.push({ path: '/route', query: { request: outcome.request.id } })
}

async function confirmRequestRoute(request: RouteRegistrationRequest): Promise<void> {
  if (request.routeId === null) {
    errorMessage.value = '该登记请求还没有生成路线，请先在续办窗口提交登记。'
    return
  }
  await runAction('确认路线', { id: request.routeId } as TableRow)
}

// 表单原稿即时落盘到登记请求，页面意外关闭也能保留终点与长度。
watch(
  createValues,
  (values) => {
    if (meta.key === 'route' && resumeRequestId.value) {
      saveRouteRequestDraft(resumeRequestId.value, { ...values })
    }
  },
  { deep: true },
)

watch(
  () => route.query.request,
  (requestId) => {
    if (meta.key !== 'route') return
    if (typeof requestId === 'string' && requestId) {
      openResume(requestId, true)
    } else if (!requestId) {
      resumeRequestId.value = null
    }
  },
)

onMounted(() => {
  hydrate()
  const requestId = route.query.request
  if (meta.key === 'route' && typeof requestId === 'string' && requestId) {
    const existing = getRouteRequest(requestId)
    // 深链打开：未提交完的原稿自动展开表单；已生成路线则只展示确认面板。
    openResume(requestId, existing ? existing.routeId === null : true)
  }
  unsubscribeStore = onStoreChange((key) => {
    if (
      key === SESSION_STORAGE_KEY ||
      key === WORKSPACE_STATE_KEY ||
      key === ROUTE_REQUEST_STORAGE_KEY ||
      key === storageKey()
    ) {
      void refreshAfterMutation()
    }
  })
})

onUnmounted(() => {
  unsubscribeStore?.()
})
</script>

<style scoped>
.session-bar {
  background: #fff;
  border: 1px solid #b9cbbf;
  border-left: 4px solid var(--brand);
  border-radius: 10px;
  padding: 14px 16px;
  margin: 12px 0;
}
.session-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  font-size: 13px;
}
.session-tag {
  background: #e6ede7;
  color: #163e32;
  border-radius: 999px;
  padding: 2px 10px;
  font-size: 12px;
  font-weight: 700;
}
.session-id {
  font-family: 'IBM Plex Mono', ui-monospace, monospace;
  font-size: 15px;
  color: #163e32;
}
.session-filters { color: #344e40; }
.session-time { color: var(--muted); font-size: 12px; }
.session-result {
  margin-top: 8px;
  font-size: 13px;
  color: #344e40;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.code-chip {
  display: inline-block;
  background: #f1f5f2;
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 1px 8px;
  font-family: 'IBM Plex Mono', ui-monospace, monospace;
  font-weight: 700;
  color: #173c32;
}
.session-draft-notice {
  margin: 10px 0 0;
  padding: 8px 10px;
  background: #fff7e8;
  border: 1px solid #e8c98a;
  border-radius: 8px;
  color: #7a4d05;
  font-size: 13px;
}
.session-conflict {
  margin: 10px 0 0;
  padding: 8px 10px;
  background: #fdecec;
  border: 1px solid #f0b4b4;
  border-radius: 8px;
  color: #b42318;
  font-size: 13px;
}
.session-message { margin: 10px 0 0; font-size: 13px; }
.session-actions { margin-top: 12px; display: flex; gap: 10px; flex-wrap: wrap; }
.info-text { color: #175849; background: #e6f2ec; border: 1px solid #b7d8c6; border-radius: 8px; padding: 8px 10px; font-size: 13px; }
.history-panel,
.request-panel,
.receipt-panel {
  background: #fff;
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 12px 14px;
  margin: 12px 0;
}
.panel-title { margin: 0 0 8px; font-size: 14px; color: #344e40; }
.history-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.history-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 6px 10px;
}
.history-item.active { border-color: var(--brand); background: #f3f8f5; }
.history-reopen { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; text-align: left; }
.history-reopen span { color: var(--muted); font-size: 12px; }
.btn.small { min-height: auto; padding: 3px 10px; font-size: 12px; }
.request-card,
.receipt-card {
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 10px 12px;
  margin-bottom: 8px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.request-card[data-status='confirmed'],
.receipt-card:has(.confirmed-note) { background: #f4f9f6; }
.request-line { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; font-size: 13px; }
.request-status {
  border-radius: 999px;
  padding: 1px 10px;
  font-size: 12px;
  background: #eef2f7;
  color: #50665e;
}
.request-status[data-status='confirmed'] { background: #dce9cc; color: #163e32; font-weight: 700; }
.request-status[data-status='blocked'] { background: #fdecec; color: #b42318; }
.request-source { color: #175849; font-weight: 600; }
.request-draft { margin-top: 4px; font-size: 12px; color: var(--muted); }
.receipt-line { margin-top: 4px; font-size: 12px; color: #175849; font-weight: 600; }
.confirmed-note { font-size: 12px; color: #163e32; font-weight: 700; }
.modal-resume-note {
  background: #eef5f0;
  border: 1px solid #b7d8c6;
  border-radius: 8px;
  padding: 8px 10px;
  font-size: 13px;
  color: #163e32;
  margin: 0 0 12px;
}
.row-selected td { background: #f3f8f5; }
.row-withdrawn { background: #fdf3f3; }
.status-change { color: #b42318; font-size: 12px; display: block; }
.status-withdrawn-tag { color: #b42318; font-size: 12px; font-weight: 700; display: block; }
.carry-link { font-weight: 700; }
@media (max-width: 720px) {
  .request-card,
  .receipt-card { flex-direction: column; align-items: stretch; }
}
</style>
